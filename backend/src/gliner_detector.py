"""GLiNER zero-shot / pretrained PII detector using urchade/gliner_multi_pii-v1."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Dict, List, Optional

from src.label_utils import make_entity, normalize_entities

MODEL_NAME = "GLiNER"
DEFAULT_GLINER_MODEL_ID = "urchade/gliner_multi_pii-v1"
DEFAULT_GLINER_CACHE_DIR = Path("models/gliner")

GLINER_QUERY_LABELS: List[str] = [
    "person name",
    "email address",
    "phone number",
    "street address",
    "personal website url",
    "username",
]

GLINER_LABEL_MAP: Dict[str, str] = {
    "person name": "NAME_STUDENT",
    "person": "NAME_STUDENT",
    "name": "NAME_STUDENT",
    "email address": "EMAIL",
    "email": "EMAIL",
    "phone number": "PHONE_NUM",
    "phone": "PHONE_NUM",
    "mobile phone number": "PHONE_NUM",
    "street address": "STREET_ADDRESS",
    "address": "STREET_ADDRESS",
    "personal website url": "URL_PERSONAL",
    "website": "URL_PERSONAL",
    "url": "URL_PERSONAL",
    "username": "USERNAME",
}


class GLiNERPIIDetector:
    """Pretrained GLiNER PII detector (not fine-tuned on local dataset)."""

    model_name = MODEL_NAME
    is_pretrained = True
    is_finetuned = False

    def __init__(
        self,
        model_id: str = DEFAULT_GLINER_MODEL_ID,
        cache_dir: Path | str = DEFAULT_GLINER_CACHE_DIR,
        threshold: float = 0.35,
        chunk_chars: int = 1400,
        chunk_overlap: int = 150,
    ) -> None:
        self.model_id = model_id
        self.cache_dir = Path(cache_dir)
        self.threshold = threshold
        self.chunk_chars = chunk_chars
        self.chunk_overlap = chunk_overlap
        self._model = None

    def load(self) -> "GLiNERPIIDetector":
        if self._model is not None:
            return self
        try:
            from gliner import GLiNER
        except ImportError as exc:
            raise RuntimeError(
                "The 'gliner' package is not installed. Install it with: pip install gliner"
            ) from exc

        local_dir = self.cache_dir / "model"
        offline = os.environ.get("HF_HUB_OFFLINE") == "1"
        try:
            if local_dir.exists() and any(local_dir.iterdir()):
                self._model = GLiNER.from_pretrained(str(local_dir), local_files_only=True)
            else:
                self._model = GLiNER.from_pretrained(
                    self.model_id, local_files_only=offline
                )
                local_dir.parent.mkdir(parents=True, exist_ok=True)
                self._model.save_pretrained(str(local_dir))
        except Exception as exc:
            raise RuntimeError(
                f"Failed to load GLiNER model '{self.model_id}': {exc}"
            ) from exc
        return self

    def unload(self) -> None:
        self._model = None

    def _iter_chunks(self, text: str):
        n = len(text)
        if n <= self.chunk_chars:
            yield 0, text
            return
        start = 0
        while start < n:
            end = min(n, start + self.chunk_chars)
            if end < n:
                ws = text.rfind(" ", start + self.chunk_chars // 2, end)
                if ws != -1:
                    end = ws
            yield start, text[start:end]
            if end >= n:
                break
            next_start = max(start + 1, end - self.chunk_overlap)
            ws_next = text.find(" ", next_start)
            start = ws_next + 1 if ws_next != -1 and ws_next < end else next_start

    def predict(self, text: str) -> List[Dict]:
        if not isinstance(text, str) or not text.strip():
            return []
        self.load()
        assert self._model is not None

        raw_entities: List[Dict] = []
        for offset, chunk in self._iter_chunks(text):
            if not chunk.strip():
                continue
            preds = self._model.predict_entities(
                chunk, GLINER_QUERY_LABELS, threshold=self.threshold
            )
            for pred in preds:
                mapped = GLINER_LABEL_MAP.get(str(pred.get("label", "")).lower())
                if not mapped:
                    continue
                g_start = offset + int(pred["start"])
                g_end = offset + int(pred["end"])
                if 0 <= g_start < g_end <= len(text):
                    raw_entities.append(
                        make_entity(
                            label=mapped,
                            text=text[g_start:g_end],
                            start=g_start,
                            end=g_end,
                            model=self.model_name,
                            score=float(pred.get("score", 0.0)),
                        )
                    )

        return normalize_entities(raw_entities, text, resolve_overlaps=True)
