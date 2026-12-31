"""Real API inference only. Failed/unready cases are recorded, never scored as success."""
import argparse
import json
import statistics
import time
import unicodedata
from pathlib import Path

import httpx


def normalized(value):
    return "".join(unicodedata.normalize("NFC", value).split()).replace(r"\left", "").replace(r"\right", "").replace(r"\dfrac", r"\frac").replace("$", "")


def distance(a, b):
    row = list(range(len(b) + 1))
    for i, char in enumerate(a, 1):
        result = [i]
        for j, other in enumerate(b, 1):
            result.append(min(row[j] + 1, result[-1] + 1, row[j - 1] + (char != other)))
        row = result
    return row[-1]


def evaluate(args):
    root = Path(__file__).parent
    manifest = json.loads((root / "generated/manifest.json").read_text(encoding="utf8"))[:args.limit]
    output = root / "runs" / time.strftime("%Y%m%d-%H%M%S")
    output.mkdir(parents=True, exist_ok=True)
    results = []
    with httpx.Client(timeout=args.timeout, headers={"Authorization": f"Bearer {args.token}"} if args.token else {}) as client:
        readiness = client.get(args.url + "/ready")
        if readiness.status_code != 200:
            report = {"status": "not_ready", "readiness": readiness.json(), "executed": 0, "cases_generated": len(manifest), "skipped_cases": [case['id'] for case in manifest], "accuracy": None, "reason": "No model inference occurred; do not treat skipped cases as predictions."}
            (output / "summary.json").write_text(json.dumps(report, indent=2), encoding="utf8")
            print(json.dumps(report)); return
        for case in manifest:
            started = time.perf_counter()
            record = {"id": case["id"], "category": case["category"]}
            try:
                response = client.post(args.url + "/ocr/extract", files={"file": (case["image"], (root / "generated" / case["image"]).read_bytes(), "image/png")})
                response.raise_for_status()
                prediction = response.json()
                record.update(status=prediction["status"], duration_ms=prediction["duration_ms"], rss_bytes=prediction["rss_bytes"], prediction=prediction)
                if prediction["status"] == "success":
                    expected = normalized(case["text"] + "".join(case["formulas"]))
                    actual = normalized("".join(block["content"] for block in prediction["blocks"]))
                    record["character_error_rate"] = distance(expected, actual) / max(1, len(expected))
                    record["transcription_exact_match"] = expected == actual
                    if case["formulas"]:
                        record["formula_exact_match_proxy"] = all(normalized(formula) in actual for formula in case["formulas"])
            except Exception as error:
                record.update(status="failed", error_type=type(error).__name__)
            record["wall_ms"] = (time.perf_counter() - started) * 1000
            results.append(record)
            (output / "results.json").write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf8")
            print(json.dumps({k: v for k, v in record.items() if k != "prediction"}), flush=True)
        successes = [r for r in results if r["status"] == "success"]
        summary = {"status": "completed", "executed": len(results), "successes": len(successes), "failed_or_empty": len(results) - len(successes),
                   "mean_cer": statistics.mean(r["character_error_rate"] for r in successes) if successes else None,
                   "median_inference_ms": statistics.median(r["duration_ms"] for r in successes) if successes else None,
                   "max_rss_bytes": max((r["rss_bytes"] for r in successes), default=None),
                   "metrics_note": "Formula exact match is lexical, not symbolic verification. No generated-solution correctness is inferred from OCR scores."}
        (output / "summary.json").write_text(json.dumps(summary, indent=2), encoding="utf8")
        print(json.dumps(summary))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="http://127.0.0.1:8001")
    parser.add_argument("--token", default="")
    parser.add_argument("--limit", type=int, default=26)
    parser.add_argument("--timeout", type=float, default=180)
    evaluate(parser.parse_args())
