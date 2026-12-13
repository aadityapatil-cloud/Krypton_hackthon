"""Modular rule-based PII detector with validation and overlap handling."""

from __future__ import annotations

import re
from typing import Dict, List, Pattern

from src.label_utils import make_entity, normalize_entities

MODEL_NAME = "Regex"

# Modular compiled patterns for structured PII types
PATTERNS: Dict[str, Pattern[str]] = {
    "EMAIL": re.compile(
        r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"
    ),
    "URL_PERSONAL": re.compile(
        r"\b(?:https?://|www\.)[^\s<>\"',]+",
        re.IGNORECASE,
    ),
    "PHONE_NUM": re.compile(
        r"(?<![\w+])"
        r"(?:"
        r"(?:\+\d{1,3}[\s.-]?)?"
        r"(?:\(\d{2,5}\)[\s.-]?\d{3,5}[\s.-]?\d{3,5}"
        r"|\d{2,5}[\s.-]\d{3,5}[\s.-]\d{3,5}"
        r"|\d{5}[\s.-]\d{5})"
        r"|"
        r"(?:\+91[\s.-]?|0)?[6-9]\d{9}"
        r")"
        r"(?!\w)"
    ),
    "USERNAME": re.compile(
        r"(?<![\w.@])@[A-Za-z0-9_.-]{3,30}\b"
    ),
    "STREET_ADDRESS": re.compile(
        r"\b\d{1,5}\s+(?:[A-Za-z0-9.'#-]+\s+){1,5}"
        r"(?:Street|St|Road|Rd|Lane|Ln|Avenue|Ave|Drive|Dr|Boulevard|Blvd|"
        r"Court|Ct|Place|Pl|Way|Terrace|Ter|Parkway|Pkwy|Circle|Cir|"
        r"Marg|Nagar|Colony|Sector|Cross|Main)\.?"
        r"(?:\s+(?:Apt|Apartment|Suite|Ste|Unit|#)\s*[A-Za-z0-9-]+)?\b",
        re.IGNORECASE,
    ),
}

_DATE_PATTERN = re.compile(
    r"^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})$"
)
_YEAR_RANGE_PATTERN = re.compile(r"^(?:19|20)\d{2}[-–](?:19|20)?\d{2,4}$")


def _clean_url_span(text: str, start: int, end: int) -> tuple[int, int]:
    """Trim trailing sentence punctuation from URL matches."""
    raw = text[start:end]
    while raw and raw[-1] in ".,;:!?'\"":
        raw = raw[:-1]
        end -= 1
    while raw.endswith(")") and raw.count(")") > raw.count("("):
        raw = raw[:-1]
        end -= 1
    return start, end


_AADHAAR_LIKE_RE = re.compile(r"^[2-9]\d{3}[\s-]\d{4}[\s-]\d{4}$")
_DECIMAL_AMOUNT_RE = re.compile(r"^\d+\.\d{1,4}$")
_AMOUNT_CONTEXT_PREFIX_RE = re.compile(
    r"(?:\b(?:amount|total|price|cost|salary|balance|fee|inr|usd|eur|gbp|rs\.?)|[$€£₹¥])\s*[:=-]?\s*$",
    re.IGNORECASE,
)

_BANK_KEY_EXCLUDE_TOKENS = frozenset({
    "balance", "amount", "status", "type", "name", "holder", "owner",
    "branch", "currency", "count", "limit", "age", "date", "time",
    "created", "updated", "ifsc", "swift",
})
_BANK_DIGITS_VALUE_RE = re.compile(r"^\d(?:[ -]?\d){8,17}$")
_BANK_CONTEXT_RE = re.compile(
    r"(?:\b(?:bank\s+)?(?:account|acct)|(?<!\w)a/c)\s*"
    r"(?:no\.?|num(?:ber)?|#)?\s*(?:is\b|[:=-])?\s*"
    r"(\d{9,18}|\d{3,5}(?:-\d{3,5}){1,4}|\d{4}(?: \d{4}){2,3})(?!\d)",
    re.IGNORECASE,
)


