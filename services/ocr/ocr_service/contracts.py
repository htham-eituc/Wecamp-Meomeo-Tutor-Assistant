from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class ContentBlock(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal["text", "formula", "table", "figure"]
    content: str = Field(min_length=1, max_length=8000)
    latex: str | None = Field(default=None, max_length=8000)
    bbox: list[float] | None = Field(default=None, min_length=4, max_length=4)


class Extraction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    schema_version: Literal[1] = 1
    status: Literal["success", "empty"]
    model: str
    blocks: list[ContentBlock] = Field(max_length=100)
    markdown: str = Field(max_length=48000)
    latex: list[str] = Field(max_length=100)
    duration_ms: float = Field(ge=0)
    rss_bytes: int = Field(ge=0)


def normalize_predictions(predictions) -> tuple[list[ContentBlock], str, list[str]]:
    """Keep reading order and content only; never return input paths or embedded images."""
    import json
    import math
    import re

    blocks = []
    for result in predictions:
        payload = result.json
        if isinstance(payload, str):
            payload = json.loads(payload)
        payload = payload.get("res", payload)
        for raw in payload.get("parsing_res_list", []):
            text = str(raw.get("block_content", "")).strip()
            if not text:
                continue
            label = str(raw.get("block_label", "text"))
            kind = "formula" if label in ("formula", "equation", "display_formula", "inline_formula") else "table" if label == "table" else "figure" if label in ("image", "figure", "chart") else "text"
            latex = None
            if kind == "formula":
                latex = re.sub(r"^\s*(?:\$\$?|\\\[|\\\()|(?:\$\$?|\\\]|\\\))\s*$", "", text).strip()
                if not latex:
                    continue
            coords = raw.get("block_bbox")
            bbox = [float(x) for x in coords] if coords is not None and len(coords) == 4 else None
            if bbox and not all(math.isfinite(x) for x in bbox):
                bbox = None
            blocks.append(ContentBlock(type=kind, content=text, latex=latex, bbox=bbox))
    if len(blocks) > 100 or sum(len(b.content) for b in blocks) > 32000:
        raise ValueError("OCR output exceeds content limits")
    markdown = "\n\n".join(f"$$\n{b.latex}\n$$" if b.type == "formula" else b.content for b in blocks)
    return blocks, markdown, [b.latex for b in blocks if b.latex is not None]
