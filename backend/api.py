"""FastAPI backend for Automated PII Redaction & Privacy Compliance Agent."""

from __future__ import annotations

import base64
import csv
import importlib.util
import io
import json
import logging
import os
import time
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from datetime import datetime, timezone
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from src.crf_detector import CRFPIIDetector
from src.distilbert_detector import DistilBERTPIIDetector
from src.exporter import (
    build_export_bytes,
    filter_remaining_entities,
    read_export_history,
    record_export_history,
    sanitize_filename,
    validate_export_format,
)
from src.gliner_detector import DEFAULT_GLINER_CACHE_DIR, DEFAULT_GLINER_MODEL_ID, GLiNERPIIDetector
from src.hybrid_detector import HybridPIIDetector
from src.redaction import redact_text
from src.regex_detector import RegexPIIDetector, detect_bank_accounts, detect_context_names, is_phone_in_context
from src.spacy_detector import SpacyPIIDetector
from src.structured_processor import (
    process_csv_text,
    process_json_text,
    try_parse_json,
    verify_csv_redacted,
    verify_json_redacted,
)

# Privacy-safe logger: never log raw input text, entities, or detected PII values.
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("pii_api")

app = FastAPI(
    title="Automated PII Redaction & Privacy Compliance Agent API",
    version="2.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=[
        "Content-Disposition",
        "X-PrivacyShield-Filename",
        "X-PrivacyShield-Findings",
        "X-PrivacyShield-Remaining",
        "X-PrivacyShield-Export-Id",
    ],
)

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
OUTPUTS_DIR = BASE_DIR / "outputs"
EXPORT_HISTORY_PATH = OUTPUTS_DIR / "export_history.json"

if STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

ALL_MODEL_KEYS = ("regex", "crf", "spacy", "gliner", "distilbert")
_DETECTOR_CACHE: Dict[str, object] = {}


def _is_gliner_cached() -> Tuple[bool, Optional[str]]:
    if importlib.util.find_spec("gliner") is None:
        return False, "gliner package is not installed"
    local_dir = DEFAULT_GLINER_CACHE_DIR / "model"
    if local_dir.exists() and any(local_dir.iterdir()):
        return True, None
    try:
        from huggingface_hub import snapshot_download

        snapshot_download(repo_id=DEFAULT_GLINER_MODEL_ID, local_files_only=True)
        return True, None
    except Exception as exc:
        return False, f"GLiNER snapshot not cached locally ({type(exc).__name__})"


def _get_detector(model_key: str):
    key = model_key.lower().strip()
    if key in _DETECTOR_CACHE:
        return _DETECTOR_CACHE[key]

    if key == "regex":
        det = RegexPIIDetector()
    elif key == "crf":
        det = CRFPIIDetector().load()
    elif key == "spacy":
        det = SpacyPIIDetector().load()
    elif key == "gliner":
        cached, reason = _is_gliner_cached()
        if not cached:
            raise RuntimeError(reason or "GLiNER model is not cached locally")
        os.environ.setdefault("HF_HUB_OFFLINE", "1")
        det = GLiNERPIIDetector().load()
    elif key == "distilbert":
        det = DistilBERTPIIDetector().load()
    else:
        raise ValueError(f"Unsupported model: {model_key}")

    _DETECTOR_CACHE[key] = det
    return det


def _model_availability() -> Dict[str, bool]:
    gliner_ok, _ = _is_gliner_cached()
    return {
        "regex": True,
        "crf": CRFPIIDetector().is_trained,
        "spacy": SpacyPIIDetector().is_trained,
        "gliner": gliner_ok,
        "distilbert": DistilBERTPIIDetector().is_ready,
    }


class DetectRequest(BaseModel):
    text: str = Field(..., min_length=0)
    model: str = Field(default="hybrid")
    filename: Optional[str] = Field(default=None, max_length=255)


class RedactRequest(BaseModel):
    text: str = Field(..., min_length=0)
    model: str = Field(default="hybrid")
    mode: str = Field(default="placeholder", pattern="^(placeholder|mask|remove)$")
    filename: Optional[str] = Field(default=None, max_length=255)


