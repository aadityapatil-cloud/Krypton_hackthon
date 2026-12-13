"""Secure redacted file export generators and export history store."""

from __future__ import annotations

import csv
import io
import json
import re
import uuid
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from xml.sax.saxutils import escape as xml_escape

from fpdf import FPDF

ALLOWED_EXPORT_FORMATS = ("txt", "pdf", "docx", "json", "csv", "xml")

MIME_TYPES: Dict[str, str] = {
    "txt": "text/plain; charset=utf-8",
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "json": "application/json; charset=utf-8",
    "csv": "text/csv; charset=utf-8",
    "xml": "application/xml; charset=utf-8",
}

_PLACEHOLDER_RE = re.compile(r"^(?:\[[A-Z0-9_]+\]|\*{4,})$")


def sanitize_filename(name: Optional[str], fmt: str) -> str:
    """Sanitize a user-supplied filename to prevent path traversal and header injection."""
    ext = fmt.lower().strip()
    if ext not in ALLOWED_EXPORT_FORMATS:
        raise ValueError(f"Unsupported export format: {fmt}")

    raw_name = str(name or "").replace("\\", "/").split("/")[-1].strip()
    # Remove any path traversal or control characters
    raw_name = re.sub(r"[\x00-\x1f\x7f]", "", raw_name)
    # Strip existing extension if present
    stem = Path(raw_name).stem if raw_name else ""
    stem = re.sub(r"[^A-Za-z0-9._-]", "_", stem).strip("._-")
    if not stem or stem in (".", ".."):
        stem = "redacted_document"
    stem = stem[:80]
    if not stem.lower().endswith("_redacted"):
        stem = f"{stem}_redacted"
    return f"{stem}.{ext}"


def validate_export_format(fmt: str) -> str:
    """Validate and normalize export format against the allowlist."""
    normalized = str(fmt or "").lower().strip().lstrip(".")
    if normalized not in ALLOWED_EXPORT_FORMATS:
        raise ValueError(
            f"Unsupported export format '{fmt}'. Allowed formats: {', '.join(ALLOWED_EXPORT_FORMATS)}."
        )
    return normalized


