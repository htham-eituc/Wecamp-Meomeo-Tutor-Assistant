"""Contract tests use a fake engine; these do NOT measure PaddleOCR accuracy."""
import io
import time

from fastapi.testclient import TestClient
from PIL import Image

from ocr_service.app import create_app
from ocr_service.contracts import normalize_predictions


class Prediction:
    json = {"res": {"parsing_res_list": [
        {"block_label": "text", "block_content": "Tính giá trị", "block_bbox": [0, 0, 100, 20]},
        {"block_label": "formula", "block_content": r"$$\frac{7}{8}$$", "block_bbox": [0, 20, 100, 50]},
    ]}}


class Engine:
    model = "fake-contract-engine"
    device = "cpu"
    initializations = 0

    def __init__(self):
        Engine.initializations += 1

    def predict(self, image):
        assert image.mode == "RGB"
        return [Prediction()]


def image_bytes():
    buffer = io.BytesIO()
    Image.new("RGB", (120, 80), "white").save(buffer, "PNG")
    return buffer.getvalue()


def ready(client):
    for _ in range(200):
        if client.get("/ready").status_code == 200:
            return
        time.sleep(.005)
    raise AssertionError("Fake engine never became ready")


def test_initialization_once_and_extraction_contract():
    previous = Engine.initializations
    with TestClient(create_app(Engine)) as client:
        ready(client)
        assert client.get("/health").json() == {"status": "alive"}
        for _ in range(2):
            response = client.post("/ocr/extract", files={"file": ("../../private.png", image_bytes(), "image/png")})
            assert response.status_code == 200
            result = response.json()
            assert result["status"] == "success"
            assert result["latex"] == [r"\frac{7}{8}"]
            assert result["blocks"][0]["content"] == "Tính giá trị"
            assert result["duration_ms"] >= 0 and result["rss_bytes"] > 0
            assert "private" not in response.text and "input_path" not in response.text
        assert Engine.initializations == previous + 1


def test_bad_images_and_body_limits():
    with TestClient(create_app(Engine)) as client:
        ready(client)
        assert client.post("/ocr/extract", files={"file": ("x.pdf", b"pdf", "application/pdf")}).status_code == 415
        assert client.post("/ocr/extract", files={"file": ("x.png", b"invalid", "image/png")}).status_code == 400
        assert client.post("/ocr/extract", files={"file": ("x.jpg", image_bytes(), "image/jpeg")}).status_code == 400
        assert client.post("/ocr/extract", content=b"x" * (6 * 1024 * 1024)).status_code == 413


def test_internal_auth(monkeypatch):
    monkeypatch.setenv("OCR_SERVICE_TOKEN", "test-internal-token")
    with TestClient(create_app(Engine)) as client:
        ready(client)
        assert client.post("/ocr/extract", files={"file": ("x.png", image_bytes(), "image/png")}).status_code == 401
        assert client.post("/ocr/extract", headers={"Authorization": "Bearer test-internal-token"}, files={"file": ("x.png", image_bytes(), "image/png")}).status_code == 200


def test_health_and_readiness_after_initialization_failure():
    def failing():
        raise RuntimeError("secret model download details")
    with TestClient(create_app(failing)) as client:
        for _ in range(200):
            if client.get("/ready").json()["status"] == "failed":
                break
            time.sleep(.005)
        assert client.get("/health").status_code == 200
        assert client.get("/ready").status_code == 503
        assert "secret" not in client.get("/ready").text
        assert client.post("/ocr/extract", files={"file": ("x.png", image_bytes(), "image/png")}).status_code == 503


def test_timeout_does_not_allow_overlapping_native_inference(monkeypatch):
    monkeypatch.setenv("OCR_INFERENCE_TIMEOUT_SECONDS", "0.01")
    class Slow(Engine):
        def predict(self, image):
            time.sleep(.15)
            return super().predict(image)
    with TestClient(create_app(Slow)) as client:
        ready(client)
        files = {"file": ("x.png", image_bytes(), "image/png")}
        assert client.post("/ocr/extract", files=files).status_code == 504
        assert client.post("/ocr/extract", files=files).status_code == 503
        time.sleep(.2)


def test_oversized_model_output_is_rejected():
    class Huge:
        json = {"res": {"parsing_res_list": [{"block_content": "x" * 9000}]}}
    import pytest
    with pytest.raises(ValueError):
        normalize_predictions([Huge()])


def test_insufficient_memory_is_reported_as_readiness_failure():
    from ocr_service.engine import InsufficientMemory
    def fail():
        raise InsufficientMemory("not enough memory")
    with TestClient(create_app(fail)) as client:
        for _ in range(200):
            result = client.get('/ready')
            if result.json().get('reason') == 'insufficient_memory':
                break
            time.sleep(.005)
        assert result.status_code == 503
        assert result.json()['reason'] == 'insufficient_memory'
        assert client.get('/health').status_code == 200


def test_swap_is_counted_only_when_explicitly_enabled(monkeypatch):
    from types import SimpleNamespace
    import pytest
    from ocr_service.engine import PaddleEngine, InsufficientMemory
    monkeypatch.setenv('OCR_CPU_MIN_AVAILABLE_GB', '10')
    monkeypatch.setattr('psutil.virtual_memory', lambda: SimpleNamespace(available=4 * 1024**3))
    monkeypatch.setattr('psutil.swap_memory', lambda: SimpleNamespace(free=8 * 1024**3))
    monkeypatch.setenv('OCR_ALLOW_SWAP', 'false')
    with pytest.raises(InsufficientMemory):
        PaddleEngine.check_cpu_memory()
    monkeypatch.setenv('OCR_ALLOW_SWAP', 'true')
    PaddleEngine.check_cpu_memory()
