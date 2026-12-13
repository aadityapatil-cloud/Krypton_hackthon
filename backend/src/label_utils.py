"""Label schema, BIO/span conversion utilities, and span normalization."""

from __future__ import annotations

import re
from typing import Dict, List, Optional, Sequence, Tuple

_REDACTED_PLACEHOLDER_RE = re.compile(r"^(?:\[[A-Z0-9_]+\]|\*{4,})$")

ENTITY_TYPES: Tuple[str, ...] = (
    "NAME_STUDENT",
    "EMAIL",
    "PHONE_NUM",
    "STREET_ADDRESS",
    "URL_PERSONAL",
    "USERNAME",
)

EXTENDED_ENTITY_TYPES: Tuple[str, ...] = (
    *ENTITY_TYPES,
    "BANK",
    "ID_NUMBER",
)

BIO_LABELS: Tuple[str, ...] = (
    "O",
    "B-NAME_STUDENT",
    "I-NAME_STUDENT",
    "B-EMAIL",
    "I-EMAIL",
    "B-PHONE_NUM",
    "I-PHONE_NUM",
    "B-STREET_ADDRESS",
    "I-STREET_ADDRESS",
    "B-URL_PERSONAL",
    "I-URL_PERSONAL",
    "B-USERNAME",
    "I-USERNAME",
)

LABEL2ID: Dict[str, int] = {label: idx for idx, label in enumerate(BIO_LABELS)}
ID2LABEL: Dict[int, str] = {idx: label for idx, label in enumerate(BIO_LABELS)}

# Priority order for resolving overlapping spans when scores are equal or missing.
DEFAULT_LABEL_PRIORITY: Dict[str, int] = {
    "BANK": 8,
    "ID_NUMBER": 7,
    "EMAIL": 6,
    "URL_PERSONAL": 5,
    "PHONE_NUM": 4,
    "STREET_ADDRESS": 3,
    "USERNAME": 2,
    "NAME_STUDENT": 1,
}


def tokens_to_char_offsets(text: str, tokens: Sequence[str]) -> List[Tuple[int, int]]:
    """Align tokens sequentially to exact character [start, end) offsets in text."""
    offsets: List[Tuple[int, int]] = []
    cursor = 0
    for tok in tokens:
        if not tok:
            offsets.append((cursor, cursor))
            continue
        idx = text.find(tok, cursor)
        if idx == -1:
            # Fallback: strip whitespace and try again from cursor
            stripped = tok.strip()
            idx = text.find(stripped, cursor) if stripped else -1
            if idx == -1:
                raise ValueError(
                    f"Cannot align token {tok!r} in text starting at index {cursor}"
                )
            start = idx
            end = idx + len(stripped)
        else:
            start = idx
            end = idx + len(tok)
        offsets.append((start, end))
        cursor = end
    return offsets


def bio_to_spans(
    text: str,
    tokens: Sequence[str],
    labels: Sequence[str],
    model: str = "GROUND_TRUTH",
    score: Optional[float] = None,
    token_scores: Optional[Sequence[Optional[float]]] = None,
) -> List[Dict]:
    """Convert token-level BIO labels into character-level entity spans."""
    if len(tokens) != len(labels):
        raise ValueError(
            f"Token count ({len(tokens)}) does not match label count ({len(labels)})"
        )
    if not tokens:
        return []

    offsets = tokens_to_char_offsets(text, tokens)
    spans: List[Dict] = []
    active_label: Optional[str] = None
    active_start: Optional[int] = None
    active_end: Optional[int] = None
    active_scores: List[float] = []

    def _flush() -> None:
        nonlocal active_label, active_start, active_end, active_scores
        if active_label is not None and active_start is not None and active_end is not None:
            span_score: Optional[float] = score
            if active_scores:
                span_score = round(sum(active_scores) / len(active_scores), 4)
            spans.append(
                {
                    "label": active_label,
                    "text": text[active_start:active_end],
                    "start": active_start,
                    "end": active_end,
                    "score": span_score,
                    "model": model,
                }
            )
        active_label = None
        active_start = None
        active_end = None
        active_scores = []

    for idx, (label, (tok_start, tok_end)) in enumerate(zip(labels, offsets)):
        tok_score = (
            token_scores[idx]
            if token_scores is not None and idx < len(token_scores)
            else None
        )
        if not label or label == "O":
            _flush()
            continue

        if "-" in label:
            prefix, ent_type = label.split("-", 1)
        else:
            prefix, ent_type = "B", label

        if ent_type not in ENTITY_TYPES:
            _flush()
            continue

        if prefix == "B" or active_label != ent_type:
            _flush()
            active_label = ent_type
            active_start = tok_start
            active_end = tok_end
            if tok_score is not None:
                active_scores.append(float(tok_score))
        else:
            active_end = tok_end
            if tok_score is not None:
                active_scores.append(float(tok_score))

    _flush()
    return spans


