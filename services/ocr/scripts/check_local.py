"""Check actual readiness and optionally run a real synthetic-image inference."""
import argparse
import json
import time
from pathlib import Path

import httpx

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument('--wait', type=int, default=0)
parser.add_argument('--infer', action='store_true')
args = parser.parse_args()
token = ''
for line in (root / '.env').read_text(encoding='utf8').splitlines():
    if line.startswith('OCR_SERVICE_TOKEN='):
        token = line.split('=', 1)[1].strip()
started = time.monotonic()
with httpx.Client(base_url='http://127.0.0.1:8001', timeout=180) as client:
    while True:
        response = client.get('/ready')
        state = response.json()
        if response.status_code == 200 or state.get('status') == 'failed' or time.monotonic() - started >= args.wait:
            print(json.dumps({'httpStatus': response.status_code, 'readiness': state}), flush=True)
            break
        time.sleep(5)
    if args.infer and response.status_code == 200:
        image = root / 'evaluation/generated/09-formula.png'
        began = time.monotonic()
        prediction = client.post('/ocr/extract', headers={'Authorization': f'Bearer {token}'}, files={'file': ('synthetic-fraction.png', image.read_bytes(), 'image/png')})
        result = {'httpStatus': prediction.status_code, 'wall_ms': (time.monotonic() - began) * 1000, 'result': prediction.json()}
        (root / 'evaluation/reports/local-inference.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf8')
        print(json.dumps(result, ensure_ascii=False), flush=True)
