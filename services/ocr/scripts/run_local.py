"""Run one loopback-only OCR worker with the service's own OCR-only environment."""
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
env_file = ROOT / '.env'
if env_file.exists():
    for line in env_file.read_text(encoding='utf8').splitlines():
        if not line.strip() or line.lstrip().startswith('#') or '=' not in line:
            continue
        key, value = line.split('=', 1)
        if key.strip().startswith('OCR_'):
            os.environ[key.strip()] = value.strip().strip('"').strip("'")
cache = ROOT.parents[1] / '.ocr-cache'
os.environ.setdefault('PADDLE_PDX_CACHE_HOME', str(cache / '.paddlex'))
os.environ.setdefault('HF_HOME', str(cache / 'huggingface'))
os.environ.setdefault('PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK', 'True')
os.environ.setdefault('OCR_DEVICE', 'cpu')

if __name__ == '__main__':
    import uvicorn
    uvicorn.run('ocr_service.app:app', host='127.0.0.1', port=8001, workers=1, access_log=False)
