# Pretrained PaddleOCR-VL integration

Work is on `feat/AI-OCR`, based on the existing AI Reply implementation. No model is trained or fine-tuned. Tiptap Mathematics, KaTeX, structured reply validation, draft review and explicit message delivery are preserved.

## Architecture

The backend remains responsible for authentication, tutor role, conversation membership and private Supabase attachment retrieval. The OCR service receives only validated original image bytes through a multipart upload; it never receives Supabase credentials, signed URLs or student message history. The original image remains available to Gemini alongside OCR text/LaTeX. OCR data is explicitly labelled untrusted, fallible transcription and is never rendered directly as HTML or inserted into Tiptap.

`OCR_ENABLED=false` is the default. In this mode no OCR URL, credentials, Python runtime or OCR process is required, and no OCR fields or policy text are added to the Gemini request. With the flag enabled, selected questions that have images can be enriched. Text-only selected questions bypass OCR, including when their conversation history contains images.

The Python FastAPI process loads official pretrained PaddleOCR-VL-0.9B and PP-DocLayoutV2 weights once. It exposes liveness, actual readiness and a private multipart extraction endpoint. One native inference worker prevents overlapping model copies and an unbounded work queue. Initialization and inference run outside the event loop. Images are not retained: the multipart parser may use OS-private temporary spooling, which is closed before inference. Detailed service setup, CPU/GPU Docker variants and API schema are in [the service README](../services/ocr/README.md).

The Node client validates all structured OCR output and bounds response size, processing time and prompt content. Successful results are cached in memory for one hour, up to 128 entries, keyed by a SHA-256 digest of the server-owned user/conversation/attachment scope, exact original bytes, and `OCR_CACHE_NAMESPACE`. A changed image or namespace causes a miss. Failures and empty results are not cached. Authorization and private download checks still occur before every use of cached OCR, so cache entries cannot bypass access checks. Caches are not shared across backend instances and are not persisted to a database.

An unavailable, busy, unready, invalid or slow OCR service causes a multimodal-only fallback. The existing overall AI deadline and teacher review workflow still apply. Logs record processing mode, OCR elapsed time, cache hits and fallback reasons without content, image data, attachment identifiers, URLs or keys. Invalid enabled OCR configuration also falls back safely.

## Backend configuration

```dotenv
OCR_ENABLED=false
OCR_SERVICE_URL=http://127.0.0.1:8001
OCR_TIMEOUT_MS=15000
OCR_SERVICE_TOKEN=
OCR_CACHE_NAMESPACE=paddleocr-vl-0.9b-v1
```

Restart the backend after changing these values. The service token must match the OCR service. For Docker-to-Docker traffic use `http://ocr:8001` on `wecamp-ocr-private`; no OCR port is publicly published. For local development use loopback or the private WSL address as appropriate. `OCR_TIMEOUT_MS` accepts 100–60000 milliseconds. Use a timeout suitable for the measured CPU/GPU latency, leaving time in `AI_REPLY_TIMEOUT_MS` for Gemini. Cold model loading is not performed in the message request; readiness remains 503 until startup completes.

## Repository and hardware inspection

The initial `main` checkout predated AI messaging. The existing implementation was found on `feat/72-Chat-space`; the user then selected `feat/AI-OCR`, which contains that implementation. The reviewed pipeline is `backend/src/services/ai-reply-service.ts`, the Gemini adapter is `ai-reply-provider.ts`, and `backend/src/routes/chat-routes.ts` handles authenticated private storage access. There was no existing Docker/Compose deployment configuration to extend.

Host inspection: Windows 11 x64, Intel Core Ultra 5 125H / 14 cores, approximately 15.4 GiB physical RAM, Intel Arc GPU and no NVIDIA GPU detected. Native Python 3.14.0 was not used for Paddle. WSL Ubuntu provides Python 3.12.3, approximately 7.4 GiB RAM and 2 GiB swap. CPU inference was selected. Docker CLI 29.9.3 is installed; Docker Desktop's Linux daemon was not running, so Compose syntax can be checked but container startup cannot be claimed.

Before installation, a resolver dry-run verified Python 3.12 compatibility. An isolated virtual environment under `services/ocr/.venv` installed PaddlePaddle 3.2.1, PaddleOCR 3.3.2 and the API/evaluation dependencies. Numerical and client libraries are constrained for this Paddle runtime, and `requirements.lock.cpu.txt` records the resolved environment. `pip check` passed. System Python was not changed. Package and model caches are excluded from Git.

## Automated evaluation

The repository generates 26 known-ground-truth educational PNGs: four Vietnamese text samples, four English text samples, seven formula samples, one matrix, two mixed exercises, two geometry diagrams, four degraded variants and two synthetic handwriting-style proxies. Math is rendered with LaTeX/mathtext; matrix cells are drawn explicitly. The handwriting-style proxies are jittered oblique fonts, not real handwriting. The degraded images are synthetic transformations, not actual photographs.

`evaluation/smoke.py` executes the real model once and records initialization, inference, predictions, RSS and peak RSS. `evaluation/run.py` calls the actual extraction API for every fixture and records failures, empty output, character error rate, exact transcription, lexical formula match, inference latency and RSS. It does not substitute mocked inference or label lexical equivalence as mathematical verification.

The optional Gemini comparison runner is `backend/src/scripts/evaluate-ocr.ts`. From `backend`, explicitly set `OCR_EVAL_MAX_REQUESTS=4` and run `npx tsx src/scripts/evaluate-ocr.ts`. With credentials available it compares at most two identical synthetic formula images in both modes; the cap applies to actual Gemini HTTP attempts, including retries. Without an explicit budget or credentials it makes no Gemini calls. It records generated replies and a labelled lexical final-answer-match proxy. That proxy does not establish solution correctness or pedagogical quality; teacher assessment remains a later phase.

