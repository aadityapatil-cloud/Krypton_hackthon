"""Unit and API tests for Phase 1 & Phase 2 PII detection, redaction, and evaluation."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from api import app
from src.evaluation import evaluate_predictions
from src.hybrid_detector import HybridPIIDetector
from src.label_utils import (
    BIO_LABELS,
    ENTITY_TYPES,
    bio_to_spans,
    make_entity,
    normalize_entities,
    spans_to_bio,
)
from src.redaction import redact_text
from src.regex_detector import RegexPIIDetector


def test_bio_to_spans_and_roundtrip_with_double_spaces():
    text = "Hi  Alice Smith, email alice@example.com  and @alice_1."
    tokens = ["Hi", "Alice", "Smith,", "email", "alice@example.com", "and", "@alice_1."]
    labels = ["O", "B-NAME_STUDENT", "I-NAME_STUDENT", "O", "B-EMAIL", "O", "B-USERNAME"]

    spans = bio_to_spans(text, tokens, labels, model="GROUND_TRUTH")
    assert len(spans) == 3
    assert spans[0]["label"] == "NAME_STUDENT"
    assert spans[0]["text"] == text[spans[0]["start"] : spans[0]["end"]]
    assert spans[1]["label"] == "EMAIL"
    assert spans[1]["text"] == "alice@example.com"
    assert spans[2]["label"] == "USERNAME"

    roundtrip = spans_to_bio(text, tokens, spans)
    assert roundtrip == labels


def test_label_constants_cover_all_six_entities():
    assert set(ENTITY_TYPES) == {
        "NAME_STUDENT",
        "EMAIL",
        "PHONE_NUM",
        "STREET_ADDRESS",
        "URL_PERSONAL",
        "USERNAME",
    }
    assert "O" in BIO_LABELS
    for ent in ENTITY_TYPES:
        assert f"B-{ent}" in BIO_LABELS
        assert f"I-{ent}" in BIO_LABELS


def test_punctuation_boundary_trimming_preserves_offsets():
    text = "My name is Rahul Sharma, call me on 9876543210."
    raw = [
        make_entity("NAME_STUDENT", "Rahul Sharma,", 11, 24, "CRF", score=0.9982),
        make_entity("PHONE_NUM", "9876543210.", 36, 47, "CRF", score=0.991),
    ]
    cleaned = normalize_entities(raw, text)
    assert cleaned[0]["text"] == "Rahul Sharma"
    assert cleaned[0]["start"] == 11
    assert cleaned[0]["end"] == 23
    assert text[cleaned[0]["start"] : cleaned[0]["end"]] == "Rahul Sharma"

    assert cleaned[1]["text"] == "9876543210"
    assert cleaned[1]["start"] == 36
    assert cleaned[1]["end"] == 46

    redacted = redact_text(text, cleaned, mode="placeholder")
    assert redacted == "My name is [NAME_STUDENT], call me on [PHONE_NUM]."


def test_regex_detector_all_supported_types_and_validation():
    text = (
        "Contact Priya Sharma at priya.sharma@example.org or +91 98765 43210. "
        "Portfolio: https://priya.dev/work, handle @priya_s, "
        "office at 42 MG Road. Event date: 2026-12-12, order ID 123456."
    )
    detector = RegexPIIDetector()
    ents = detector.predict(text)
    labels = {e["label"]: e["text"] for e in ents}

    assert labels["EMAIL"] == "priya.sharma@example.org"
    assert labels["PHONE_NUM"] == "+91 98765 43210"
    assert labels["URL_PERSONAL"] == "https://priya.dev/work"
    assert labels["USERNAME"] == "@priya_s"
    assert labels["STREET_ADDRESS"] == "42 MG Road"
    phone_texts = [e["text"] for e in ents if e["label"] == "PHONE_NUM"]
    assert "2026-12-12" not in phone_texts
    assert "123456" not in phone_texts


def test_overlap_resolution_dedup_and_invalid_offsets():
    text = "Email bob@example.com now."
    ents = [
        make_entity("EMAIL", "bob@example.com", 6, 21, "Regex", score=None),
        make_entity("EMAIL", "bob@example.com", 6, 21, "CRF", score=0.95),
        make_entity("USERNAME", "@example.com", 9, 21, "GLiNER", score=0.8),
        make_entity("EMAIL", "bad", -5, 10, "CRF", score=0.9),
        make_entity("EMAIL", "oob", 10, 999, "CRF", score=0.9),
    ]
    resolved = normalize_entities(ents, text, resolve_overlaps=True)
    assert len(resolved) == 1
    assert resolved[0]["label"] == "EMAIL"
    assert resolved[0]["start"] == 6
    assert resolved[0]["end"] == 21


def test_all_three_redaction_modes_and_six_labels_in_one_sentence():
    text = (
        "Name: Ravi Kumar, Email: ravi@test.in, Phone: (95) 94215-7906, "
        "Address: 12 Park Street, User: @ravi99, Site: https://ravi.in"
    )
    ents = [
        make_entity("NAME_STUDENT", "Ravi Kumar", 6, 16, "CRF", 0.9),
        make_entity("EMAIL", "ravi@test.in", 25, 37, "Regex", None),
        make_entity("PHONE_NUM", "(95) 94215-7906", 46, 61, "Regex", None),
        make_entity("STREET_ADDRESS", "12 Park Street", 72, 86, "Regex", None),
        make_entity("USERNAME", "@ravi99", 94, 101, "Regex", None),
        make_entity("URL_PERSONAL", "https://ravi.in", 109, 124, "Regex", None),
    ]

    # 1. Placeholder mode
    redacted = redact_text(text, ents, mode="placeholder")
    for lbl in ENTITY_TYPES:
        assert f"[{lbl}]" in redacted
    for secret in ("Ravi Kumar", "ravi@test.in", "94215-7906", "12 Park Street", "@ravi99", "https://ravi.in"):
        assert secret not in redacted

    # 2. Mask mode (asterisks only, no leaked characters)
    masked = redact_text(text, ents, mode="mask")
    assert "**********" in masked  # "Ravi Kumar" -> 10 asterisks
    assert "ravi@test.in" not in masked
    assert "Ravi Kumar" not in masked

    # 3. Remove mode
    removed = redact_text(text, ents, mode="remove")
    for secret in ("Ravi Kumar", "ravi@test.in", "94215-7906", "12 Park Street", "@ravi99", "https://ravi.in"):
        assert secret not in removed
    assert "  " not in removed


def test_hybrid_detector_combines_duplicates_and_preserves_none_scores():
    text = "My name is Rahul Sharma, email rahul@example.com."
    preds = {
        "Regex": [
            make_entity("EMAIL", "rahul@example.com", 31, 48, "Regex", None),
        ],
        "CRF": [
            make_entity("NAME_STUDENT", "Rahul Sharma,", 11, 24, "CRF", 0.9982),
            make_entity("EMAIL", "rahul@example.com", 31, 48, "CRF", 0.99),
        ],
    }
    merged = HybridPIIDetector(min_score=0.35).combine(text, preds)
    assert len(merged) == 2
    assert merged[0]["label"] == "NAME_STUDENT"
    assert merged[0]["text"] == "Rahul Sharma"
    assert merged[0]["start"] == 11
    assert merged[0]["end"] == 23
    assert merged[1]["label"] == "EMAIL"
    assert merged[1]["score"] is None  # Regex won priority; score is NOT fabricated


def test_evaluation_exact_span_matching_and_failed_status():
    docs = [
        {
            "document": "d1",
            "text": "Email a@b.com",
            "ground_truth_spans": [make_entity("EMAIL", "a@b.com", 6, 13, "GROUND_TRUTH")],
        }
    ]
    preds = [[make_entity("EMAIL", "a@b.com", 6, 13, "Regex")]]
    res = evaluate_predictions("Regex", docs, preds, total_inference_sec=0.01)
    assert res["status"] == "OK"
    assert res["tp"] == 1
    assert res["fp"] == 0
    assert res["fn"] == 0
    assert res["micro_f1"] == 1.0

    failed = evaluate_predictions("GLiNER", docs, [], 0.0, status="FAILED", error_message="Missing pkg")
    assert failed["status"] == "FAILED"
    assert failed["micro_f1"] is None


def test_empty_and_malformed_inputs():
    rx = RegexPIIDetector()
    assert rx.predict("") == []
    assert rx.predict("   ") == []
    assert rx.predict(None) == []  # type: ignore[arg-type]
    assert redact_text("", []) == ""
    assert redact_text(None, []) == ""  # type: ignore[arg-type]
    with pytest.raises(ValueError):
        redact_text("abc", [], mode="invalid_mode")


def test_fastapi_endpoints_phase2_contract():
    client = TestClient(app)

    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"

    payload = {
        "text": "My name is Rahul Sharma, call me on +91 98765 43210 or email rahul@example.com.",
        "model": "hybrid",
        "mode": "placeholder",
    }
    res = client.post("/api/redact", json=payload)
    assert res.status_code == 200
    body = res.json()
    assert "detectors_used" in body
    assert "detectors_unavailable" in body
    assert len(body["detectors_used"]) >= 1
    if len(body["detectors_used"]) >= 2:
        assert body["model"] == "Hybrid"
    else:
        assert body["model"] == body["detectors_used"][0]
    assert body["mode"] == "placeholder"
    assert "[NAME_STUDENT]," in body["redacted_text"]
    assert "[PHONE_NUM]" in body["redacted_text"]
    assert "[EMAIL]" in body["redacted_text"]
    for ent in body["entities"]:
        assert not ent["text"].endswith(",")

    # Multi-detector compare endpoint returns Hybrid when >= 2 detectors run
    cmp_res = client.post("/api/compare", json={"text": payload["text"], "models": ["regex", "crf"]})
    assert cmp_res.status_code == 200
    assert "Hybrid" in cmp_res.json()["results"]

    # Mask and remove modes via API
    res_mask = client.post("/api/redact", json={**payload, "mode": "mask"})
    assert res_mask.status_code == 200
    assert "Rahul Sharma" not in res_mask.json()["redacted_text"]
    assert "************" in res_mask.json()["redacted_text"]

    res_remove = client.post("/api/redact", json={**payload, "mode": "remove"})
    assert res_remove.status_code == 200
    assert "Rahul Sharma" not in res_remove.json()["redacted_text"]

    # Empty text via API
    empty_res = client.post("/api/redact", json={"text": "", "model": "hybrid", "mode": "placeholder"})
    assert empty_res.status_code == 200
    assert empty_res.json()["count"] == 0
    assert empty_res.json()["redacted_text"] == ""


def test_dashboard_and_benchmark_endpoint():
    client = TestClient(app)

    dash = client.get("/")
    assert dash.status_code == 200
    assert "PII Redaction Agent – Model Performance Dashboard" in dash.text

    bench = client.get("/api/benchmark")
    assert bench.status_code == 200
    data = bench.json()
    assert set(data["sources"]) == {
        "outputs/model_comparison.csv",
        "outputs/per_entity_metrics.csv",
        "outputs/inference_benchmark.csv",
        "outputs/model_comparison.json",
    }

    by_model = {row["model"]: row for row in data["model_comparison"]}
    assert by_model["CRF"]["documents"] == 666
    assert by_model["CRF"]["micro_f1"] == 0.969
    assert by_model["CRF"]["macro_f1"] == 0.9709
    assert by_model["CRF"]["precision"] == 0.975
    assert by_model["CRF"]["recall"] == 0.9632
    assert by_model["DistilBERT"]["status"] == "NOT_READY"
