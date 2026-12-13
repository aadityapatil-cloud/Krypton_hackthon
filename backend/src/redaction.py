"""PII redaction engine supporting placeholder, mask, and remove modes."""

from __future__ import annotations

import re
from typing import Dict, Sequence

from src.label_utils import normalize_entities

VALID_REDACTION_MODES = ("placeholder", "mask", "remove")


def _mask_text(value: str) -> str:
    """Replace PII characters with asterisks without leaking any original characters."""
    if not value:
        return "****"
    return "*" * len(value)


def redact_text(
    text: str,
    entities: Sequence[Dict],
    mode: str = "placeholder",
) -> str:
    """
    Redact detected PII spans from text using original character offsets.

    Processes normalized, non-overlapping spans from right to left to preserve offsets
    and prevent double replacement.
    Modes:
      - 'placeholder': replaces span with [LABEL] (default)
      - 'mask': replaces span with asterisks (e.g. ********)
      - 'remove': removes span completely without corrupting remaining text
    """
    if not isinstance(text, str) or not text:
        return "" if text is None else str(text)

    if mode not in VALID_REDACTION_MODES:
        raise ValueError(
            f"Unsupported redaction mode '{mode}'. Choose from {VALID_REDACTION_MODES}."
        )

    normalized = normalize_entities(entities, text, resolve_overlaps=True)
    redacted = text

    for ent in sorted(normalized, key=lambda e: e["start"], reverse=True):
        start, end, label = ent["start"], ent["end"], ent["label"]
        if mode == "mask":
            replacement = _mask_text(ent["text"])
        elif mode == "remove":
            replacement = ""
        else:
            replacement = f"[{label}]"
        redacted = redacted[:start] + replacement + redacted[end:]

    if mode == "remove":
        # Clean up double horizontal spaces or space before punctuation left by removal
        redacted = re.sub(r"[ \t]{2,}", " ", redacted)
        redacted = re.sub(r"[ \t]+([,.;:!?])", r"\1", redacted)
        redacted = redacted.strip()

    return redacted
