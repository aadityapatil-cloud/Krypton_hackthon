'use client';
import { useState } from 'react';
import { Download, AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import {
  EXPORT_FORMAT_OPTIONS,
  requestRedactedExport,
  triggerBlobDownload,
} from '../../lib/exportClient';

export default function ExportControls({
  documentId,
  name,
  text,
  alreadyRedacted = false,
  findingsCount,
  remaining = 0,
  score,
  riskLevel,
  mode = 'placeholder',
  compact = false,
  onReview,
}) {
  const [format, setFormat] = useState('pdf');
  const [exporting, setExporting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const runExport = async () => {
    if (exporting) return;
    setExporting(true);
    setConfirmOpen(false);
    setStatusMsg('');
    setErrorMsg('');

    try {
      const payload = documentId
        ? { documentId, format, mode }
        : {
            name: name || 'document.txt',
            text,
            format,
            mode,
            already_redacted: alreadyRedacted,
            findings_count: findingsCount,
            score,
            risk_level: riskLevel,
          };

      const { blob, filename } = await requestRedactedExport(payload);
      triggerBlobDownload(blob, filename);
      setStatusMsg(`Downloaded ${filename}`);
    } catch (err) {
      setErrorMsg(err?.message || 'Export failed. Please try again.');
    } finally {
      setExporting(false);
    }
  };

  const handleDownloadClick = () => {
    if (exporting) return;
    if (remaining > 0 && !confirmOpen) {
      setConfirmOpen(true);
      setStatusMsg('');
      setErrorMsg('');
      return;
    }
    runExport();
  };

  return (
    <div className={compact ? 'ps-export-compact' : 'ps-export-box'}>
      {remaining > 0 && (
        <div className="ps-export-warning" role="alert">
          <AlertTriangle size={15} />
          <span>
            Needs Review: {remaining} potential PII items remain after scanning.
          </span>
        </div>
      )}

      <div className="ps-export-row">
        <label className="ps-export-select-wrap">
          <span className="sr-only">Export format</span>
          <select
            aria-label="Export format"
            className="ps-export-select"
            value={format}
            onChange={(e) => setFormat(e.target.value)}
            disabled={exporting}
          >
            {EXPORT_FORMAT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          className="ps-btn ps-btn-secondary ps-btn-sm"
          onClick={handleDownloadClick}
          disabled={exporting}
        >
          {exporting ? <Loader2 size={14} className="ps-spin" /> : <Download size={14} />}
          <span>{exporting ? 'Exporting…' : 'Download'}</span>
        </button>
      </div>

      {confirmOpen && remaining > 0 && (
        <div className="ps-export-confirm">
          <p>
            <strong>Warning:</strong> {remaining} potential PII item(s) may still be present. Review the redacted text before sharing.
          </p>
          <div className="ps-export-confirm-actions">
            {onReview && (
              <button
                type="button"
                className="ps-btn ps-btn-secondary ps-btn-sm"
                onClick={() => {
                  setConfirmOpen(false);
                  onReview();
                }}
              >
                Review before exporting
              </button>
            )}
            <button
              type="button"
              className="ps-btn ps-btn-primary ps-btn-sm"
              onClick={runExport}
              disabled={exporting}
            >
              Export anyway
            </button>
            <button
              type="button"
              className="ps-btn ps-btn-secondary ps-btn-sm"
              onClick={() => setConfirmOpen(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {statusMsg && (
        <div className="ps-export-status" role="status">
          <CheckCircle2 size={14} />
          <span>{statusMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="ps-export-error" role="alert">
          <AlertTriangle size={14} />
          <span>{errorMsg}</span>
        </div>
      )}
    </div>
  );
}