def _is_valid_phone(candidate: str) -> bool:
    """Validate phone candidates to reject dates, year ranges, Aadhaar-like IDs, currency amounts, and plain IDs."""
    stripped = candidate.strip()
    if _DATE_PATTERN.match(stripped) or _YEAR_RANGE_PATTERN.match(stripped):
        return False
    if _AADHAAR_LIKE_RE.match(stripped):
        return False
    if any(ch in stripped for ch in "$€£₹¥,") or _DECIMAL_AMOUNT_RE.match(stripped):
        return False
    digits = re.sub(r"\D", "", stripped)
    if not (7 <= len(digits) <= 15):
        return False
    # Reject bare 7-9 digit numbers without any formatting/country prefix
    if len(digits) < 10 and not any(ch in stripped for ch in "+()-"):
        return False
    return True


is_valid_phone = _is_valid_phone


def is_phone_in_context(text: str, start: int, end: int) -> bool:
    """Validate both the candidate phone span and its immediate preceding context."""
    if not (0 <= start < end <= len(text)):
        return False
    snippet = text[start:end]
    if not _is_valid_phone(snippet):
        return False
    stripped = snippet.lstrip()
    if not stripped.startswith(("+", "(")):
        prefix = text[max(0, start - 32) : start]
        if _AMOUNT_CONTEXT_PREFIX_RE.search(prefix):
            return False
    return True


def is_bank_account_key(key_hint: str | None) -> bool:
    """Return True when a JSON key or CSV column header denotes a bank/account number."""
    if not key_hint or not isinstance(key_hint, str):
        return False
    normalized = re.sub(r"(?i)\ba\s*/\s*c\b", "acct", key_hint.strip())
    normalized = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", normalized).lower()
    tokens = re.findall(r"[a-z0-9]+", normalized)
    if not tokens or any(tok in _BANK_KEY_EXCLUDE_TOKENS for tok in tokens):
        return False
    tset = set(tokens)
    if "iban" in tset:
        return True
    if "bank" in tset and (tset & {"account", "acct", "acc", "ac", "no", "num", "number"}):
        return True
    if (tset & {"account", "acct", "acc"}) and (
        (tset & {"no", "num", "number"}) or tokens[-1] in ("account", "acct")
    ):
        return True
    if tokens in (["ac", "no"], ["ac", "num"], ["ac", "number"]):
        return True
    return False


def is_valid_bank_account_digits(candidate: str) -> bool:
    """Return True if candidate is a 9-18 digit bank account value (preserving leading zeros)."""
    if not isinstance(candidate, str):
        return False
    stripped = candidate.strip()
    if not _BANK_DIGITS_VALUE_RE.match(stripped):
        return False
    digits = re.sub(r"\D", "", stripped)
    return 9 <= len(digits) <= 18


def detect_bank_accounts(
    text: str,
    model_name: str = "Hybrid",
    key_hint: str | None = None,
) -> List[Dict]:
    """Detect bank account numbers from explicit prose cues or structured key hints."""
    if not isinstance(text, str) or not text.strip():
        return []

    candidates: List[Dict] = []
    for match in _BANK_CONTEXT_RE.finditer(text):
        acct = match.group(1)
        digits = re.sub(r"\D", "", acct)
        if 9 <= len(digits) <= 18:
            candidates.append(
                make_entity(
                    label="BANK",
                    text=acct,
                    start=match.start(1),
                    end=match.end(1),
                    model=model_name,
                    score=None,
                )
            )

    if is_bank_account_key(key_hint) and is_valid_bank_account_digits(text):
        s = len(text) - len(text.lstrip())
        e = len(text.rstrip())
        if e > s:
            candidates.append(
                make_entity(
                    label="BANK",
                    text=text[s:e],
                    start=s,
                    end=e,
                    model=model_name,
                    score=None,
                )
            )

    return normalize_entities(candidates, text, resolve_overlaps=True)


def _is_valid_email(candidate: str) -> bool:
    return "@" in candidate and "." in candidate.split("@", 1)[1]


