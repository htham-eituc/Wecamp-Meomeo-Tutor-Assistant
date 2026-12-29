"""Execute the real pretrained model once before application integration."""
import json
import platform
import resource
import sys
import time
from pathlib import Path

import psutil
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ocr_service.contracts import normalize_predictions
from ocr_service.engine import PaddleEngine

output = Path(__file__).parent / "runs" / "standalone-smoke.json"
output.parent.mkdir(parents=True, exist_ok=True)
report = {"python": platform.python_version(), "machine": platform.machine(), "model_executed": False, "status": "initializing"}
output.write_text(json.dumps(report, indent=2), encoding="utf8")
started = time.perf_counter()
try:
    print("Initializing pretrained PaddleOCR-VL (no training).", flush=True)
    engine = PaddleEngine()
    report.update(initialization_ms=(time.perf_counter() - started) * 1000, device=engine.device, model=engine.model)
    report["status"] = "initialized"
    output.write_text(json.dumps(report, indent=2), encoding="utf8")
    print("Model initialized; executing synthetic fraction image.", flush=True)
    inference = time.perf_counter()
    image = Image.open(Path(__file__).parent / "generated/09-formula.png")
    blocks, markdown, latex = normalize_predictions(engine.predict(image))
    report.update(status="success", model_executed=True, inference_ms=(time.perf_counter() - inference) * 1000, blocks=[b.model_dump() for b in blocks], markdown=markdown, latex=latex,
                  rss_bytes=psutil.Process().memory_info().rss, peak_rss_bytes=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * 1024)
except Exception as error:
    report.update(status="failed", error_type=type(error).__name__, error=str(error)[:1500], elapsed_ms=(time.perf_counter() - started) * 1000,
                  peak_rss_bytes=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * 1024)
finally:
    output.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf8")
    print(json.dumps(report, ensure_ascii=False), flush=True)
