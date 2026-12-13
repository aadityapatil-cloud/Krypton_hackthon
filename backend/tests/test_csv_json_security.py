"""Regression tests for structure-aware CSV & JSON PII detection, redaction, and verification."""

from __future__ import annotations

import csv
import io
import json
import re

import pytest
from fastapi.testclient import TestClient

import api
from api import app

SUFFIX_RE = re.compile(r"\[[A-Z0-9_]+_\d+\]")

SYNTHETIC_SECRETS = (
    "Priya Nair",
    "Aarav Mehta",
    "priya@example.com",
    "+91 9876543210",
    "9876543210",
    "https://priyanair.dev",
    "2345 6789 0123",
    "42 MG Road, Pune",
    "@priya_n",
)


@pytest.fixture()
def isolated_history(tmp_path, monkeypatch):
    hist_file = tmp_path / "export_history.json"
    monkeypatch.setattr(api, "EXPORT_HISTORY_PATH", hist_file)
    return hist_file


def test_csv_preserves_headers_structure_quotes_and_redacts_all_pii(isolated_history):
    csv_text = (
        'name,email,phone,address,username,url,aadhaar,notes\n'
        'Priya Nair,priya@example.com,+91 9876543210,"42 MG Road, Pune",@priya_n,https://priyanair.dev,2345 6789 0123,"Line 1\nContact priya@example.com"\n'
        '"Aarav ""Ace"" Mehta",priya@example.com,+91 9876543210,"742 Evergreen Terrace, Sector 5",@priya_n,https://priyanair.dev,2345 6789 0123,No PII here\n'
    )

    client = TestClient(app)
    res = client.post(
        "/api/redact",
        json={"text": csv_text, "model": "hybrid", "mode": "placeholder", "filename": "employees.csv"},
    )
    assert res.status_code == 200
    body = res.json()
    redacted = body["redacted_text"]

    rows = list(csv.reader(io.StringIO(redacted)))
    assert len(rows) == 3
    assert rows[0] == ["name", "email", "phone", "address", "username", "url", "aadhaar", "notes"]
    assert all(len(r) == 8 for r in rows)

    for secret in SYNTHETIC_SECRETS:
        assert secret not in redacted
    assert "*" not in redacted
    assert not SUFFIX_RE.search(redacted)
    assert "[ID_NUMBER]" in rows[1][6]
    assert "[URL_PERSONAL]" in rows[1][5]
    assert "[NAME_STUDENT]" in rows[1][0]

    # Export CSV and verify remaining=0
    exp_res = client.post(
        "/api/export",
        json={"name": "employees.csv", "text": csv_text, "format": "csv", "mode": "placeholder"},
    )
    assert exp_res.status_code == 200
    assert exp_res.headers["x-privacyshield-remaining"] == "0"
    assert exp_res.headers["x-privacyshield-verification"] == "VERIFIED_CLEAN"
    for secret in SYNTHETIC_SECRETS:
        assert secret.encode("utf-8") not in exp_res.content


def test_json_nested_objects_arrays_arbitrary_keys_redacted_cleanly(isolated_history):
    payload = {
        "name": "Priya Nair",
        "arbitrary_field": "Aarav Mehta",
        "email": "priya@example.com",
        "phone": "+91 9876543210",
        "url": "https://priyanair.dev",
        "aadhaar": "2345 6789 0123",
        "profile": {
            "owner": "Priya Nair",
            "address": "42 MG Road, Pune",
            "links": ["https://priyanair.dev", "@priya_n"],
        },
        "contacts": [
            {"label": "primary", "value": "priya@example.com"},
            {"label": "note", "value": "Call +91 9876543210 for Priya Nair"},
        ],
        "count": 42,
        "active": True,
    }
    raw_json = json.dumps(payload)

    client = TestClient(app)
    res = client.post(
        "/api/redact",
        json={"text": raw_json, "model": "hybrid", "mode": "placeholder", "filename": "records.json"},
    )
    assert res.status_code == 200
    redacted_str = res.json()["redacted_text"]

    parsed = json.loads(redacted_str)
    # Keys and structure preserved
    assert set(parsed.keys()) == set(payload.keys())
    assert set(parsed["profile"].keys()) == set(payload["profile"].keys())
    assert len(parsed["contacts"]) == 2
    assert parsed["count"] == 42
    assert parsed["active"] is True

    # Zero PII leaks
    for secret in SYNTHETIC_SECRETS:
        assert secret not in redacted_str
    assert "*" not in redacted_str
    assert not SUFFIX_RE.search(redacted_str)
    assert parsed["name"] == "[NAME_STUDENT]"
    assert parsed["arbitrary_field"] == "[NAME_STUDENT]"
    assert parsed["url"] == "[URL_PERSONAL]"
    assert parsed["aadhaar"] == "[ID_NUMBER]"

    # Export JSON and verify remaining=0
    exp_res = client.post(
        "/api/export",
        json={"name": "records.json", "text": raw_json, "format": "json", "mode": "placeholder"},
    )
    assert exp_res.status_code == 200
    assert exp_res.headers["x-privacyshield-remaining"] == "0"
    assert exp_res.headers["x-privacyshield-verification"] == "VERIFIED_CLEAN"


def test_post_redaction_verification_catches_leaked_pii_in_csv_and_json(isolated_history):
    client = TestClient(app)

    leaked_csv = (
        "name,email,url\n"
        "[NAME_STUDENT],priya@example.com,https://priyanair.dev\n"
    )
    res_csv = client.post(
        "/api/export",
        json={
            "name": "leaked.csv",
            "text": leaked_csv,
            "format": "txt",
            "already_redacted": True,
            "findings_count": 1,
        },
    )
    assert res_csv.status_code == 200
    assert int(res_csv.headers["x-privacyshield-remaining"]) >= 2
    assert res_csv.headers["x-privacyshield-verification"] == "PII_REMAINING"

    leaked_json = json.dumps({"name": "Priya Nair", "email": "[EMAIL]", "url": "https://priyanair.dev"})
    res_json = client.post(
        "/api/export",
        json={
            "name": "leaked.json",
            "text": leaked_json,
            "format": "txt",
            "already_redacted": True,
            "findings_count": 1,
        },
    )
    assert res_json.status_code == 200
    assert int(res_json.headers["x-privacyshield-remaining"]) >= 2
    assert res_json.headers["x-privacyshield-verification"] == "PII_REMAINING"
