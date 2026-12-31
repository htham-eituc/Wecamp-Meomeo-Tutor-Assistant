# Internal PaddleOCR-VL service

This service uses the official pretrained PaddleOCR-VL-0.9B pipeline through PaddleOCR 3.3.2 and PaddlePaddle 3.2.1. It contains no training or fine-tuning code. Model weights download automatically on first initialization and are reused from the model cache. Keep `OCR_ENABLED=false` in the backend until the service is ready and suitable for the deployment hardware.

## Supported runtime and local hardware

Use Linux x86-64 / Python 3.12, or a compatible NVIDIA Linux host for acceleration. The implementation uses PaddlePaddle directly, not vLLM or an external OCR provider. CPU and GPU Paddle wheels must never be installed together. Intel Arc GPU acceleration is not enabled by this service: use `OCR_DEVICE=cpu` on the inspected development machine.

The development host was inspected before installation: Windows 11 x64, Intel Core Ultra 5 125H (14 cores), approximately 15.4 GiB physical RAM, Intel Arc integrated graphics, no detected NVIDIA/CUDA GPU. Native Python is 3.14.0; the isolated inference environment uses WSL Ubuntu Python 3.12.3. WSL exposes approximately 7.4 GiB RAM and 2 GiB swap. Docker CLI is installed, but the Docker Desktop Linux daemon was not running during initial inspection. Actual native CPU model loading exhausted this WSL memory allowance before inference. The final service checks for at least 10 GiB available CPU RAM (`OCR_CPU_MIN_AVAILABLE_GB`, configurable), reports `insufficient_memory` readiness failure on this host, and lets the backend fall back safely. The subsequent local run succeeded after adding 6 GiB of swap and explicitly setting `OCR_ALLOW_SWAP=true`: readiness returned 200 and the synthetic fraction extraction completed in approximately 42.1 seconds. A warm backend-client extraction took approximately 24.9 seconds and its repeat was cached. These are one-case smoke checks, not full-dataset throughput or accuracy measurements.

## Manual CPU setup

Run from `services/ocr` in Linux/WSL. Prefer keeping the virtual environment on the Linux filesystem for installation speed.

```bash
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install --no-compile -r requirements-cpu.txt -r requirements-test.txt
python -m pip check
export OCR_DEVICE=cpu
export OCR_SERVICE_TOKEN='a-long-random-internal-token'
export OCR_CPU_THREADS=4
python -m uvicorn ocr_service.app:app --host 127.0.0.1 --port 8001 --workers 1 --no-access-log
```

For this local WSL installation, `python scripts/run_local.py` loads only the OCR service's `.env`, reuses the workspace model cache and binds to loopback. `python scripts/check_local.py --wait 600 --infer` checks actual readiness and then executes a synthetic fraction image. The backend's separate `.env` must use the same private token and `http://127.0.0.1:8001`; restart the backend after changes.

