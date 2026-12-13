"""Structure-aware CSV and JSON PII detection, redaction, and verification."""

from __future__ import annotations

import csv
import io
import json
import re
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

from src.label_utils import make_entity
from src.redaction import VALID_REDACTION_MODES
from src.regex_detector import (
    _NON_NAME_WORDS,
    detect_bank_accounts,
    is_bank_account_key,
    is_phone_in_context,
)

_PLACEHOLDER_ONLY_RE = re.compile(r"^\s*(?:\[[A-Z0-9_]+\]|\*{4,})\s*$")
_PLACEHOLDER_TOKEN_RE = re.compile(r"\[[A-Z0-9_]+\]|\*{4,}")
_AADHAAR_ID_RE = re.compile(r"(?<![+\d])[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}(?!\d)")
_PAN_ID_RE = re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b")
_INLINE_NAME_PREP_RE = re.compile(
    r"\b(?:for|to|from|with|by|attn|attention)\s+([A-Z][a-z'-]{1,20}(?:\s+[A-Z][a-z'-]{1,20}){1,2})\b"
)

_NAME_KEY_HINTS = frozenset({
    "name", "full_name", "fullname", "first_name", "last_name", "student_name",
    "customer", "customer_name", "employee", "employee_name", "applicant",
    "applicant_name", "candidate", "author", "person", "contact_person", "user_name",
})

_NON_PERSON_EXTRA = frozenset({
    "pune", "mumbai", "delhi", "bengaluru", "bangalore", "hyderabad", "chennai",
    "kolkata", "nagpur", "nashik", "ahmedabad", "jaipur", "india", "maharashtra",
    "karnataka", "street", "road", "avenue", "lane", "drive", "boulevard",
    "terrace", "park", "nagar", "colony", "sector", "apartment", "suite",
    "flat", "house", "plot", "unknown", "none", "null", "true", "false",
    "active", "inactive", "pending", "approved", "rejected", "critical", "high",
    "medium", "low", "redacted", "sample", "quarterly", "summary", "financial",
    "privacy", "policy", "compliance", "audit", "report", "version", "status",
})

_CSV_COL_MAP: Tuple[Tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"aadhaar|aadhar|national_?id|ssn|passport|^id_?num(?:ber)?$|^id$", re.I), "ID_NUMBER"),
    (re.compile(r"^pan(?:_?(?:no|num|number|card))?$", re.I), "ID_NUMBER"),
    (re.compile(r"e-?mail", re.I), "EMAIL"),
    (re.compile(r"phone|mobile|contact_?no|tel", re.I), "PHONE_NUM"),
    (re.compile(r"address|street", re.I), "STREET_ADDRESS"),
    (re.compile(r"user_?name|user_?id|handle|login", re.I), "USERNAME"),
    (re.compile(r"^(?:url|website|site|portfolio|link|profile_?url|personal_?url)$", re.I), "URL_PERSONAL"),
    (re.compile(r"^(?:full|first|last|customer|student|applicant|employee|person)?[_ ]?name$", re.I), "NAME_STUDENT"),
)


def try_parse_json(text: str) -> Optional[Any]:
    """Parse JSON safely only when text represents a JSON object or array."""
    if not isinstance(text, str):
        return None
    stripped = text.strip()
    if not stripped or stripped[0] not in ("{", "["):
        return None
    try:
        parsed = json.loads(stripped)
    except (json.JSONDecodeError, ValueError):
        return None
    if isinstance(parsed, (dict, list)):
        return parsed
    return None


def parse_csv_rows(text: str) -> List[List[str]]:
    """Parse RFC-4180 CSV text handling quoted commas, newlines, and escaped quotes."""
    if not isinstance(text, str) or not text:
        return []
    normalized = text.replace("\r\n", "\n").replace("\r", "\n")
    reader = csv.reader(io.StringIO(normalized, newline=""), dialect="excel")
    rows = list(reader)
    # Strip trailing empty row caused by final newline if non-empty rows exist
    while len(rows) > 1 and rows[-1] == []:
        rows.pop()
    return rows


