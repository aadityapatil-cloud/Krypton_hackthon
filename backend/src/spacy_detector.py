"""spaCy custom NER PII detector."""

from __future__ import annotations

import random
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

from src.label_utils import ENTITY_TYPES, make_entity, normalize_entities

MODEL_NAME = "spaCy"
DEFAULT_SPACY_MODEL_DIR = Path("models/spacy/pii_ner")


class SpacyPIIDetector:
    """Custom spaCy NER detector trained on document-level PII spans."""

    model_name = MODEL_NAME

    def __init__(self, model_dir: Path | str = DEFAULT_SPACY_MODEL_DIR) -> None:
        self.model_dir = Path(model_dir)
        self._nlp = None

    @property
    def is_trained(self) -> bool:
        return self._nlp is not None or (self.model_dir / "meta.json").exists()

    def load(self) -> "SpacyPIIDetector":
        if self._nlp is not None:
            return self
        try:
            import spacy
        except ImportError as exc:
            raise RuntimeError(
                "The 'spacy' package is not installed. Install it with: pip install spacy"
            ) from exc

        if not (self.model_dir / "meta.json").exists():
            raise FileNotFoundError(
                f"Trained spaCy model not found at {self.model_dir}. Run training first."
            )
        self._nlp = spacy.load(self.model_dir)
        return self

    def unload(self) -> None:
        self._nlp = None

    def train(
        self,
        train_docs: Sequence[Dict],
        n_iter: int = 12,
        batch_size: int = 16,
        dropout: float = 0.2,
        seed: int = 42,
    ) -> Dict[str, object]:
        """Train custom spaCy NER pipeline using character-offset spans."""
        try:
            import spacy
            from spacy.training import Example, offsets_to_biluo_tags
            from spacy.util import compounding, filter_spans, minibatch
        except ImportError as exc:
            raise RuntimeError(
                "The 'spacy' package is not installed. Install it with: pip install spacy"
            ) from exc

        nlp = spacy.blank("en")
        ner = nlp.add_pipe("ner", last=True)
        for label in ENTITY_TYPES:
            ner.add_label(label)

        examples: List[Example] = []
        skipped_misaligned = 0

        for record in train_docs:
            text = record["text"]
            gt_spans = record.get("ground_truth_spans", [])
            doc = nlp.make_doc(text)

            # Build validated non-overlapping char spans
            char_spans = []
            for ent in gt_spans:
                span = doc.char_span(
                    int(ent["start"]),
                    int(ent["end"]),
                    label=ent["label"],
                    alignment_mode="contract",
                )
                if span is not None:
                    char_spans.append(span)

            filtered = filter_spans(char_spans)
            entities = [(s.start_char, s.end_char, s.label_) for s in filtered]
            biluo = offsets_to_biluo_tags(doc, entities)
            if "-" in biluo:
                skipped_misaligned += 1
                continue

            examples.append(Example.from_dict(doc, {"entities": entities}))

        random.seed(seed)
        optimizer = nlp.begin_training()
        losses_history: List[float] = []

        for _ in range(n_iter):
            random.shuffle(examples)
            losses: Dict[str, float] = {}
            batches = minibatch(examples, size=compounding(4.0, float(batch_size), 1.001))
            for batch in batches:
                nlp.update(batch, drop=dropout, sgd=optimizer, losses=losses)
            losses_history.append(round(float(losses.get("ner", 0.0)), 4))

        self.model_dir.mkdir(parents=True, exist_ok=True)
        nlp.to_disk(self.model_dir)
        self._nlp = nlp

        return {
            "model": self.model_name,
            "train_documents": len(examples),
            "skipped_misaligned": skipped_misaligned,
            "n_iter": n_iter,
            "final_ner_loss": losses_history[-1] if losses_history else None,
            "model_dir": str(self.model_dir),
        }

    def predict(self, text: str) -> List[Dict]:
        if not isinstance(text, str) or not text.strip():
            return []
        self.load()
        assert self._nlp is not None

        doc = self._nlp(text)
        raw_entities = [
            make_entity(
                label=ent.label_,
                text=ent.text,
                start=ent.start_char,
                end=ent.end_char,
                model=self.model_name,
                score=None,
            )
            for ent in doc.ents
            if ent.label_ in ENTITY_TYPES
        ]
        return normalize_entities(raw_entities, text, resolve_overlaps=True)
