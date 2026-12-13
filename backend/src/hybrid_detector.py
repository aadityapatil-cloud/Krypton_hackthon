"""Hybrid PII detector combining structured rules with ML/NLP detectors."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Dict, List, Mapping, Optional, Sequence

from src.label_utils import make_entity, normalize_entities, trim_entity_span
from src.regex_detector import is_phone_in_context

MODEL_NAME = "Hybrid"
DEFAULT_HYBRID_CONFIG_PATH = Path("models/hybrid_config.json")

# Documented source priority per PII category:
# - Structured identifiers (EMAIL, URL_PERSONAL, PHONE_NUM, USERNAME): Regex first, then ML models.
# - Contextual entities (NAME_STUDENT, STREET_ADDRESS): fine-tuned / contextual models first.
CATEGORY_MODEL_PRIORITY: Dict[str, Dict[str, int]] = {
    "EMAIL": {"Regex": 5, "CRF": 4, "DistilBERT": 4, "spaCy": 3, "GLiNER": 2},
    "URL_PERSONAL": {"Regex": 5, "CRF": 4, "DistilBERT": 4, "spaCy": 3, "GLiNER": 2},
    "PHONE_NUM": {"Regex": 5, "CRF": 4, "DistilBERT": 4, "spaCy": 3, "GLiNER": 2},
    "USERNAME": {"Regex": 5, "CRF": 4, "DistilBERT": 4, "spaCy": 3, "GLiNER": 2},
    "NAME_STUDENT": {"CRF": 5, "DistilBERT": 5, "GLiNER": 3, "spaCy": 3, "Regex": 1},
    "STREET_ADDRESS": {"CRF": 5, "DistilBERT": 5, "spaCy": 4, "GLiNER": 3, "Regex": 2},
}


class HybridPIIDetector:
    """
    Merges predictions from multiple detectors using a documented policy:
      1. Optional detector allowlist (`enabled_models`) and per-category source allowlist
         (`category_sources`) to exclude noisy detectors for specific entity types.
      2. Confidence thresholding: drops scored predictions below `min_scores[model]`
         (or `min_score`); unscored predictions (`score=None`) are retained without
         fabricating scores.
      3. Boundary normalization: trims leading/trailing sentence punctuation and recalculates
         exact `(start, end)` offsets in `text`.
      4. Duplicate merging: collapses identical `(label, start, end)` spans across detectors,
         retaining the highest-priority detector's score (or `None`).
      5. Overlap resolution: resolves overlapping spans by `(category_model_priority,
         score_or_neutral, span_length)`.
    """

    model_name = MODEL_NAME

    def __init__(
        self,
        min_score: float = 0.35,
        min_scores: Optional[Dict[str, float]] = None,
        enabled_models: Optional[Sequence[str]] = None,
        category_sources: Optional[Dict[str, Sequence[str]]] = None,
        config_name: str = "default",
    ) -> None:
        self.min_score = min_score
        self.min_scores = min_scores or {}
        self.enabled_models = list(enabled_models) if enabled_models is not None else None
        self.category_sources = (
            {k: list(v) for k, v in category_sources.items()}
            if category_sources is not None
            else None
        )
        self.config_name = config_name

    @classmethod
    def from_saved_config(
        cls, config_path: Path | str = DEFAULT_HYBRID_CONFIG_PATH
    ) -> "HybridPIIDetector":
        path = Path(config_path)
        if not path.exists():
            return cls()
        data = json.loads(path.read_text(encoding="utf-8"))
        return cls(
            min_score=float(data.get("min_score", 0.35)),
            min_scores=data.get("min_scores"),
            enabled_models=data.get("enabled_models"),
            category_sources=data.get("category_sources"),
            config_name=str(data.get("config_name", "validated")),
        )

    def active_sources(self, available_models: Sequence[str]) -> List[str]:
        if self.enabled_models is None:
            return list(available_models)
        allowed = set(self.enabled_models)
        return [m for m in available_models if m in allowed]

    def combine(
        self,
        text: str,
        predictions_by_model: Mapping[str, Sequence[Dict]],
    ) -> List[Dict]:
        """Merge already-computed model predictions for a single document."""
        if not isinstance(text, str) or not text.strip():
            return []

        active_sources = self.active_sources(
            [m for m, ents in predictions_by_model.items() if ents is not None]
        )
        output_model_name = (
            self.model_name
            if len(active_sources) >= 2
            else (active_sources[0] if active_sources else self.model_name)
        )

        candidates: List[Dict] = []
        for model_name in active_sources:
            ents = predictions_by_model.get(model_name, [])
            threshold = self.min_scores.get(model_name, self.min_score)
            for ent in ents:
                score = ent.get("score")
                if score is not None and float(score) < threshold:
                    continue
                label = ent.get("label", "")
                if self.category_sources is not None and label in self.category_sources:
                    if model_name not in self.category_sources[label]:
                        continue
                start = int(ent.get("start", -1))
                end = int(ent.get("end", -1))
                if not (0 <= start < end <= len(text)):
                    continue
                start, end = trim_entity_span(text, start, end, label)
                if end <= start:
                    continue
                if label == "PHONE_NUM" and not is_phone_in_context(text, start, end):
                    continue
                candidates.append(
                    make_entity(
                        label=label,
                        text=text[start:end],
                        start=start,
                        end=end,
                        model=model_name,
                        score=score,
                    )
                )

        # Deduplicate exact (label, start, end) keeping best-ranked source
        by_key: Dict[tuple, tuple] = {}
        for cand in candidates:
            key = (cand["label"], cand["start"], cand["end"])
            rank = (
                CATEGORY_MODEL_PRIORITY.get(cand["label"], {}).get(cand["model"], 0),
                cand["score"] if cand["score"] is not None else 0.5,
            )
            if key not in by_key or rank > by_key[key][0]:
                by_key[key] = (rank, cand)

        deduped = [v[1] for v in by_key.values()]
        deduped.sort(key=lambda e: (e["start"], e["end"]))

        resolved: List[Dict] = []
        for cand in deduped:
            if not resolved or cand["start"] >= resolved[-1]["end"]:
                resolved.append(cand)
                continue
            prev = resolved[-1]
            cand_rank = (
                CATEGORY_MODEL_PRIORITY.get(cand["label"], {}).get(cand["model"], 0),
                cand["score"] if cand["score"] is not None else 0.5,
                cand["end"] - cand["start"],
            )
            prev_rank = (
                CATEGORY_MODEL_PRIORITY.get(prev["label"], {}).get(prev["model"], 0),
                prev["score"] if prev["score"] is not None else 0.5,
                prev["end"] - prev["start"],
            )
            if cand_rank > prev_rank:
                resolved[-1] = cand

        final_spans = [
            make_entity(
                label=e["label"],
                text=e["text"],
                start=e["start"],
                end=e["end"],
                model=output_model_name,
                score=e["score"],
            )
            for e in resolved
        ]
        return normalize_entities(final_spans, text, resolve_overlaps=True)