def serialize_csv_rows(rows: Sequence[Sequence[str]]) -> str:
    """Serialize rows back to RFC-4180 CSV text preserving structure."""
    buf = io.StringIO()
    writer = csv.writer(buf, dialect="excel", lineterminator="\n")
    for row in rows:
        writer.writerow(row)
    return buf.getvalue().rstrip("\n")


def _is_header_cell(cell: str) -> bool:
    c = cell.strip()
    if not c or "@" in c or "://" in c:
        return False
    if _AADHAAR_ID_RE.search(c) or _PAN_ID_RE.search(c):
        return False
    return bool(re.match(r"^[A-Za-z_][A-Za-z0-9_ \t-]{0,40}$", c))


def is_csv_header_row(rows: Sequence[Sequence[str]]) -> bool:
    """Determine if row 0 is a CSV header row rather than data."""
    if not rows or not rows[0]:
        return False
    if len(rows) >= 2:
        # Multi-row CSV: treat row 0 as header when cells look like column labels (no emails/URLs/IDs)
        non_empty = [c for c in rows[0] if c.strip()]
        return bool(non_empty) and all(_is_header_cell(c) for c in non_empty)
    # Single-row CSV: only treat as header if at least one column matches known header names
    return all(_is_header_cell(c) for c in rows[0] if c.strip()) and any(
        is_bank_account_key(c.strip()) or any(pat.search(c.strip()) for pat, _ in _CSV_COL_MAP)
        for c in rows[0]
    )


def _csv_col_type(header_cell: str) -> Optional[str]:
    h = header_cell.strip()
    if not h:
        return None
    if is_bank_account_key(h):
        return "BANK"
    for pat, label in _CSV_COL_MAP:
        if pat.search(h):
            return label
    return None


def _is_standalone_person_name(value: str, key_hint: Optional[str] = None) -> bool:
    """Detect standalone 2-3 word person names inside structured cells/values."""
    stripped = value.strip()
    if not stripped or _PLACEHOLDER_ONLY_RE.match(stripped):
        return False
    if any(ch.isdigit() or ch in "@:/\\{}[]" for ch in stripped):
        return False
    words = stripped.split()
    if key_hint and key_hint.strip().lower() in _NAME_KEY_HINTS:
        if 1 <= len(words) <= 4 and all(re.match(r"^[A-Za-z][A-Za-z'-]{1,24}$", w) for w in words):
            lows = [w.lower() for w in words]
            if not any(w in _NON_NAME_WORDS or w in _NON_PERSON_EXTRA for w in lows):
                return True
    if not (2 <= len(words) <= 3):
        return False
    for w in words:
        if not re.match(r"^(?:[A-Z][a-z'-]{1,24}|[A-Z]{2,20})$", w):
            return False
        low = w.lower()
        if low in _NON_NAME_WORDS or low in _NON_PERSON_EXTRA:
            return False
    return True