class RegexPIIDetector:
    """Rule-based detector returning standardized PII entity spans."""

    model_name = MODEL_NAME

    def __init__(self, patterns: Dict[str, Pattern[str]] | None = None) -> None:
        self.patterns = patterns or PATTERNS

    def predict(self, text: str) -> List[Dict]:
        """Detect PII spans in input text."""
        if not isinstance(text, str) or not text.strip():
            return []

        raw_entities: List[Dict] = []
        for label, pattern in self.patterns.items():
            for match in pattern.finditer(text):
                start, end = match.start(), match.end()
                if label == "URL_PERSONAL":
                    start, end = _clean_url_span(text, start, end)
                    if end <= start:
                        continue
                snippet = text[start:end]

                if label == "PHONE_NUM" and not _is_valid_phone(snippet):
                    continue
                if label == "EMAIL" and not _is_valid_email(snippet):
                    continue

                raw_entities.append(
                    make_entity(
                        label=label,
                        text=snippet,
                        start=start,
                        end=end,
                        model=self.model_name,
                        score=None,
                    )
                )

        return normalize_entities(raw_entities, text, resolve_overlaps=True)


def detect_pii(text: str) -> List[Dict]:
    """Convenience function for single-document regex PII detection."""
    return RegexPIIDetector().predict(text)


_NON_NAME_WORDS = frozenset({
    "a", "an", "the", "this", "that", "these", "those", "my", "our", "your", "his", "her", "its", "their",
    "and", "or", "but", "if", "so", "yet", "for", "nor", "of", "to", "in", "on", "at", "by", "with", "from",
    "into", "onto", "upon", "about", "above", "below", "after", "before", "during", "until", "while", "as",
    "is", "am", "are", "was", "were", "be", "been", "being", "has", "have", "had", "do", "does", "did",
    "will", "would", "can", "could", "should", "may", "might", "must", "who", "whom", "whose", "which",
    "today", "yesterday", "tomorrow", "now", "here", "there", "then", "email", "phone", "address", "username",
    "url", "name", "person", "contact", "document", "report", "file", "record", "data", "user", "customer",
    "employee", "applicant", "student", "company", "team", "group", "system", "department", "ministry",
    "university", "school", "college", "institute", "organization", "organisation", "corporation", "inc",
    "ltd", "llc", "corp", "privacy", "policy", "update", "financial", "services", "united", "states",
    "health", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
    "january", "february", "march", "april", "june", "july", "august", "september", "october", "november", "december",
    "english", "spanish", "french", "german", "hindi", "indian", "american", "british", "online", "digital",
    "portal", "server", "client", "admin", "support", "service", "account", "order", "room", "number", "id",
})

_NAME_CUE_RE = re.compile(
    r"\b(?:my\s+name\s+is|contact\s+person\s*[:=-]|(?:full\s+)?name\s*[:=-]|"
    r"belongs\s+to|submitted\s+by|prepared\s+by|approved\s+by|signed\s+by|"
    r"employee\s*[:=-]|applicant\s*[:=-]|candidate\s*[:=-]|customer\s*[:=-]|author\s*[:=-])"
    r"[ \t]+([A-Za-z][A-Za-z'-]{1,20}(?:[ \t]+[A-Za-z][A-Za-z'-]{1,20}){1,2})",
    re.IGNORECASE,
)

_NAME_VERB_RE = re.compile(
    r"(?<![A-Za-z])((?:[A-Z][a-z]{1,20}|[A-Z]{2,20})(?:[ \t]+(?:[A-Z][a-z]{1,20}|[A-Z]{2,20})){1,2})"
    r"(?=[ \t]+(?:joined|submitted|approved|signed|authored|uploaded|emailed|called|registered|applied|confirmed|contacted)\b)"
)


def detect_context_names(text: str, model_name: str = "Hybrid") -> List[Dict]:
    """Detect person names using strict contextual cues and non-name stopword guards."""
    if not isinstance(text, str) or not text.strip():
        return []

    candidates: List[Dict] = []
    for rx in (_NAME_CUE_RE, _NAME_VERB_RE):
        for match in rx.finditer(text):
            raw = match.group(1)
            base_start = match.start(1)
            tokens = list(re.finditer(r"\S+", raw))
            kept = []
            for tok in tokens:
                word = tok.group(0).strip(".,;:!?\"'").lower()
                if word in _NON_NAME_WORDS:
                    break
                kept.append(tok)
            if len(kept) < 2:
                continue
            s = base_start + kept[0].start()
            e = base_start + kept[-1].end()
            candidates.append(
                make_entity(
                    label="NAME_STUDENT",
                    text=text[s:e],
                    start=s,
                    end=e,
                    model=model_name,
                    score=None,
                )
            )
    return normalize_entities(candidates, text, resolve_overlaps=True)