def filter_remaining_entities(entities: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Filter out already-redacted placeholder/mask tokens from verification results."""
    remaining: List[Dict[str, Any]] = []
    for ent in entities:
        txt = str(ent.get("text", "")).strip()
        if txt and not _PLACEHOLDER_RE.match(txt):
            remaining.append(
                {
                    "label": str(ent.get("label", "PII")),
                    "start": int(ent.get("start", 0)),
                    "end": int(ent.get("end", 0)),
                }
            )
    return remaining


def _pdf_safe(text: str) -> str:
    """Encode text safely for built-in PDF Helvetica font without raising UnicodeEncodeError."""
    return text.encode("latin-1", errors="replace").decode("latin-1")


def _generate_txt(redacted_text: str) -> bytes:
    return redacted_text.encode("utf-8")


def _generate_pdf(
    redacted_text: str,
    filename: str,
    findings_count: int,
    remaining_count: int,
    export_timestamp: str,
) -> bytes:
    pdf = FPDF()
    pdf.set_auto_page_break(auto=True, margin=15)
    pdf.add_page()

    # Header
    pdf.set_font("Helvetica", "B", 16)
    pdf.set_text_color(15, 23, 42)
    pdf.cell(0, 10, _pdf_safe("Redacted by PrivacyShield AI"), ln=True)

    pdf.set_draw_color(56, 189, 248)
    pdf.set_line_width(0.6)
    pdf.line(10, pdf.get_y() + 1, 200, pdf.get_y() + 1)
    pdf.ln(5)

    # Metadata summary
    pdf.set_font("Helvetica", size=9)
    pdf.set_text_color(71, 85, 105)
    pdf.cell(0, 5, _pdf_safe(f"Document: {filename}"), ln=True)
    pdf.cell(0, 5, _pdf_safe(f"Exported (UTC): {export_timestamp}"), ln=True)
    pdf.cell(
        0,
        5,
        _pdf_safe(
            f"Detected PII count: {findings_count}   |   Remaining flagged items: {remaining_count}"
        ),
        ln=True,
    )
    if remaining_count > 0:
        pdf.set_text_color(180, 83, 9)
        pdf.cell(
            0,
            6,
            _pdf_safe(
                f"Notice: {remaining_count} potential PII item(s) remain flagged after verification."
            ),
            ln=True,
        )

    pdf.ln(4)
    pdf.set_font("Helvetica", "B", 11)
    pdf.set_text_color(15, 23, 42)
    pdf.cell(0, 7, _pdf_safe("Redacted Content"), ln=True)

    pdf.set_font("Helvetica", size=10)
    pdf.set_text_color(30, 41, 59)
    body = redacted_text if redacted_text.strip() else "(No content)"
    for line in body.splitlines() or [""]:
        pdf.multi_cell(0, 5.5, _pdf_safe(line if line else " "))

    return bytes(pdf.output())


def _generate_docx(
    redacted_text: str,
    filename: str,
    findings_count: int,
    remaining_count: int,
    export_timestamp: str,
) -> bytes:
    """Build a valid OOXML .docx archive containing only redacted content."""
    paragraphs = [
        "Redacted by PrivacyShield AI",
        f"Document: {filename} | Exported: {export_timestamp} | Findings: {findings_count} | Remaining flagged: {remaining_count}",
        "",
    ]
    paragraphs.extend(redacted_text.splitlines() if redacted_text else ["(No content)"])

    para_xml_parts = []
    for idx, line in enumerate(paragraphs):
        safe_line = xml_escape(line)
        if idx == 0:
            para_xml_parts.append(
                f'<w:p><w:r><w:rPr><w:b/><w:sz w:val="28"/></w:rPr>'
                f'<w:t xml:space="preserve">{safe_line}</w:t></w:r></w:p>'
            )
        elif idx == 1:
            para_xml_parts.append(
                f'<w:p><w:r><w:rPr><w:sz w:val="18"/><w:color w:val="64748B"/></w:rPr>'
                f'<w:t xml:space="preserve">{safe_line}</w:t></w:r></w:p>'
            )
        else:
            para_xml_parts.append(
                f'<w:p><w:r><w:t xml:space="preserve">{safe_line}</w:t></w:r></w:p>'
            )

    document_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f'<w:body>{"".join(para_xml_parts)}<w:sectPr/></w:body>'
        "</w:document>"
    )
    content_types_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/word/document.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        "</Types>"
    )
    rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
        'Target="word/document.xml"/>'
        "</Relationships>"
    )

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types_xml)
        zf.writestr("_rels/.rels", rels_xml)
        zf.writestr("word/document.xml", document_xml)
    return buf.getvalue()


def _generate_json(
    redacted_text: str,
    filename: str,
    findings_count: int,
    remaining_entities: List[Dict[str, Any]],
    export_timestamp: str,
    score: Optional[float] = None,
    risk_level: Optional[str] = None,
) -> bytes:
    payload: Dict[str, Any] = {
        "filename": filename,
        "redacted_content": redacted_text,
        "findings_count": findings_count,
        "remaining_flagged_entities": remaining_entities,
        "remaining_count": len(remaining_entities),
        "export_timestamp": export_timestamp,
    }
    if score is not None:
        payload["score"] = score
    if risk_level is not None:
        payload["risk_level"] = risk_level
    return json.dumps(payload, indent=2, ensure_ascii=False).encode("utf-8")


def _safe_csv_cell(value: str) -> str:
    """Neutralize spreadsheet formula injection in CSV cells."""
    if value and value[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + value
    return value


def _generate_csv(redacted_text: str) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(["line_number", "redacted_text"])
    lines = redacted_text.splitlines() if redacted_text else [""]
    for idx, line in enumerate(lines, start=1):
        writer.writerow([idx, _safe_csv_cell(line)])
    return buf.getvalue().encode("utf-8")


def _generate_xml(
    redacted_text: str,
    filename: str,
    findings_count: int,
    remaining_count: int,
    export_timestamp: str,
) -> bytes:
    xml_doc = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        "<privacyshield_export>\n"
        "  <metadata>\n"
        f"    <filename>{xml_escape(filename)}</filename>\n"
        f"    <export_timestamp>{xml_escape(export_timestamp)}</export_timestamp>\n"
        f"    <findings_count>{findings_count}</findings_count>\n"
        f"    <remaining_flagged>{remaining_count}</remaining_flagged>\n"
        "  </metadata>\n"
        f"  <redacted_content>{xml_escape(redacted_text)}</redacted_content>\n"
        "</privacyshield_export>\n"
    )
    return xml_doc.encode("utf-8")


def build_export_bytes(
    *,
    fmt: str,
    filename: str,
    redacted_text: str,
    findings_count: int,
    remaining_entities: List[Dict[str, Any]],
    export_timestamp: Optional[str] = None,
    score: Optional[float] = None,
    risk_level: Optional[str] = None,
) -> Tuple[bytes, str, str]:
    """Generate export file bytes, MIME type, and sanitized filename."""
    norm_fmt = validate_export_format(fmt)
    safe_name = sanitize_filename(filename, norm_fmt)
    ts = export_timestamp or datetime.now(timezone.utc).isoformat()
    remaining_count = len(remaining_entities)

    if norm_fmt == "txt":
        data = _generate_txt(redacted_text)
    elif norm_fmt == "pdf":
        data = _generate_pdf(redacted_text, safe_name, findings_count, remaining_count, ts)
    elif norm_fmt == "docx":
        data = _generate_docx(redacted_text, safe_name, findings_count, remaining_count, ts)
    elif norm_fmt == "json":
        data = _generate_json(
            redacted_text,
            safe_name,
            findings_count,
            remaining_entities,
            ts,
            score=score,
            risk_level=risk_level,
        )
    elif norm_fmt == "csv":
        data = _generate_csv(redacted_text)
    elif norm_fmt == "xml":
        data = _generate_xml(redacted_text, safe_name, findings_count, remaining_count, ts)
    else:
        raise ValueError(f"Unsupported format: {norm_fmt}")

    return data, MIME_TYPES[norm_fmt], safe_name


def record_export_history(
    history_path: Path,
    *,
    filename: str,
    fmt: str,
    findings_count: int,
    remaining_flagged: int,
    status: str,
    timestamp: Optional[str] = None,
) -> Dict[str, Any]:
    """Append a privacy-safe export history record (never stores raw PII)."""
    history_path.parent.mkdir(parents=True, exist_ok=True)
    entry = {
        "export_id": uuid.uuid4().hex[:12],
        "filename": filename,
        "format": fmt.lower(),
        "timestamp": timestamp or datetime.now(timezone.utc).isoformat(),
        "findings_count": int(findings_count),
        "remaining_flagged": int(remaining_flagged),
        "status": status,
    }
    records: List[Dict[str, Any]] = []
    if history_path.exists():
        try:
            loaded = json.loads(history_path.read_text(encoding="utf-8"))
            if isinstance(loaded, list):
                records = loaded
        except Exception:
            records = []
    records.append(entry)
    tmp_path = history_path.with_suffix(".tmp")
    tmp_path.write_text(json.dumps(records, indent=2), encoding="utf-8")
    tmp_path.replace(history_path)
    return entry


def read_export_history(history_path: Path) -> List[Dict[str, Any]]:
    """Read privacy-safe export history records, newest first."""
    if not history_path.exists():
        return []
    try:
        loaded = json.loads(history_path.read_text(encoding="utf-8"))
        if isinstance(loaded, list):
            return list(reversed(loaded))
    except Exception:
        return []
    return []