def _detect_value_entities(
    value: str,
    detect_fn: Callable[[str], List[Dict[str, Any]]],
    *,
    key_hint: Optional[str] = None,
    col_type: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Detect all PII spans inside a single unescaped string value or CSV cell."""
    if not isinstance(value, str) or not value.strip() or _PLACEHOLDER_ONLY_RE.match(value):
        return []

    candidates: List[Dict[str, Any]] = []

    # 0. Bank account numbers (explicit prose cue or bank/account key hint on 9-18 digits)
    candidates.extend(detect_bank_accounts(value, model_name="Regex", key_hint=key_hint))

    # 1. Explicit Aadhaar / 12-digit ID and PAN patterns take priority over generic PHONE_NUM
    for m in _AADHAAR_ID_RE.finditer(value):
        candidates.append(make_entity("ID_NUMBER", m.group(0), m.start(), m.end(), "Regex", None))
    for m in _PAN_ID_RE.finditer(value):
        candidates.append(make_entity("ID_NUMBER", m.group(0), m.start(), m.end(), "Regex", None))

    # 2. Run primary ML/hybrid detector on the isolated cell/value string
    for ent in detect_fn(value):
        txt = ent.get("text", "")
        if _PLACEHOLDER_ONLY_RE.match(txt):
            continue
        if ent.get("label") == "PHONE_NUM":
            if _AADHAAR_ID_RE.fullmatch(txt.strip()):
                continue
            if not is_phone_in_context(value, int(ent.get("start", -1)), int(ent.get("end", -1))):
                continue
        # Do not let CRF mislabel an isolated plain string as URL unless it actually looks like a URL
        if ent.get("label") == "URL_PERSONAL" and not re.search(r"(?:https?://|www\.|\.[a-z]{2,})", txt, re.I):
            continue
        candidates.append(dict(ent))

    # 3. Standalone person name detection (works regardless of JSON key name)
    if _is_standalone_person_name(value, key_hint=key_hint):
        s = len(value) - len(value.lstrip())
        e = len(value.rstrip())
        if e > s:
            candidates.append(make_entity("NAME_STUDENT", value[s:e], s, e, "Context", None))

    # 3b. Inline prepositional person-name cue (e.g. "for Priya Nair") guarded by stopword lists
    for m in _INLINE_NAME_PREP_RE.finditer(value):
        span_txt = m.group(1)
        words = span_txt.split()
        if all(w.lower() not in _NON_NAME_WORDS and w.lower() not in _NON_PERSON_EXTRA for w in words):
            candidates.append(make_entity("NAME_STUDENT", span_txt, m.start(1), m.end(1), "Context", None))

    # 4. CSV column header hint as fallback for non-empty non-placeholder cell (BANK requires 9-18 digits, handled above)
    if col_type and col_type != "BANK" and value.strip() and not _PLACEHOLDER_TOKEN_RE.search(value):
        s = len(value) - len(value.lstrip())
        e = len(value.rstrip())
        if e > s and not any(c["start"] == s and c["end"] == e for c in candidates):
            candidates.append(make_entity(col_type, value[s:e], s, e, "CSV_Column", None))

    # Deduplicate and resolve overlaps (BANK > ID_NUMBER > EMAIL/URL/PHONE/ADDRESS/USERNAME > NAME_STUDENT)
    priority = {
        "BANK": 8,
        "ID_NUMBER": 7,
        "EMAIL": 6,
        "URL_PERSONAL": 5,
        "PHONE_NUM": 4,
        "STREET_ADDRESS": 3,
        "USERNAME": 2,
        "NAME_STUDENT": 1,
    }
    valid: List[Dict[str, Any]] = []
    for c in candidates:
        s, e = int(c["start"]), int(c["end"])
        if 0 <= s < e <= len(value) and not _PLACEHOLDER_ONLY_RE.match(value[s:e]):
            # Skip spans strictly inside existing [PLACEHOLDER] tokens
            if s > 0 and e < len(value) and value[s - 1] == "[" and value[e] == "]":
                continue
            valid.append(c)

    valid.sort(key=lambda c: (int(c["start"]), -priority.get(c["label"], 0), -(int(c["end"]) - int(c["start"]))))
    resolved: List[Dict[str, Any]] = []
    for cand in valid:
        if not resolved or cand["start"] >= resolved[-1]["end"]:
            resolved.append(cand)
            continue
        prev = resolved[-1]
        cand_rank = (priority.get(cand["label"], 0), cand["end"] - cand["start"])
        prev_rank = (priority.get(prev["label"], 0), prev["end"] - prev["start"])
        if cand_rank > prev_rank:
            resolved[-1] = cand
    return resolved


def _redact_value(value: str, entities: Sequence[Dict[str, Any]], mode: str = "placeholder") -> str:
    if mode not in VALID_REDACTION_MODES:
        raise ValueError(f"Unsupported redaction mode '{mode}'.")
    if not entities:
        return value
    out = value
    for ent in sorted(entities, key=lambda e: int(e["start"]), reverse=True):
        s, e, lbl = int(ent["start"]), int(ent["end"]), ent["label"]
        if mode == "mask":
            rep = "*" * max(4, e - s)
        elif mode == "remove":
            rep = ""
        else:
            rep = f"[{lbl}]"
        out = out[:s] + rep + out[e:]
    if mode == "remove":
        out = re.sub(r"[ \t]{2,}", " ", out).strip()
    return out


def process_csv_text(
    text: str,
    detect_fn: Callable[[str], List[Dict[str, Any]]],
    mode: str = "placeholder",
) -> Tuple[str, List[Dict[str, Any]]]:
    """Detect and redact PII in CSV cells while preserving headers and RFC-4180 structure."""
    rows = parse_csv_rows(text)
    if not rows:
        return text, []

    has_header = is_csv_header_row(rows)
    headers = rows[0] if has_header else []
    start_row = 1 if has_header else 0

    redacted_rows: List[List[str]] = [list(rows[0])] if has_header else []
    all_findings: List[Dict[str, Any]] = []

    for r_idx in range(start_row, len(rows)):
        row = rows[r_idx]
        new_row: List[str] = []
        for c_idx, cell in enumerate(row):
            col_header = headers[c_idx] if c_idx < len(headers) else ""
            col_type = _csv_col_type(col_header) if col_header else None
            cell_ents = _detect_value_entities(
                cell, detect_fn, key_hint=col_header or None, col_type=col_type
            )
            for ent in cell_ents:
                all_findings.append({**ent, "row": r_idx, "column": col_header or f"col_{c_idx}"})
            new_row.append(_redact_value(cell, cell_ents, mode=mode))
        redacted_rows.append(new_row)

    return serialize_csv_rows(redacted_rows), all_findings


def verify_csv_redacted(
    redacted_text: str,
    detect_fn: Callable[[str], List[Dict[str, Any]]],
) -> List[Dict[str, Any]]:
    """Re-scan redacted CSV data cells (excluding header row) for any remaining PII."""
    rows = parse_csv_rows(redacted_text)
    if not rows:
        return []
    has_header = is_csv_header_row(rows)
    headers = rows[0] if has_header else []
    start_row = 1 if has_header else 0
    remaining: List[Dict[str, Any]] = []
    for r_idx in range(start_row, len(rows)):
        for c_idx, cell in enumerate(rows[r_idx]):
            col_header = headers[c_idx] if c_idx < len(headers) else ""
            # Run content + key-hint verification (without generic col_type fallback) on already-redacted cells
            leftovers = _detect_value_entities(
                cell, detect_fn, key_hint=col_header or None, col_type=None
            )
            for ent in leftovers:
                remaining.append({"label": ent["label"], "start": ent["start"], "end": ent["end"]})
    return remaining


def process_json_text(
    text: str,
    detect_fn: Callable[[str], List[Dict[str, Any]]],
    mode: str = "placeholder",
) -> Tuple[str, List[Dict[str, Any]]]:
    """Recursively detect and redact PII in JSON values while preserving keys and structure."""
    parsed = try_parse_json(text)
    if parsed is None:
        return text, []

    all_findings: List[Dict[str, Any]] = []

    def _walk(node: Any, key_hint: Optional[str], path: str) -> Any:
        if isinstance(node, dict):
            return {k: _walk(v, str(k), f"{path}.{k}" if path else str(k)) for k, v in node.items()}
        if isinstance(node, list):
            return [_walk(item, key_hint, f"{path}[{idx}]") for idx, item in enumerate(node)]
        if isinstance(node, str):
            ents = _detect_value_entities(node, detect_fn, key_hint=key_hint)
            for ent in ents:
                all_findings.append({**ent, "json_path": path})
            return _redact_value(node, ents, mode=mode)
        return node

    redacted_tree = _walk(parsed, None, "")
    return json.dumps(redacted_tree, indent=2, ensure_ascii=False), all_findings


def verify_json_redacted(
    redacted_text: str,
    detect_fn: Callable[[str], List[Dict[str, Any]]],
) -> List[Dict[str, Any]]:
    """Recursively verify all string values in redacted JSON for remaining PII."""
    parsed = try_parse_json(redacted_text)
    if parsed is None:
        return [{"label": "INVALID_JSON", "start": 0, "end": len(redacted_text or "")}]

    remaining: List[Dict[str, Any]] = []

    def _walk(node: Any, key_hint: Optional[str]) -> None:
        if isinstance(node, dict):
            for k, v in node.items():
                _walk(v, str(k))
        elif isinstance(node, list):
            for item in node:
                _walk(item, key_hint)
        elif isinstance(node, str):
            leftovers = _detect_value_entities(node, detect_fn, key_hint=key_hint)
            for ent in leftovers:
                remaining.append({"label": ent["label"], "start": ent["start"], "end": ent["end"]})

    _walk(parsed, None)
    return remaining
