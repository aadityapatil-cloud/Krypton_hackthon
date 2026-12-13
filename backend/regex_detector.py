
import re
from typing import List, Dict


# PII Detection Patterns
PATTERNS = {
    "EMAIL": re.compile(
        r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"
    ),

    "PHONE_NUM": re.compile(
        r"(?<!\w)(?:\+?\d{1,3}[-.\s]?)?(?:\(?\d{3,5}\)?[-.\s]?)?\d{6,10}(?!\w)"
    ),

    "URL_PERSONAL": re.compile(
        r"\b(?:https?://|www\.)[^\s<>]+",
        re.IGNORECASE
    ),

    "USERNAME": re.compile(
        r"(?<!\w)@[A-Za-z0-9_.-]{3,30}\b"
    ),

    "STREET_ADDRESS": re.compile(
        r"\b\d{1,5}\s+(?:[A-Za-z0-9.'-]+\s+){0,5}"
        r"(?:Street|St|Road|Rd|Lane|Ln|Avenue|Ave|"
        r"Drive|Dr|Boulevard|Blvd|Marg|Nagar)\b",
        re.IGNORECASE
    )
}


def detect_pii(text: str) -> List[Dict]:
    """Detect PII entities in input text."""

    if not isinstance(text, str):
        return []

    entities = []

    for label, pattern in PATTERNS.items():
        for match in pattern.finditer(text):
            entities.append({
                "label": label,
                "text": match.group(),
                "start": match.start(),
                "end": match.end()
            })

    # Sort detected entities by starting position
    entities.sort(key=lambda x: (x["start"], x["end"]))

    return entities


def redact_pii(text: str) -> str:
    """Replace detected PII with category labels."""

    entities = detect_pii(text)

    # Replace from right to left to preserve character positions
    for entity in sorted(
        entities,
        key=lambda x: x["start"],
        reverse=True
    ):
        text = (
            text[:entity["start"]]
            + f"[{entity['label']}]"
            + text[entity["end"]:]
        )

    return text


if __name__ == "__main__":

    sample_text = (
        "My email is rahul@gmail.com, "
        "phone is +919876543210, "
        "website is https://example.com, "
        "username is @rahul123 and address is 24 MG Road."
    )

    print("\nORIGINAL TEXT:")
    print(sample_text)

    print("\nDETECTED PII:")
    for entity in detect_pii(sample_text):
        print(entity)

    print("\nREDACTED TEXT:")
    print(redact_pii(sample_text))
