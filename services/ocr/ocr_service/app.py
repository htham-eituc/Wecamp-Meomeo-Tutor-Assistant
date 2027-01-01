import asyncio
import hmac
import io
import logging
import os
import time
import warnings
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager

import psutil
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import JSONResponse
from PIL import Image, UnidentifiedImageError

from .contracts import Extraction, normalize_predictions
from .engine import PaddleEngine, InsufficientMemory

log = logging.getLogger("ocr_service")
MAX_BYTES = 5 * 1024 * 1024
MAX_BODY = MAX_BYTES + 128 * 1024
Image.MAX_IMAGE_PIXELS = 12_000_000


class PrivateUploadLimit:
    """Enforce an actual streamed-body limit, including chunked multipart uploads."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["path"] != "/ocr/extract":
            return await self.app(scope, receive, send)
        token = os.getenv("OCR_SERVICE_TOKEN", "")
        headers = dict(scope["headers"])
        if token and not hmac.compare_digest(headers.get(b"authorization", b""), f"Bearer {token}".encode()):
            return await JSONResponse({"detail": "Unauthorized"}, status_code=401)(scope, receive, send)
        data = bytearray()
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            data.extend(message.get("body", b""))
            if len(data) > MAX_BODY:
                return await JSONResponse({"detail": "Image is too large"}, status_code=413)(scope, receive, send)
            if not message.get("more_body", False):
                break
        delivered = False

        async def replay():
            nonlocal delivered
            if not delivered:
                delivered = True
                return {"type": "http.request", "body": bytes(data), "more_body": False}
            return await receive()

        return await self.app(scope, replay, send)


def create_app(engine_factory=PaddleEngine):
    state = {"engine": None, "failed": False, "busy": False, "initializations": 0, "reason": None}
    executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="paddle-ocr")

    async def initialize():
        started = time.perf_counter()
        state["initializations"] += 1
        try:
            state["engine"] = await asyncio.get_running_loop().run_in_executor(executor, engine_factory)
            log.info("model_ready duration_ms=%.0f rss_bytes=%d", (time.perf_counter() - started) * 1000, psutil.Process().memory_info().rss)
        except Exception as error:
            state["failed"] = True
            state["reason"] = "insufficient_memory" if isinstance(error, InsufficientMemory) else "initialization_failed"
            log.error("model_initialization_failed error_type=%s", type(error).__name__)

    @asynccontextmanager
    async def lifespan(_app):
        task = asyncio.create_task(initialize())
        yield
        task.cancel()
        executor.shutdown(wait=False, cancel_futures=True)

    app = FastAPI(title="Wecamp internal PaddleOCR-VL", lifespan=lifespan, docs_url=None, redoc_url=None)
    app.add_middleware(PrivateUploadLimit)

    @app.get("/health")
    async def health():
        return {"status": "alive"}

    @app.get("/ready")
    async def ready():
        if state["engine"] is None:
            return JSONResponse({"status": "failed" if state["failed"] else "loading", **({"reason": state["reason"]} if state["reason"] else {})}, status_code=503)
        return {"status": "ready", "model": state["engine"].model, "device": state["engine"].device}

    @app.post("/ocr/extract", response_model=Extraction)
    async def extract(file: UploadFile = File(...)):
        if state["engine"] is None:
            raise HTTPException(503, "OCR model is not ready")
        if state["busy"]:
            raise HTTPException(503, "OCR worker is busy; retry later")
        if file.content_type not in ("image/png", "image/jpeg", "image/webp"):
            raise HTTPException(415, "Use PNG, JPEG or WebP")
        content = await file.read(MAX_BYTES + 1)
        await file.close()
        if not content or len(content) > MAX_BYTES:
            raise HTTPException(413, "Image is empty or too large")
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("error", Image.DecompressionBombWarning)
                image = Image.open(io.BytesIO(content))
                if Image.MIME.get(image.format) != file.content_type or image.width * image.height > 12_000_000:
                    raise ValueError("Invalid image")
                image.load()
                image = image.convert("RGB")
        except (UnidentifiedImageError, ValueError, OSError, Image.DecompressionBombError, Image.DecompressionBombWarning):
            raise HTTPException(400, "Invalid or oversized image") from None
        state["busy"] = True
        started = time.perf_counter()

        def predict():
            return normalize_predictions(state["engine"].predict(image))

        future = asyncio.get_running_loop().run_in_executor(executor, predict)
        def finished(completed):
            state["busy"] = False
            if not completed.cancelled():
                completed.exception()  # Consume late worker failures after an HTTP timeout.

        future.add_done_callback(finished)
        try:
            blocks, markdown, latex = await asyncio.wait_for(asyncio.shield(future), float(os.getenv("OCR_INFERENCE_TIMEOUT_SECONDS", "120")))
        except TimeoutError:
            # Native inference continues in its sole worker. Do not start a second model/request.
            log.warning("inference_timeout duration_ms=%.0f", (time.perf_counter() - started) * 1000)
            raise HTTPException(504, "OCR inference timed out") from None
        except Exception as error:
            log.error("inference_failed error_type=%s", type(error).__name__)
            raise HTTPException(502, "OCR inference failed") from None
        duration = (time.perf_counter() - started) * 1000
        log.info("inference_complete duration_ms=%.0f blocks=%d", duration, len(blocks))
        return Extraction(status="success" if blocks else "empty", model=state["engine"].model, blocks=blocks, markdown=markdown, latex=latex, duration_ms=duration, rss_bytes=psutil.Process().memory_info().rss)

    return app


app = create_app()