Eight Python API/security contract tests passed, including a memory-readiness test. Fake engines in these tests are clearly labelled and are not model-accuracy evidence. Thirty-one focused Node tests pass across the existing AI provider/HTTP suite and the new OCR client and integration tests. They cover flags, caching, multipart transport, request coalescing, expiry, changed bytes, privacy scopes, timeout, invalid/empty output, authorization, untrusted prompt data and fallback. TypeScript and targeted ESLint checks pass. `pip check` passed, and CPU/GPU Compose configurations passed `docker compose config --quiet`; Docker images were not built or started. The full backend suite reported 184 passed, two failed and one skipped; the two failures are in unchanged invitation-flow fixtures that omit the `access` relation required by the student serializer. They were left outside the OCR scope.

### Actual inference attempts and failed cases

- The official pretrained layout and VL weights downloaded automatically. The VL `model.safetensors` file was approximately 1.92 GB. No training or fine-tuning occurred.
- The first initialization attempt failed with a SentencePiece/Protobuf version mismatch after approximately 376.5 seconds including cold downloads. The captured process peak RSS was 1,482,723,328 bytes. Pinning SentencePiece to 0.2.1 removed that dependency error.
- The next native CPU attempt exhausted WSL's 7.4 GiB RAM plus 2 GiB swap. The Linux OOM log reported the killed Python process with 7,344,184 KiB anonymous resident memory. This is initialization resource evidence, not inference latency.
- A scoped low-memory/lazy-loader experiment failed before inference with a Paddle tensor-allocation error after approximately 40.8 seconds, peak RSS 775,921,664 bytes. That workaround was removed from production code.
- The final service started successfully on loopback; its actual log recorded `model_initialization_failed error_type=InsufficientMemory`. The new memory preflight prevents repeating the OOM. At that stage no inference completed. A later explicit local-run request added 6 GiB of temporary swap and enabled the service-only `OCR_ALLOW_SWAP=true` opt-in; the same pretrained CPU model then loaded successfully.

Local follow-up: Windows localhost `/ready` returned HTTP 200, and one synthetic fraction image produced the expected LaTeX expression in Markdown. The first real extraction took 42117 ms (RSS 5595422720 bytes); a second real extraction through the Windows backend client took 24936 ms, and its repeat hit the backend cache in 0 ms. Only one unique synthetic case was checked. Full-dataset transcription accuracy, formula accuracy, comparative inference latency and generated-solution correctness remain **unmeasured**. All 26 generated fixtures remain ready for evaluation on a suitable host; no mock prediction is substituted. The optional comparison runner was exercised in its default zero-budget mode and correctly made no Gemini calls. The subsequent live evaluation/Gemini comparison command was not executed because automatic approval review hit a usage limit. Actual successful OCR-versus-Gemini comparisons remain outstanding. Captured initialization failures and an explicit validation summary are stored in `services/ocr/evaluation/reports/`.

## Limitations

- This host could not initialize the native CPU model within its original WSL RAM/swap limit; the explicit 6 GiB additional-swap local setup subsequently loaded it and passed a real extraction smoke check. The final CPU preflight requires 10 GiB available RAM by default; that is a protective minimum, not a benchmarked guarantee for every input. GPU deployment must be evaluated on actual NVIDIA hardware. GPU execution and Docker image startup are not validated on this host.
- Startup downloads need internet and substantial disk space. Cached startup and cold downloads have different latency.
- A Python timeout cannot terminate an in-progress native Paddle kernel safely; the worker remains occupied until it finishes. The backend's bounded request falls back to Gemini meanwhile.
- OCR can misread symbols, layout, Vietnamese diacritics or diagram labels. Gemini is instructed to compare OCR against the original image and request clarification for ambiguity.
- No symbolic verification, model training, real handwriting accuracy claims, teacher quality scores, PDF processing or public attachment publishing are included.

## Changed files

| Area | Files |
| --- | --- |
| Backend enrichment | `backend/src/services/ocr-service.ts`, `ai-reply-service.ts`, `ai-reply-provider.ts`, `backend/.env.example` |
| Backend tests/evaluation | `backend/src/tests/ocr.test.ts`, `ai-reply-ocr.test.ts`, `backend/src/scripts/evaluate-ocr.ts` |
| Internal Python API | `services/ocr/ocr_service/app.py`, `engine.py`, `contracts.py`, `__init__.py`, `services/ocr/tests/test_api.py` |
| Dependencies/deployment | `services/ocr/requirements*.txt`, `Dockerfile`, `Dockerfile.gpu`, `.dockerignore`, `.env.example`, `compose.yaml`, `compose.dev.yaml`, `compose.gpu.yaml` |
| Synthetic evaluation and evidence | `services/ocr/evaluation/generate.py`, `smoke.py`, `run.py`, `reports/*.json` |
| Documentation/cache exclusions | `services/ocr/README.md`, `docs/ocr-integration.md`, root `.gitignore` |

No frontend dependencies, database schemas or migrations were changed. The locally installed virtual environment, downloaded model weights, generated images and transient run outputs are excluded from Git; the ground-truth manifest and concise execution evidence are included under `evaluation/reports/`.

References: [PaddleOCR-VL 3.3.2 runtime and API](https://www.paddleocr.ai/v3.3.2/en/version3.x/pipeline_usage/PaddleOCR-VL.html), [current hardware support matrix](https://www.paddleocr.ai/latest/en/version3.x/pipeline_usage/PaddleOCR-VL.html).
