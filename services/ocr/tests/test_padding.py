"""Check crop geometry/configuration, not recognition-accuracy claims."""
import sys
from types import SimpleNamespace

import numpy as np
import pytest

from ocr_service.engine import PaddleEngine


def engine_options(monkeypatch, ratio=None):
    captured = {}
    monkeypatch.setenv('OCR_DEVICE', 'cpu')
    if ratio is None:
        monkeypatch.delenv('OCR_TEXT_BOX_HEIGHT_RATIO', raising=False)
    else:
        monkeypatch.setenv('OCR_TEXT_BOX_HEIGHT_RATIO', ratio)
    monkeypatch.setattr(PaddleEngine, 'check_cpu_memory', staticmethod(lambda: None))
    monkeypatch.setitem(sys.modules, 'paddle', SimpleNamespace())
    monkeypatch.setitem(sys.modules, 'paddleocr', SimpleNamespace(PaddleOCRVL=lambda **kw: captured.update(kw)))
    PaddleEngine()
    return captured['layout_unclip_ratio']


def test_padding_is_vertical_and_excludes_formulas_tables_and_images(monkeypatch):
    ratios = engine_options(monkeypatch)
    assert ratios[22] == (1.0, 1.2)
    assert ratios[23] == (1.0, 1.2)
    assert ratios[6] == (1.0, 1.2)
    assert all(width == 1.0 for width, _height in ratios.values())
    assert not set((3, 5, 14, 15, 20, 21)).intersection(ratios)


@pytest.mark.parametrize('ratio', ['1.0', '1.5'])
def test_configurable_padding_bounds(monkeypatch, ratio):
    assert engine_options(monkeypatch, ratio)[22] == (1.0, float(ratio))


@pytest.mark.parametrize('ratio', ['0.9', '1.6', 'nan', 'inf', 'not-a-number'])
def test_invalid_padding_is_rejected(monkeypatch, ratio):
    monkeypatch.setenv('OCR_TEXT_BOX_HEIGHT_RATIO', ratio)
    with pytest.raises(ValueError):
        PaddleEngine()


def test_real_paddle_box_helpers_expand_and_clip_coordinates():
    # Uses installed PaddleX geometry code, without initializing model weights.
    from paddlex.inference.models.object_detection.processors import unclip_boxes, restructured_boxes
    boxes = np.array([[22, .9, 10, 20, 110, 40], [5, .9, 10, 20, 110, 40], [22, .9, 0, 0, 100, 100]], dtype=float)
    expanded = unclip_boxes(boxes, {22: (1.0, 1.2)})
    np.testing.assert_allclose(expanded[0, 2:], [10, 18, 110, 42])
    np.testing.assert_allclose(expanded[1], boxes[1])
    clipped = restructured_boxes(expanded, ['label'] * 25, (120, 100))
    assert clipped[2]['coordinate'] == [0, 0, 100, 100]