def spans_to_bio(
    text: str,
    tokens: Sequence[str],
    spans: Sequence[Dict],
) -> List[str]:
    """Convert character-level entity spans back to token-level BIO labels."""
    if not tokens:
        return []
    offsets = tokens_to_char_offsets(text, tokens)
    labels = ["O"] * len(tokens)

    sorted_spans = sorted(spans, key=lambda s: (int(s["start"]), int(s["end"])))
    for span in sorted_spans:
        ent_label = span.get("label", "")
        if ent_label not in ENTITY_TYPES:
            continue
        s_start = int(span["start"])
        s_end = int(span["end"])
        first = True
        for i, (t_start, t_end) in enumerate(offsets):
            # Overlap check between [t_start, t_end) and [s_start, s_end)
            if t_end > s_start and t_start < s_end:
                if labels[i] == "O":
                    labels[i] = f"{'B' if first else 'I'}-{ent_label}"
                    first = False
    return labels


def make_entity(
    label: str,
    text: str,
    start: int,
    end: int,
    model: str,
    score: Optional[float] = None,
) -> Dict:
    """Create a standardized entity dictionary."""
    return {
        "label": label,
        "text": text,
        "start": int(start),
        "end": int(end),
        "score": round(float(score), 4) if score is not None else None,
        "model": model,
    }


_LEADING_TRIM = set(" \t\r\n,;:'\"“”‘’[{!?")
_TRAILING_TRIM = set(" \t\r\n,;:'\"“”‘’]}!?")
_STREET_ABBREVS = ("st.", "rd.", "ave.", "dr.", "blvd.", "ln.", "ct.", "pl.", "cir.", "ter.", "pkwy.")


def trim_entity_span(source_text: str, start: int, end: int, label: str) -> Tuple[int, int]:
    """Trim leading/trailing sentence punctuation and whitespace while preserving exact offsets."""
    while start < end and source_text[start] in _LEADING_TRIM:
        start += 1
    while end > start and source_text[end - 1] in _TRAILING_TRIM:
        end -= 1

    # Strip trailing period unless it belongs to a street abbreviation like "St." or "Rd."
    while end > start and source_text[end - 1] == ".":
        if label == "STREET_ADDRESS" and source_text[start:end].lower().endswith(_STREET_ABBREVS):
            break
        end -= 1

    # Strip unbalanced wrapping parentheses, e.g. "(alice@example.com)" -> "alice@example.com"
    # while preserving "(95) 94215-7906".
    while start < end and source_text[start] == "(" and source_text[end - 1] == ")":
        inner = source_text[start + 1 : end - 1]
        if "(" not in inner and ")" not in inner:
            start += 1
            end -= 1
        else:
            break
    while end > start and source_text[end - 1] == ")":
        snippet = source_text[start:end]
        if snippet.count(")") > snippet.count("("):
            end -= 1
        else:
            break

    # Re-trim any whitespace exposed after stripping periods/parens
    while start < end and source_text[start].isspace():
        start += 1
    while end > start and source_text[end - 1].isspace():
        end -= 1
    return start, end


def normalize_entities(
    entities: Sequence[Dict],
    source_text: str,
    resolve_overlaps: bool = True,
    trim_punctuation: bool = True,
) -> List[Dict]:
    """Validate bounds, trim punctuation, deduplicate, resolve overlaps, and sort spans."""
    if not source_text or not entities:
        return []

    text_len = len(source_text)
    cleaned: List[Dict] = []
    seen = set()

    for ent in entities:
        label = ent.get("label")
        if label not in EXTENDED_ENTITY_TYPES:
            continue
        start = int(ent.get("start", -1))
        end = int(ent.get("end", -1))
        if start < 0 or end <= start or end > text_len:
            continue

        if trim_punctuation:
            start, end = trim_entity_span(source_text, start, end, label)
            if end <= start:
                continue

        exact_text = source_text[start:end]
        if _REDACTED_PLACEHOLDER_RE.match(exact_text.strip()):
            continue
        # Also skip spans that fall strictly inside a [PLACEHOLDER] token
        if start > 0 and end < text_len and source_text[start - 1] == "[" and source_text[end] == "]":
            continue
        key = (label, start, end)
        if key in seen:
            continue
        seen.add(key)

        score = ent.get("score")
        cleaned.append(
            {
                "label": label,
                "text": exact_text,
                "start": start,
                "end": end,
                "score": round(float(score), 4) if score is not None else None,
                "model": str(ent.get("model", "UNKNOWN")),
            }
        )

    cleaned.sort(key=lambda e: (e["start"], e["end"]))

    if not resolve_overlaps or len(cleaned) <= 1:
        return cleaned

    resolved: List[Dict] = []
    for candidate in cleaned:
        if not resolved:
            resolved.append(candidate)
            continue

        prev = resolved[-1]
        if candidate["start"] >= prev["end"]:
            resolved.append(candidate)
            continue

        # Overlapping spans: pick higher priority/score, then longer span.
        cand_rank = (
            DEFAULT_LABEL_PRIORITY.get(candidate["label"], 0),
            candidate["score"] if candidate["score"] is not None else 0.5,
            candidate["end"] - candidate["start"],
        )
        prev_rank = (
            DEFAULT_LABEL_PRIORITY.get(prev["label"], 0),
            prev["score"] if prev["score"] is not None else 0.5,
            prev["end"] - prev["start"],
        )
        if cand_rank > prev_rank:
            resolved[-1] = candidate

    return resolved
