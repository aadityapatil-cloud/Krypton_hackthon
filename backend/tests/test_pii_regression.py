"""Synthetic regression test suite for PII detection and redaction consistency."""

from __future__ import annotations

import base64
import io
import zipfile

import pytest
from fastapi.testclient import TestClient

from api import app
from src.label_utils import make_entity, normalize_entities
from src.redaction import redact_text


def _assert_valid_redaction(text: str, data: dict, expected_secrets: tuple[str, ...]) -> None:
    redacted = data["redacted_text"]
    for ent in data["entities"]:
        assert 0 <= ent["start"] < ent["end"] <= len(text)
        assert text[ent["start"] : ent["end"]] == ent["text"]
    for secret in expected_secrets:
        assert secret not in redacted


@pytest.mark.parametrize(
    ("text", "expected_labels", "secrets"),
    [
        (
            "Rahul Sharma submitted the compliance report yesterday.",
            {"NAME_STUDENT"},
            ("Rahul Sharma",),
        ),
        (
            "Please contact Rahul Sharma regarding the audit.",
            {"NAME_STUDENT"},
            ("Rahul Sharma",),
        ),
        (
            "Reach out to alice.smith@company.co.uk or bob_99@sub.domain.org.",
            {"EMAIL"},
            ("alice.smith@company.co.uk", "bob_99@sub.domain.org"),
        ),
        (
            "Email:rahul@gmail.com, Phone:+91-9876543210",
            {"EMAIL", "PHONE_NUM"},
            ("rahul@gmail.com", "+91-9876543210"),
        ),
        (
            "Call +91 98765 43210 or +1 (415) 555-0199 or 98765-43210.",
            {"PHONE_NUM"},
            ("+91 98765 43210", "+1 (415) 555-0199", "98765-43210"),
        ),
        (
            "I live at 42 MG Road, Bangalore and 742 Evergreen Terrace.",
            {"STREET_ADDRESS"},
            ("42 MG Road", "742 Evergreen Terrace"),
        ),
        (
            "Send the invoice to alice.smith@company.co.uk today.",
            {"EMAIL"},
            ("alice.smith@company.co.uk",),
        ),
        (
            "Message @alice_dev_2026 for access.",
            {"USERNAME"},
            ("@alice_dev_2026",),
        ),
        (
            "Ship to 742 Evergreen Terrace before Friday.",
            {"STREET_ADDRESS"},
            ("742 Evergreen Terrace",),
        ),
        (
            "Priya Verma joined today. Email priya@acme.in",
            {"NAME_STUDENT", "EMAIL"},
            ("Priya Verma", "priya@acme.in"),
        ),
        (
            "my name is aaditya patil",
            {"NAME_STUDENT"},
            ("aaditya patil",),
        ),
        (
            "My name is Aaditya Patil",
            {"NAME_STUDENT"},
            ("Aaditya Patil",),
        ),
        (
            "MY NAME IS AADITYA PATIL",
            {"NAME_STUDENT"},
            ("AADITYA PATIL",),
        ),
        (
            "My name is AaDiTyA pAtIl",
            {"NAME_STUDENT"},
            ("AaDiTyA pAtIl",),
        ),
        (
            "Name: Rahul Sharma",
            {"NAME_STUDENT"},
            ("Rahul Sharma",),
        ),
        (
            "Contact person: Priya Verma",
            {"NAME_STUDENT"},
            ("Priya Verma",),
        ),
        (
            "This document belongs to Amit Shah.",
            {"NAME_STUDENT"},
            ("Amit Shah",),
        ),
        (
            "John Smith submitted the report.",
            {"NAME_STUDENT"},
            ("John Smith",),
        ),
        (
            "Follow @alice_dev_2026 on the portal.",
            {"USERNAME"},
            ("@alice_dev_2026",),
        ),
        (
            "Portfolio: https://rahulsharma.dev/profile and http://example.org/user/42.",
            {"URL_PERSONAL"},
            ("https://rahulsharma.dev/profile", "http://example.org/user/42"),
        ),
        (
            "Name: Priya Verma, Email: priya.verma@acme.in, Phone: +91 98201 12233, "
            "Address: 12 Park Street, Handle: @priya_v99, Site: https://priya.dev.",
            {"NAME_STUDENT", "EMAIL", "PHONE_NUM", "STREET_ADDRESS", "USERNAME", "URL_PERSONAL"},
            (
                "Priya Verma",
                "priya.verma@acme.in",
                "+91 98201 12233",
                "12 Park Street",
                "@priya_v99",
                "https://priya.dev",
            ),
        ),
    ],
)
def test_synthetic_pii_categories_and_redaction(text, expected_labels, secrets):
    client = TestClient(app)
    res = client.post("/api/redact", json={"text": text, "model": "hybrid", "mode": "placeholder"})
    assert res.status_code == 200
    body = res.json()
    found_labels = {e["label"] for e in body["entities"]}
    assert expected_labels.issubset(found_labels)
    _assert_valid_redaction(text, body, secrets)