class CompareRequest(BaseModel):
    text: str = Field(..., min_length=0)
    models: Optional[List[str]] = None


class ExtractRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    content_base64: str = Field(..., min_length=1)


class ExportRequest(BaseModel):
    name: str = Field(default="document.txt", max_length=255)
    text: str = Field(..., min_length=0)
    format: str = Field(default="txt")
    mode: str = Field(default="placeholder", pattern="^(placeholder|mask|remove)$")
    model: str = Field(default="hybrid")
    already_redacted: bool = Field(default=False)
    findings_count: Optional[int] = Field(default=None, ge=0)
    score: Optional[float] = Field(default=None, ge=0, le=100)
    risk_level: Optional[str] = Field(default=None, max_length=32)


def _parse_csv_value(val: Optional[str]) -> Any:
    if val is None or val == "":
        return None
    try:
        if "." in val:
            return float(val)
        return int(val)
    except ValueError:
        return val


def _read_csv_records(path: Path) -> List[Dict[str, Any]]:
    if not path.exists():
        raise HTTPException(status_code=404, detail=f"Benchmark file not found: {path.name}")
    with path.open("r", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        return [{k: _parse_csv_value(v) for k, v in row.items()} for row in reader]


@app.get("/", include_in_schema=False)
@app.get("/dashboard", include_in_schema=False)
def serve_dashboard():
    index_path = STATIC_DIR / "index.html"
    if not index_path.exists():
        raise HTTPException(status_code=404, detail="Dashboard frontend not found.")
    return FileResponse(index_path)


@app.get("/api/health")
def health() -> Dict[str, object]:
    metrics_exists = (OUTPUTS_DIR / "model_comparison.json").exists()
    return {
        "status": "ok",
        "models_ready": _model_availability(),
        "metrics_available": metrics_exists,
    }


@app.get("/api/metrics")
def get_metrics() -> Dict:
    metrics_path = OUTPUTS_DIR / "model_comparison.json"
    if not metrics_path.exists():
        raise HTTPException(
            status_code=404,
            detail="Comparison metrics not found. Run 'python run_all_models.py --fast' first.",
        )
    return json.loads(metrics_path.read_text(encoding="utf-8"))


@app.get("/api/benchmark")
def get_benchmark() -> Dict[str, Any]:
    """Return raw benchmark data directly from the four source-of-truth output files."""
    model_comparison_csv = _read_csv_records(OUTPUTS_DIR / "model_comparison.csv")
    per_entity_csv = _read_csv_records(OUTPUTS_DIR / "per_entity_metrics.csv")
    inference_csv = _read_csv_records(OUTPUTS_DIR / "inference_benchmark.csv")
    json_path = OUTPUTS_DIR / "model_comparison.json"
    if not json_path.exists():
        raise HTTPException(status_code=404, detail="Benchmark file not found: model_comparison.json")
    model_comparison_json = json.loads(json_path.read_text(encoding="utf-8"))
    return {
        "sources": [
            "outputs/model_comparison.csv",
            "outputs/per_entity_metrics.csv",
            "outputs/inference_benchmark.csv",
            "outputs/model_comparison.json",
        ],
        "model_comparison": model_comparison_csv,
        "per_entity_metrics": per_entity_csv,
        "inference_benchmark": inference_csv,
        "model_comparison_json": model_comparison_json,
    }


def _run_hybrid_on_text(
    text: str, model_keys: Optional[List[str]] = None
) -> Tuple[List[Dict], List[str], Dict[str, str]]:
    hybrid = HybridPIIDetector.from_saved_config()
    if model_keys is not None:
        keys = model_keys
    elif hybrid.enabled_models is not None:
        keys = [m.lower() for m in hybrid.enabled_models]
    else:
        keys = list(ALL_MODEL_KEYS)

    by_model: Dict[str, List[Dict]] = {}
    detectors_used: List[str] = []
    detectors_unavailable: Dict[str, str] = {}

    for k in ALL_MODEL_KEYS:
        if k not in keys:
            continue
        try:
            det = _get_detector(k)
            by_model[det.model_name] = det.predict(text)
            detectors_used.append(det.model_name)
        except Exception as exc:
            detectors_unavailable[k] = str(exc)

    if not detectors_used:
        det = _get_detector("regex")
        by_model[det.model_name] = det.predict(text)
        detectors_used.append(det.model_name)

    entities = hybrid.combine(text, by_model)

    # Targeted structured-PII fallback in default hybrid mode:
    # 1. Delimiter-glued EMAIL/PHONE_NUM (e.g. "Email:rahul@gmail.com, Phone:+91-9876543210").
    # 2. On short snippets (<300 chars) where essay-calibrated CRF pos_bucket under-predicts
    #    structured entities, supplement with validated Regex spans and fix @handle mislabeling.
    if model_keys is None and text:
        from src.label_utils import normalize_entities

        entities = [
            ent
            for ent in entities
            if ent.get("label") != "PHONE_NUM"
            or is_phone_in_context(text, int(ent["start"]), int(ent["end"]))
        ]

        is_short_snippet = len(text) < 300
        if is_short_snippet:
            fixed_entities: List[Dict] = []
            for ent in entities:
                if ent["label"] == "EMAIL" and ent["text"].startswith("@") and "." not in ent["text"]:
                    ent = {**ent, "label": "USERNAME"}
                fixed_entities.append(ent)
            entities = fixed_entities

        rx = _get_detector("regex")
        extra_ents: List[Dict] = []
        for re_ent in rx.predict(text):
            if re_ent["label"] == "PHONE_NUM" and not is_phone_in_context(
                text, int(re_ent["start"]), int(re_ent["end"])
            ):
                continue
            s = re_ent["start"]
            glued = s > 0 and text[s - 1] in (":", "=") and re_ent["label"] in ("EMAIL", "PHONE_NUM")
            short_structured = is_short_snippet and re_ent["label"] in (
                "EMAIL",
                "PHONE_NUM",
                "URL_PERSONAL",
                "USERNAME",
                "STREET_ADDRESS",
            )
            if glued or short_structured:
                if not any(re_ent["start"] < e["end"] and re_ent["end"] > e["start"] for e in entities):
                    extra_ents.append(
                        {**re_ent, "model": entities[0]["model"] if entities else "Hybrid"}
                    )
        if extra_ents:
            entities = normalize_entities([*entities, *extra_ents], text, resolve_overlaps=True)

        # Shared bank-account detection (consistent with frontend [BANK] handling)
        bank_ents = detect_bank_accounts(
            text, model_name=entities[0]["model"] if entities else "Hybrid"
        )
        if bank_ents:
            entities = normalize_entities([*entities, *bank_ents], text, resolve_overlaps=True)

        # Context-aware name fallback for short-context / mixed-case / lowercase names missed by CRF
        ctx_names = detect_context_names(
            text, model_name=entities[0]["model"] if entities else "Hybrid"
        )
        name_extras = [
            ne
            for ne in ctx_names
            if not any(ne["start"] < e["end"] and ne["end"] > e["start"] for e in entities)
        ]
        if name_extras:
            entities = normalize_entities([*entities, *name_extras], text, resolve_overlaps=True)

    return entities, detectors_used, detectors_unavailable


def _detect_core(text: str, model_key: str) -> Dict[str, object]:
    t0 = time.perf_counter()
    key = model_key.lower().strip()

    if key == "hybrid":
        entities, detectors_used, detectors_unavailable = _run_hybrid_on_text(text)
        # Never claim Hybrid if only a single detector actually ran.
        model_label = "Hybrid" if len(detectors_used) >= 2 else detectors_used[0]
    else:
        try:
            det = _get_detector(key)
            entities = det.predict(text)
            model_label = det.model_name
            detectors_used = [det.model_name]
            detectors_unavailable = {}
        except (FileNotFoundError, ValueError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except RuntimeError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

    ms = round((time.perf_counter() - t0) * 1000.0, 2)
    logger.info(
        "detect model=%s used=%s entities=%d ms=%.2f",
        model_label,
        ",".join(detectors_used),
        len(entities),
        ms,
    )
    return {
        "model": model_label,
        "entities": entities,
        "count": len(entities),
        "inference_ms": ms,
        "detectors_used": detectors_used,
        "detectors_unavailable": detectors_unavailable,
    }


def _make_detect_fn(model_key: str):
    key = model_key.lower().strip()
    if key == "hybrid":
        return lambda t: _run_hybrid_on_text(t)[0]
    det = _get_detector(key)
    return det.predict


def _detect_structured_spans(text: str, model_key: str, filename: Optional[str] = None) -> Optional[Dict[str, object]]:
    """Run structure-aware detection when input is CSV (by filename) or valid JSON."""
    is_csv = bool(filename and filename.lower().endswith(".csv"))
    is_json = try_parse_json(text) is not None
    if not is_csv and not is_json:
        return None

    t0 = time.perf_counter()
    detect_fn = _make_detect_fn(model_key)
    if is_csv:
        _, raw_findings = process_csv_text(text, detect_fn, mode="placeholder")
    else:
        _, raw_findings = process_json_text(text, detect_fn, mode="placeholder")

    # Map findings back to exact non-overlapping offsets in raw text where possible
    mapped: List[Dict[str, Any]] = []
    cursor = 0
    for ent in raw_findings:
        snippet = str(ent.get("text", ""))
        if not snippet:
            continue
        idx = text.find(snippet, cursor)
        if idx == -1:
            idx = text.find(snippet)
        if idx != -1:
            mapped.append({
                "label": ent["label"],
                "text": snippet,
                "start": idx,
                "end": idx + len(snippet),
                "score": ent.get("score"),
                "model": ent.get("model", "Hybrid"),
            })
            cursor = idx + len(snippet)

    ms = round((time.perf_counter() - t0) * 1000.0, 2)
    return {
        "model": "CRF" if model_key.lower().strip() == "hybrid" else model_key,
        "entities": mapped,
        "count": len(mapped),
        "inference_ms": ms,
        "detectors_used": ["CRF"] if model_key.lower().strip() == "hybrid" else [model_key],
        "detectors_unavailable": {},
    }


@app.post("/api/detect")
def detect(req: DetectRequest) -> Dict[str, object]:
    structured = _detect_structured_spans(req.text, req.model, req.filename)
    if structured is not None:
        return structured
    return _detect_core(req.text, req.model)


@app.post("/api/redact")
def redact(req: RedactRequest) -> Dict[str, object]:
    is_csv = bool(req.filename and req.filename.lower().endswith(".csv"))
    is_json = try_parse_json(req.text) is not None
    if is_csv or is_json:
        t0 = time.perf_counter()
        detect_fn = _make_detect_fn(req.model)
        if is_csv:
            redacted, findings = process_csv_text(req.text, detect_fn, mode=req.mode)
        else:
            redacted, findings = process_json_text(req.text, detect_fn, mode=req.mode)
        structured = _detect_structured_spans(req.text, req.model, req.filename) or {}
        ms = round((time.perf_counter() - t0) * 1000.0, 2)
        return {
            "model": structured.get("model", "CRF"),
            "mode": req.mode,
            "redacted_text": redacted,
            "entities": structured.get("entities", []),
            "count": len(findings),
            "inference_ms": ms,
            "detectors_used": structured.get("detectors_used", ["CRF"]),
            "detectors_unavailable": {},
        }

    det_res = _detect_core(req.text, req.model)
    redacted = redact_text(req.text, det_res["entities"], mode=req.mode)
    return {
        "model": det_res["model"],
        "mode": req.mode,
        "redacted_text": redacted,
        "entities": det_res["entities"],
        "count": det_res["count"],
        "inference_ms": det_res["inference_ms"],
        "detectors_used": det_res["detectors_used"],
        "detectors_unavailable": det_res["detectors_unavailable"],
    }


@app.post("/api/compare")
def compare(req: CompareRequest) -> Dict[str, object]:
    keys = req.models or list(ALL_MODEL_KEYS)
    results: Dict[str, Dict[str, object]] = {}
    valid_preds: Dict[str, List[Dict]] = {}
    detectors_used: List[str] = []
    detectors_unavailable: Dict[str, str] = {}

    for k in keys:
        t0 = time.perf_counter()
        try:
            det = _get_detector(k)
            ents = det.predict(req.text)
            ms = round((time.perf_counter() - t0) * 1000.0, 2)
            valid_preds[det.model_name] = ents
            detectors_used.append(det.model_name)
            results[det.model_name] = {
                "status": "OK",
                "entities": ents,
                "count": len(ents),
                "inference_ms": ms,
                "redacted_text": redact_text(req.text, ents),
            }
        except Exception as exc:
            ms = round((time.perf_counter() - t0) * 1000.0, 2)
            detectors_unavailable[k] = str(exc)
            results[k] = {
                "status": "FAILED",
                "error": str(exc),
                "entities": [],
                "count": 0,
                "inference_ms": ms,
            }

    if len(valid_preds) >= 2:
        t_h0 = time.perf_counter()
        hybrid_ents = HybridPIIDetector().combine(req.text, valid_preds)
        h_ms = round((time.perf_counter() - t_h0) * 1000.0, 2)
        results["Hybrid"] = {
            "status": "OK",
            "entities": hybrid_ents,
            "count": len(hybrid_ents),
            "inference_ms": h_ms,
            "redacted_text": redact_text(req.text, hybrid_ents),
        }

    logger.info("compare used=%d unavailable=%d", len(detectors_used), len(detectors_unavailable))
    return {
        "results": results,
        "detectors_used": detectors_used,
        "detectors_unavailable": detectors_unavailable,
    }


@app.post("/api/export")
def export_redacted_file(req: ExportRequest) -> Response:
    """Detect & redact PII using the active pipeline and return a downloadable redacted file."""
    try:
        fmt = validate_export_format(req.format)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if not isinstance(req.text, str) or not req.text.strip():
        raise HTTPException(status_code=400, detail="Content cannot be empty.")

    safe_name = sanitize_filename(req.name, fmt)
    export_ts = datetime.now(timezone.utc).isoformat()

    try:
        is_csv = req.name.lower().endswith(".csv")
        is_json = try_parse_json(req.text) is not None
        detect_fn = _make_detect_fn(req.model)

        if req.already_redacted:
            redacted = req.text
            findings_count = req.findings_count if req.findings_count is not None else 0
        elif is_csv:
            redacted, csv_findings = process_csv_text(req.text, detect_fn, mode=req.mode)
            findings_count = len(csv_findings)
        elif is_json:
            redacted, json_findings = process_json_text(req.text, detect_fn, mode=req.mode)
            findings_count = len(json_findings)
        else:
            det_res = _detect_core(req.text, req.model)
            entities = det_res["entities"]
            findings_count = len(entities)
            redacted = redact_text(req.text, entities, mode=req.mode)

        # Real post-redaction verification pass on final redacted output
        if is_csv:
            remaining_entities = verify_csv_redacted(redacted, detect_fn)
        elif try_parse_json(redacted) is not None:
            remaining_entities = verify_json_redacted(redacted, detect_fn)
        else:
            verify_res = _detect_core(redacted, req.model)
            remaining_entities = filter_remaining_entities(verify_res["entities"])

        file_bytes, media_type, final_name = build_export_bytes(
            fmt=fmt,
            filename=req.name,
            redacted_text=redacted,
            findings_count=findings_count,
            remaining_entities=remaining_entities,
            export_timestamp=export_ts,
            score=req.score,
            risk_level=req.risk_level,
        )
    except HTTPException:
        raise
    except ValueError as exc:
        record_export_history(
            EXPORT_HISTORY_PATH,
            filename=safe_name,
            fmt=fmt,
            findings_count=0,
            remaining_flagged=0,
            status="FAILED",
            timestamp=export_ts,
        )
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        logger.error("export failed format=%s err=%s", fmt, type(exc).__name__)
        record_export_history(
            EXPORT_HISTORY_PATH,
            filename=safe_name,
            fmt=fmt,
            findings_count=0,
            remaining_flagged=0,
            status="FAILED",
            timestamp=export_ts,
        )
        raise HTTPException(status_code=500, detail="Failed to generate redacted export.") from exc

    history_entry = record_export_history(
        EXPORT_HISTORY_PATH,
        filename=final_name,
        fmt=fmt,
        findings_count=findings_count,
        remaining_flagged=len(remaining_entities),
        status="SUCCESS",
        timestamp=export_ts,
    )
    logger.info(
        "export success format=%s findings=%d remaining=%d id=%s",
        fmt,
        findings_count,
        len(remaining_entities),
        history_entry["export_id"],
    )

    return Response(
        content=file_bytes,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{final_name}"',
            "X-PrivacyShield-Filename": final_name,
            "X-PrivacyShield-Findings": str(findings_count),
            "X-PrivacyShield-Remaining": str(len(remaining_entities)),
            "X-PrivacyShield-Verification": "VERIFIED_CLEAN" if len(remaining_entities) == 0 else "PII_REMAINING",
            "X-PrivacyShield-Export-Id": history_entry["export_id"],
        },
    )


@app.post("/api/extract")
def extract_document_text(req: ExtractRequest) -> Dict[str, Any]:
    """Extract readable plain text from uploaded DOCX, PDF, TXT, JSON, XML, or CSV files."""
    ext = Path(req.name).suffix.lower()
    if ext not in {".pdf", ".docx", ".doc", ".txt", ".json", ".xml", ".csv", ".md"}:
        raise HTTPException(status_code=400, detail=f"Unsupported file type: {ext or 'unknown'}")

    try:
        raw_bytes = base64.b64decode(req.content_base64, validate=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid base64 file content.") from exc

    if len(raw_bytes) > 10 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Uploaded file exceeds 10 MB limit.")

    extracted = ""
    try:
        if ext == ".docx":
            with zipfile.ZipFile(io.BytesIO(raw_bytes), "r") as zf:
                if "word/document.xml" not in zf.namelist():
                    raise ValueError("Missing word/document.xml in DOCX archive.")
                xml_bytes = zf.read("word/document.xml")
            root = ET.fromstring(xml_bytes)
            ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
            paragraphs: List[str] = []
            for p in root.iter(f"{ns}p"):
                runs = [t.text for t in p.iter(f"{ns}t") if t.text]
                if runs:
                    paragraphs.append("".join(runs))
            if not paragraphs:
                # Fallback if XML lacks standard w: namespace prefix
                paragraphs = [t.text for t in root.iter() if t.tag.endswith("}t") or t.tag == "t" if t.text]
            extracted = "\n".join(paragraphs)
        elif ext == ".pdf":
            from pypdf import PdfReader

            reader = PdfReader(io.BytesIO(raw_bytes))
            pages = [(page.extract_text() or "").strip() for page in reader.pages]
            extracted = "\n\n".join(p for p in pages if p)
        else:
            extracted = raw_bytes.decode("utf-8", errors="replace")
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("extract failed ext=%s err=%s", ext, type(exc).__name__)
        raise HTTPException(status_code=422, detail=f"Could not extract text from {ext} file.") from exc

    extracted = extracted.replace("\r\n", "\n").strip()
    if not extracted:
        raise HTTPException(status_code=422, detail="No readable text found in uploaded document.")

    logger.info("extract success ext=%s chars=%d", ext, len(extracted))
    return {"name": Path(req.name).name, "ext": ext.lstrip("."), "text": extracted}


@app.get("/api/export/history")
def get_export_history() -> Dict[str, Any]:
    """Return privacy-safe export history records."""
    records = read_export_history(EXPORT_HISTORY_PATH)
    return {"exports": records, "count": len(records)}
