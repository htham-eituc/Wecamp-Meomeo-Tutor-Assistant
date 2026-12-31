import os
import math
import psutil


class InsufficientMemory(RuntimeError):
    pass


class PaddleEngine:
    """No training code: PaddleOCR downloads official pretrained weights on first use."""

    def __init__(self):
        height_ratio = float(os.getenv('OCR_TEXT_BOX_HEIGHT_RATIO', '1.2'))
        if not math.isfinite(height_ratio) or not 1.0 <= height_ratio <= 1.5:
            raise ValueError('OCR_TEXT_BOX_HEIGHT_RATIO must be between 1.0 and 1.5')
        # PP-DocLayoutV2 text/title classes in the pinned PaddleOCR 3.3.2 runtime.
        # Grow height by 20% (10% above and below), preserving width and leaving
        # formula, table, chart and image boxes unchanged. Paddle clips to the image.
        text_classes = (0, 1, 2, 4, 6, 7, 8, 9, 10, 12, 13, 17, 18, 19, 22, 23, 24)
        requested = os.getenv("OCR_DEVICE", "auto")
        # Check before importing Paddle's large runtime on explicitly CPU hosts.
        if requested == "cpu":
            self.check_cpu_memory()
        import paddle
        from paddleocr import PaddleOCRVL
        self.device = ("gpu:0" if paddle.device.is_compiled_with_cuda() and paddle.device.cuda.device_count() else "cpu") if requested == "auto" else requested
        self.model = "PaddleOCR-VL-0.9B"
        if self.device == "cpu":
            self.check_cpu_memory()
        self.pipeline = PaddleOCRVL(
            vl_rec_model_name=self.model,
            device=self.device,
            use_doc_orientation_classify=False,
            use_doc_unwarping=False,
            use_layout_detection=True,
            layout_unclip_ratio={class_id: (1.0, height_ratio) for class_id in text_classes},
            cpu_threads=int(os.getenv("OCR_CPU_THREADS", "4")),
        )

    @staticmethod
    def check_cpu_memory():
        minimum = float(os.getenv("OCR_CPU_MIN_AVAILABLE_GB", "10"))
        if not math.isfinite(minimum) or minimum < 1 or minimum > 128:
            raise ValueError("Invalid OCR CPU memory threshold")
        available = psutil.virtual_memory().available
        if os.getenv('OCR_ALLOW_SWAP', 'false').lower() == 'true':
            available += psutil.swap_memory().free
        if available < minimum * 1024**3:
            raise InsufficientMemory(f"PaddleOCR-VL CPU initialization needs at least {minimum:g} GiB available RAM. Use a larger CPU host or NVIDIA GPU.")

    def predict(self, image):
        # ndarray input: never give a student-controlled filename or URL to Paddle.
        import numpy as np

        return list(self.pipeline.predict(np.asarray(image.convert("RGB"))[:, :, ::-1].copy()))
