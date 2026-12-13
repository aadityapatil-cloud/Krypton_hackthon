"""Tests for the PrivacyShield AI Redacted File Export API and generators."""

from __future__ import annotations

import csv
import io
import json
import xml.etree.ElementTree as ET
import zipfile

import pytest
from fastapi.testclient import TestClient

import api
from api import app

SAMPLE_TEXT = "My name is Rahul Sharma and email is rahul@gmail.com"
RAW_SECRETS = ("Rahul Sharma", "rahul@gmail.com")

EXPECTED_MIME = {
    "txt": "text/plain",
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "json": "application/json",
    "csv": "text/csv",
    "xml": "application/xml",
}


@pytest.fixture()
def isolated_history(tmp_path, monkeypatch):
    hist_file = tmp_path / "export_history.json"
    monkeypatch.setattr(api, "EXPORT_HISTORY_PATH", hist_file)
    return hist_file


@pytest.mark.parametrize("fmt", ["txt", "pdf", "docx", "json", "csv", "xml"])
def test_export_all_six_formats(fmt, isolated_history):
    client = TestClient(app)
    res = client.post(
        "/api/export",
        json={
            "name": "employee_data.txt",
            "text": SAMPLE_TEXT,
            "format": fmt,
            "mode": "placeholder",
        },
    )
    assert res.status_code == 200
    assert EXPECTED_MIME[fmt] in res.headers["content-type"]
    disposition = res.headers["content-disposition"]
    assert "attachment;" in disposition
    assert f"employee_data_redacted.{fmt}" in disposition

    if fmt == "txt":
        body = res.content.decode("utf-8")
        assert "[NAME_STUDENT]" in body
        assert "[EMAIL]" in body
        for s in RAW_SECRETS:
            assert s not in body

    elif fmt == "pdf":
        assert res.content.startswith(b"%PDF-")
        for s in RAW_SECRETS:
            assert s.encode("utf-8") not in res.content

    elif fmt == "docx":
        with zipfile.ZipFile(io.BytesIO(res.content), "r") as zf:
            assert "word/document.xml" in zf.namelist()
            doc_xml = zf.read("word/document.xml").decode("utf-8")
            assert "Redacted by PrivacyShield AI" in doc_xml
            assert "[NAME_STUDENT]" in doc_xml
            assert "[EMAIL]" in doc_xml
            for s in RAW_SECRETS:
                assert s not in doc_xml

    elif fmt == "json":
        payload = json.loads(res.content.decode("utf-8"))
        assert payload["filename"] == f"employee_data_redacted.{fmt}"
        assert "[NAME_STUDENT]" in payload["redacted_content"]
        assert "[EMAIL]" in payload["redacted_content"]
        assert payload["findings_count"] >= 2
        assert "remaining_flagged_entities" in payload
        assert "export_timestamp" in payload
        assert "score" not in payload
        assert "risk_level" not in payload
        for s in RAW_SECRETS:
            assert s not in res.content.decode("utf-8")

    elif fmt == "csv":
        text_csv = res.content.decode("utf-8")
        rows = list(csv.reader(io.StringIO(text_csv)))
        assert rows[0] == ["line_number", "redacted_text"]
        assert "[NAME_STUDENT]" in rows[1][1]
        assert "[EMAIL]" in rows[1][1]
        for s in RAW_SECRETS:
            assert s not in text_csv

    elif fmt == "xml":
        xml_str = res.content.decode("utf-8")
        root = ET.fromstring(xml_str)
        assert root.tag == "privacyshield_export"
        content_el = root.find("redacted_content")
        assert content_el is not None and content_el.text is not None
        assert "[NAME_STUDENT]" in content_el.text
        assert "[EMAIL]" in content_el.text
        for s in RAW_SECRETS:
            assert s not in xml_str


def test_export_rejects_invalid_format_and_empty_content(isolated_history):
    client = TestClient(app)

    bad_fmt = client.post(
        "/api/export",
        json={"name": "test.txt", "text": SAMPLE_TEXT, "format": "exe", "mode": "placeholder"},
    )
    assert bad_fmt.status_code == 400

    empty_text = client.post(
        "/api/export",
        json={"name": "test.txt", "text": "   ", "format": "txt", "mode": "placeholder"},
    )
    assert empty_text.status_code == 400


def test_export_filename_sanitization_blocks_path_traversal(isolated_history):
    client = TestClient(app)
    res = client.post(
        "/api/export",
        json={
            "name": "../../etc/passwd;rm -rf.txt",
            "text": SAMPLE_TEXT,
            "format": "txt",
            "mode": "placeholder",
        },
    )
    assert res.status_code == 200
    disp = res.headers["content-disposition"]
    assert ".." not in disp
    assert "/" not in disp
    assert "\\" not in disp
    assert "_redacted.txt" in disp


def test_export_history_records_without_raw_pii(isolated_history):
    client = TestClient(app)
    res = client.post(
        "/api/export",
        json={
            "name": "audit_doc.txt",
            "text": SAMPLE_TEXT,
            "format": "json",
            "mode": "placeholder",
            "score": 80.0,
            "risk_level": "CRITICAL",
        },
    )
    assert res.status_code == 200
    exported_json = res.json()
    assert exported_json["score"] == 80.0
    assert exported_json["risk_level"] == "CRITICAL"

    hist_res = client.get("/api/export/history")
    assert hist_res.status_code == 200
    hist_data = hist_res.json()
    assert hist_data["count"] == 1
    entry = hist_data["exports"][0]
    assert entry["filename"] == "audit_doc_redacted.json"
    assert entry["format"] == "json"
    assert entry["status"] == "SUCCESS"
    assert entry["findings_count"] >= 2
    assert "export_id" in entry
    assert "timestamp" in entry

    raw_hist_text = isolated_history.read_text(encoding="utf-8")
    for s in RAW_SECRETS:
        assert s not in raw_hist_text