`OCR_ALLOW_SWAP=true` is an explicit local opt-in: the memory preflight can then count free swap alongside available RAM. The local setup allocated a 6 GiB swap file at `/var/tmp/wecamp-ocr.swap` (8 GiB total swap with WSL's existing 2 GiB). It is temporary kernel configuration, not a change to the global WSL memory limit. After a WSL restart, reactivate the existing file with `sudo swapon /var/tmp/wecamp-ocr.swap` before starting OCR. To remove the allocation, stop OCR first, run `sudo swapoff /var/tmp/wecamp-ocr.swap`, then delete that file. Loading/inference with swap may be slow; success must be verified through `/ready` and a real extraction.

Do not put Supabase or Gemini credentials in this service. Only the backend downloads authorized attachments. Native Windows Python 3.14 was not selected for Paddle installation. If Ubuntu lacks `ensurepip`, install its Python 3.12 venv package, or bootstrap pip only in an isolated virtual environment.

The Python requirements constrain the 2025 Paddle runtime's numerical, Hugging Face and OpenAI client APIs; `safetensors>=0.8` includes Paddle tensor support. SentencePiece is pinned to 0.2.1 after the newer wheel produced a Protobuf gencode/runtime mismatch during actual initialization. `requirements.lock.cpu.txt` records the installed CPU environment; it is not a GPU lock. The official PaddleOCR documentation lists runtime requirements and model download behavior: [PaddleOCR-VL 3.3.2 usage](https://www.paddleocr.ai/v3.3.2/en/version3.x/pipeline_usage/PaddleOCR-VL.html).

## Docker

Create `.env` from `.env.example` and replace the internal token. A CPU-only service:

```bash
docker compose up --build -d
```

The default Compose publishes **no host port**. Attach the backend to `wecamp-ocr-private`, set `OCR_SERVICE_URL=http://ocr:8001`, and use the same internal service token. First-time weight downloads require outbound internet; do not expose the OCR port through a public ingress. No Docker/deployment configuration existed for the application in this checkout, so this Compose file deploys only the new internal service.

For a backend running on the same host rather than in Docker:

```bash
docker compose -f compose.yaml -f compose.dev.yaml up --build -d
```

This binds only `127.0.0.1:8001`. The GPU override uses an NVIDIA CUDA/cuDNN runtime image and `paddlepaddle-gpu`, rather than installing a GPU wheel into a CPU image:

```bash
docker compose -f compose.yaml -f compose.gpu.yaml up --build -d
```

The GPU path requires compatible NVIDIA drivers and container toolkit; it cannot be exercised on the inspected Intel-only machine. Model caches are named volumes. Model initialization can take several minutes, and a cold download is different from warm inference latency. Keep one Uvicorn worker per model process to prevent duplicate model copies.

## API

Text/title recognition boxes are expanded vertically by 20% (10% above and below) to retain Vietnamese diacritics. Width is unchanged, and Paddle's normal box processing clamps coordinates to the image. Formula, table, chart and image boxes retain their existing dimensions. Set `OCR_TEXT_BOX_HEIGHT_RATIO` between `1.0` (no extra padding) and `1.5`; the default is `1.2`. This is inference-time crop configuration, not fine-tuning. Restart OCR to apply changes; bump `OCR_CACHE_NAMESPACE` and restart the backend when changing crop settings so old transcriptions are not reused. Accuracy improvement has not been tested.

`GET /health` returns liveness independently of model loading. `GET /ready` returns HTTP 503 while loading or after initialization fails, and HTTP 200 with model/device when ready. Readiness is an actual initialization check, not a hardcoded success. The model is loaded once in a background startup task.

`POST /ocr/extract` accepts multipart field `file` and optional `Authorization: Bearer <OCR_SERVICE_TOKEN>`. It accepts only original PNG/JPEG/WebP bytes up to 5 MiB and 12 megapixels; it rejects PDFs, URLs, mismatched MIME types, corrupt images and oversized streamed bodies. Inputs are not retained or stored under student-controlled filenames. FastAPI may spool multipart uploads to OS-private temporary storage; the upload is closed immediately after the bounded read, before inference. No image links or local model-input paths are returned.

```json
{
  "schema_version": 1,
  "status": "success",
  "model": "PaddleOCR-VL-0.9B",
  "blocks": [{"type":"formula","content":"\\frac{7}{8}","latex":"\\frac{7}{8}","bbox":[0,0,100,50]}],
  "markdown": "$$\n\\frac{7}{8}\n$$",
  "latex": ["\\frac{7}{8}"],
  "duration_ms": 1234.0,
  "rss_bytes": 4000000000
}
```

The numeric values above illustrate the contract, not a benchmark. Block types are `text`, `formula`, `table`, and `figure`, in model reading order. `empty` is returned when no content is found; the backend treats it as a fallback. There is no invented confidence score. All output is untrusted content.

Only one native inference can run at once. Concurrent requests receive 503 rather than joining an unbounded queue. `OCR_INFERENCE_TIMEOUT_SECONDS` defaults to 120. A timeout returns 504, but Python cannot safely kill the native Paddle kernel: the worker remains busy until it finishes. The backend independently enforces a shorter OCR timeout and continues with Gemini. Health/readiness remain responsive during model work. Logs contain mode, counts, timings and error types, never image bytes or recognized student content.

## Automated evaluation

```bash
python evaluation/generate.py
python evaluation/smoke.py
python -m pytest -q tests
python evaluation/run.py --url http://127.0.0.1:8001 --token "$OCR_SERVICE_TOKEN"
```

The generator creates 26 deterministic PNGs and a manifest, including Vietnamese/English text, fractions, powers, radicals, a definite integral, a matrix, mixed exercises, geometry labels, four synthetic low-quality variants and two stylized equation proxies. Rendering uses DejaVu Sans and Matplotlib mathtext; the matrix grid is rendered explicitly with known LaTeX ground truth. These are printed/synthetic images, not evidence about real-world handwriting or photographs. Set `OCR_EVAL_FONT` to another Vietnamese-capable font if DejaVu Sans is unavailable.

The API contract tests inject a fake engine and must never be reported as model-accuracy results. `evaluation/smoke.py` executes the actual pretrained model and saves initialization/inference duration, predictions, RSS and peak RSS. `evaluation/run.py` calls real inference for every generated image, saves each prediction/failure and computes character error rate, exact transcription and lexical LaTeX match. Failed or empty cases are recorded separately; lexical formula matching is not symbolic correctness. Full solution correctness, diagram reasoning and real handwriting require later teacher assessment. See the repository's OCR implementation report for actual execution results and limitations.
