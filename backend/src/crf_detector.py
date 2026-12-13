"""CRF sequence-labeling PII detector using sklearn-crfsuite."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import joblib
import sklearn_crfsuite

from src.label_utils import bio_to_spans, normalize_entities

DEFAULT_CRF_MODEL_PATH = Path("models/crf/crf_model.joblib")
MODEL_NAME = "CRF"
_TOKEN_RE = re.compile(r"\S+")


def _word_shape(word: str) -> str:
    chars = []
    for ch in word:
        if ch.isupper():
            chars.append("X")
        elif ch.islower():
            chars.append("x")
        elif ch.isdigit():
            chars.append("d")
        else:
            chars.append(ch)
    return "".join(chars)


def _short_shape(shape: str) -> str:
    if not shape:
        return ""
    out = [shape[0]]
    for ch in shape[1:]:
        if ch != out[-1]:
            out.append(ch)
    return "".join(out)


def token_features(tokens: Sequence[str], idx: int) -> Dict[str, object]:
    """Extract rich lexical, orthographic, and contextual features for token idx."""
    word = tokens[idx]
    shape = _word_shape(word)
    n = len(tokens)
    pos_bucket = int((idx / max(n - 1, 1)) * 10)

    feats: Dict[str, object] = {
        "bias": 1.0,
        "word": word,
        "word.lower": word.lower(),
        "word[-3:]": word[-3:],
        "word[-2:]": word[-2:],
        "word[:3]": word[:3],
        "word[:2]": word[:2],
        "word.isupper": word.isupper(),
        "word.istitle": word.istitle(),
        "word.isdigit": word.isdigit(),
        "word.isalnum": word.isalnum(),
        "has.digit": any(c.isdigit() for c in word),
        "has.at": "@" in word,
        "has.dot": "." in word,
        "has.hyphen": "-" in word,
        "has.slash": "/" in word,
        "has.colon": ":" in word,
        "shape": shape,
        "short_shape": _short_shape(shape),
        "len": len(word),
        "pos_bucket": pos_bucket,
    }

    for offset, prefix in ((-2, "-2"), (-1, "-1"), (1, "+1"), (2, "+2")):
        j = idx + offset
        if 0 <= j < n:
            neighbor = tokens[j]
            n_shape = _word_shape(neighbor)
            feats.update(
                {
                    f"{prefix}:word.lower": neighbor.lower(),
                    f"{prefix}:word.istitle": neighbor.istitle(),
                    f"{prefix}:word.isdigit": neighbor.isdigit(),
                    f"{prefix}:short_shape": _short_shape(n_shape),
                    f"{prefix}:has.at": "@" in neighbor,
                }
            )
        else:
            feats["BOS" if offset < 0 else "EOS"] = True

    return feats


def doc_to_features(tokens: Sequence[str]) -> List[Dict[str, object]]:
    return [token_features(tokens, i) for i in range(len(tokens))]


def tokenize_for_crf(text: str) -> List[str]:
    """Whitespace-delimited tokenization matching dataset token structure."""
    return [m.group(0) for m in _TOKEN_RE.finditer(text)]


class CRFPIIDetector:
    """Wrapper for training, saving, loading, and predicting with CRF."""

    model_name = MODEL_NAME

    def __init__(self, model_path: Path | str = DEFAULT_CRF_MODEL_PATH) -> None:
        self.model_path = Path(model_path)
        self._crf: Optional[sklearn_crfsuite.CRF] = None

    @property
    def is_trained(self) -> bool:
        return self._crf is not None or self.model_path.exists()

    def load(self) -> "CRFPIIDetector":
        if self._crf is not None:
            return self
        if not self.model_path.exists():
            raise FileNotFoundError(
                f"CRF model not found at {self.model_path}. Run training first."
            )
        self._crf = joblib.load(self.model_path)
        return self

    def train(
        self,
        train_docs: Sequence[Dict],
        c1: float = 0.1,
        c2: float = 0.1,
        max_iterations: int = 100,
    ) -> Dict[str, object]:
        """Train CRF on document token lists and BIO labels, then save checkpoint."""
        X_train = [doc_to_features(doc["tokens"]) for doc in train_docs]
        y_train = [doc["labels"] for doc in train_docs]

        crf = sklearn_crfsuite.CRF(
            algorithm="lbfgs",
            c1=c1,
            c2=c2,
            max_iterations=max_iterations,
            all_possible_transitions=True,
        )
        crf.fit(X_train, y_train)

        self.model_path.parent.mkdir(parents=True, exist_ok=True)
        joblib.dump(crf, self.model_path)
        self._crf = crf
        return {
            "model": self.model_name,
            "train_documents": len(train_docs),
            "model_path": str(self.model_path),
            "c1": c1,
            "c2": c2,
            "max_iterations": max_iterations,
        }

    def predict(
        self,
        text: str,
        tokens: Optional[Sequence[str]] = None,
    ) -> List[Dict]:
        """Predict PII spans in text."""
        if not isinstance(text, str) or not text.strip():
            return []
        self.load()
        assert self._crf is not None

        toks = list(tokens) if tokens is not None else tokenize_for_crf(text)
        if not toks:
            return []

        feats = doc_to_features(toks)
        pred_labels = self._crf.predict_single(feats)
        marginals = self._crf.predict_marginals_single(feats)
        token_scores = [
            marginals[i].get(lbl, 0.0) for i, lbl in enumerate(pred_labels)
        ]

        spans = bio_to_spans(
            text=text,
            tokens=toks,
            labels=pred_labels,
            model=self.model_name,
            token_scores=token_scores,
        )
        return normalize_entities(spans, text, resolve_overlaps=True)