def test_already_redacted_placeholders_are_preserved():
    client = TestClient(app)
    text = "Hello [PERSON_1], your email [EMAIL_1] and phone [PHONE_1] and [NAME_STUDENT] are masked as ********."
    res = client.post("/api/redact", json={"text": text, "model": "hybrid", "mode": "placeholder"})
    assert res.status_code == 200
    body = res.json()
    assert body["count"] == 0
    assert body["redacted_text"] == text

    # Also verify normalize_entities directly drops placeholder-like spans
    fake_ents = [
        make_entity("NAME_STUDENT", "[PERSON_1]", 6, 16, "CRF", 0.9),
        make_entity("EMAIL", "[EMAIL_1]", 29, 38, "CRF", 0.9),
    ]
    assert normalize_entities(fake_ents, text) == []
    assert redact_text(text, fake_ents, mode="placeholder") == text


def test_docx_and_pdf_extract_and_redact_roundtrip():
    client = TestClient(app)
    doc_text = "Employee: Rahul Sharma. Email: rahul.sharma@acme.org. Phone: +91 98765 43210. Address: 42 MG Road."

    # Build a real DOCX archive
    docx_buf = io.BytesIO()
    with zipfile.ZipFile(docx_buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "word/document.xml",
            f'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            f"<w:body><w:p><w:r><w:t>{doc_text}</w:t></w:r></w:p></w:body></w:document>",
        )

    ext_docx = client.post(
        "/api/extract",
        json={
            "name": "employee.docx",
            "content_base64": base64.b64encode(docx_buf.getvalue()).decode("ascii"),
        },
    )
    assert ext_docx.status_code == 200
    assert ext_docx.json()["text"] == doc_text

    # Generate a real PDF via /api/export (with non-PII text) or fpdf, then extract via /api/extract
    from fpdf import FPDF

    pdf = FPDF()
    pdf.add_page()
    pdf.set_font("Helvetica", size=11)
    pdf.multi_cell(0, 6, doc_text)
    pdf_bytes = bytes(pdf.output())

    ext_pdf = client.post(
        "/api/extract",
        json={
            "name": "employee.pdf",
            "content_base64": base64.b64encode(pdf_bytes).decode("ascii"),
        },
    )
    assert ext_pdf.status_code == 200
    extracted_pdf_text = ext_pdf.json()["text"].replace("\n", " ")
    assert "Rahul Sharma" in extracted_pdf_text
    assert "rahul.sharma@acme.org" in extracted_pdf_text

    red_res = client.post(
        "/api/redact",
        json={"text": extracted_pdf_text, "model": "hybrid", "mode": "placeholder"},
    )
    assert red_res.status_code == 200
    redacted = red_res.json()["redacted_text"]
    for secret in ("Rahul Sharma", "rahul.sharma@acme.org", "98765 43210", "42 MG Road"):
        assert secret not in redacted


@pytest.mark.parametrize(
    "non_pii_text",
    [
        "Privacy Policy Update for Financial Services.",
        "United States Department of Health reported gains.",
        "The System reported an error.",
        "Meeting on 2026-12-12 for order ID 123456.",
    ],
)
def test_non_name_phrases_are_not_redacted(non_pii_text):
    client = TestClient(app)
    res = client.post("/api/redact", json={"text": non_pii_text, "model": "hybrid", "mode": "placeholder"})
    assert res.status_code == 200
    body = res.json()
    assert body["entities"] == []
    assert body["redacted_text"] == non_pii_text

