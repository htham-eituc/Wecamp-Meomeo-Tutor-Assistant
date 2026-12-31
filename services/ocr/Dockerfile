FROM python:3.12-slim
ARG PADDLE_PACKAGE=paddlepaddle
ARG PADDLE_VERSION=3.2.1
ARG PADDLE_INDEX=https://www.paddlepaddle.org.cn/packages/stable/cpu/
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 libgomp1 fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
COPY requirements.txt ./
RUN pip install --no-cache-dir "${PADDLE_PACKAGE}==${PADDLE_VERSION}" --index-url "${PADDLE_INDEX}" && pip install --no-cache-dir -r requirements.txt
RUN useradd --create-home --uid 10001 ocr && mkdir -p /home/ocr/.paddlex /home/ocr/.cache/huggingface && chown -R ocr:ocr /home/ocr
COPY ocr_service ./ocr_service
USER ocr
ENV HOME=/home/ocr HF_HOME=/home/ocr/.cache/huggingface OCR_DEVICE=auto OCR_CPU_THREADS=4
EXPOSE 8001
HEALTHCHECK --interval=30s --timeout=5s --start-period=15m CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8001/ready', timeout=4)"
CMD ["uvicorn", "ocr_service.app:app", "--host", "0.0.0.0", "--port", "8001", "--workers", "1", "--no-access-log"]
