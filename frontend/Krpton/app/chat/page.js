'use client';
import { useState, useRef } from 'react';
import { Upload, Send, FileText, ShieldAlert, CheckCircle2, X, Paperclip, Sparkles } from 'lucide-react';
import ExportControls from '../components/ExportControls';

const ALLOWED_EXTENSIONS = ['.docx', '.pdf', '.txt', '.csv', '.json', '.xml'];
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

function getExtension(filename) {
  const idx = filename.lastIndexOf('.');
  return idx >= 0 ? filename.slice(idx).toLowerCase() : '';
}

export default function ChatInterfacePage() {
  const fileInputRef = useRef(null);
  const [messages, setMessages] = useState([
    {
      id: 'welcome',
      role: 'agent',
      text: 'Welcome to PrivacyShield AI Chat Interface. Upload a DOCX, PDF, TXT, CSV, JSON, or XML document — or paste text below — to detect PII, inspect redacted output, and export redacted files.',
    },
  ]);
  const [input, setInput] = useState('');
  const [attachedFile, setAttachedFile] = useState(null);
  const [fileError, setFileError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleFileChange = (e) => {
    setFileError('');
    const file = e.target.files?.[0];
    if (!file) return;

    const ext = getExtension(file.name);
    if (!ALLOWED_EXTENSIONS.includes(ext)) {
      setFileError(
        `Unsupported file type "${ext || 'unknown'}". Please upload DOCX, PDF, TXT, CSV, JSON, or XML.`,
      );
      e.target.value = '';
      return;
    }

    if (file.size === 0) {
      setFileError(`File "${file.name}" is empty.`);
      e.target.value = '';
      return;
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      setFileError(`File "${file.name}" exceeds the 10 MB upload limit.`);
      e.target.value = '';
      return;
    }

    setAttachedFile({
      name: file.name,
      ext: ext.replace('.', '').toUpperCase(),
      sizeKB: Math.max(1, Math.round(file.size / 1024)),
      rawFile: file,
    });
    e.target.value = '';
  };

  const handleSend = async (e) => {
    e.preventDefault();
    if (busy || (!input.trim() && !attachedFile)) return;

    setFileError('');
    const userPrompt = input.trim();
    const fileSnapshot = attachedFile;

    const userMsg = {
      id: 'u-' + Date.now(),
      role: 'user',
      text: userPrompt || `Scan uploaded ${fileSnapshot.ext} file for PII and compliance risks.`,
      file: fileSnapshot
        ? { name: fileSnapshot.name, ext: fileSnapshot.ext, sizeKB: fileSnapshot.sizeKB }
        : null,
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setAttachedFile(null);
    setBusy(true);

    const scannedName = fileSnapshot
      ? fileSnapshot.name
      : `chat-prompt-${new Date().toISOString().slice(11, 19)}.txt`;

    let apiResult = null;
    let errorMsg = '';

    try {
      let res;
      if (fileSnapshot?.rawFile) {
        const fd = new FormData();
        fd.append('file', fileSnapshot.rawFile);
        fd.append('source', `Chat Upload (${fileSnapshot.ext})`);
        res = await fetch('/api/scan', {
          method: 'POST',
          body: fd,
        });
      } else {
        res = await fetch('/api/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: scannedName,
            text: userPrompt.slice(0, 50000),
            source: 'Chat Interface',
          }),
        });
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        errorMsg = data.error || `Scan failed (${res.status}).`;
      } else {
        apiResult = data;
      }
    } catch {
      errorMsg = 'Backend/API request failed. Ensure the server is running and try again.';
    }

    if (errorMsg || !apiResult) {
      const failureText = errorMsg || 'Scan failed. No results were returned.';
      setFileError(failureText);
      setMessages((prev) => [
        ...prev,
        {
          id: 'a-' + (Date.now() + 1),
          role: 'agent',
          error: true,
          text: `Could not scan ${fileSnapshot ? fileSnapshot.name : 'your message'}: ${failureText}`,
        },
      ]);
      setBusy(false);
      return;
    }

    const findings = Array.isArray(apiResult.findings) ? apiResult.findings : [];
    const detectedCount = findings.length;
    const redactedText = String(apiResult.redacted || '');
    const originalText = String(apiResult.original || '');
    const redactedPreview = redactedText.slice(0, 1200);
    const categories = Array.from(
      new Set(findings.map((i) => i.label || i.type || 'PII')),
    );

    const agentMsg = {
      id: 'a-' + (Date.now() + 1),
      role: 'agent',
      text: fileSnapshot
        ? `Scanned ${fileSnapshot.name} (${fileSnapshot.ext}, ${fileSnapshot.sizeKB} KB). Found ${detectedCount} PII item(s) across ${categories.length} category(ies). Risk: ${apiResult.risk} (Score ${apiResult.score}/100).`
        : `Scanned your message. Found ${detectedCount} PII item(s). Risk: ${apiResult.risk} (Score ${apiResult.score}/100).`,
      scanSummary: {
        documentId: apiResult.id,
        name: scannedName,
        textToExport: redactedText,
        alreadyRedacted: true,
        detectedCount,
        remaining: apiResult.remaining ?? 0,
        score: apiResult.score,
        risk: apiResult.risk,
        why: apiResult.why,
        categories,
        redactedPreview,
        savedToDashboard: true,
      },
    };

    setMessages((prev) => [...prev, agentMsg]);
    setBusy(false);
  };

  return (
    <div className="ps-page-container">
      <div className="ps-page-head">
        <div>
          <span className="ps-eyebrow">Privacy Agent · Chat Interface</span>
          <h1 className="ps-h1">Document PII Scanner &amp; Compliance Chat</h1>
          <p className="ps-lead">
            Upload <strong>DOCX, PDF, TXT, CSV, JSON, or XML</strong> files or paste text to extract clean text, detect PII, inspect redacted previews, and log results to Overview &amp; Document Score.
          </p>
        </div>
      </div>

      <div className="chat-shell">
        <div className="chat-toolbar">
          <div className="chat-formats">
            <span className="chat-formats-label">Accepted formats:</span>
            {['DOCX', 'PDF', 'TXT', 'CSV', 'JSON', 'XML'].map((fmt) => (
              <span key={fmt} className="chat-format-pill">{fmt}</span>
            ))}
          </div>
          <button
            type="button"
            className="ps-btn ps-btn-secondary ps-btn-sm"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={15} />
            <span>Upload Document</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".docx,.pdf,.txt,.csv,.json,.xml"
            onChange={handleFileChange}
            style={{ display: 'none' }}
          />
        </div>

        {fileError && (
          <div className="chat-error" role="alert">
            <ShieldAlert size={16} />
            <span>{fileError}</span>
          </div>
        )}

        <div className="chat-messages">
          {messages.map((m) => (
            <div key={m.id} className={`chat-bubble-row ${m.role === 'user' ? 'is-user' : 'is-agent'}`}>
              <div className={`chat-bubble ${m.role === 'user' ? 'is-user' : 'is-agent'}`}>
                <div className="chat-role-label">
                  {m.role === 'user' ? 'You' : 'PrivacyShield AI Agent'}
                </div>

                {m.file && (
                  <div className="chat-file-chip">
                    <FileText size={15} />
                    <span>{m.file.name}</span>
                    <span className="chat-format-pill">{m.file.ext}</span>
                    <span className="chat-file-size">{m.file.sizeKB} KB</span>
                  </div>
                )}

                <p className="chat-text">{m.text}</p>

                {m.scanSummary && (
                  <div className="chat-scan-card">
                    <div className="chat-scan-meta">
                      <span>Entities flagged: <strong>{m.scanSummary.detectedCount}</strong></span>
                      <span>Risk: <strong>{m.scanSummary.risk}</strong> ({m.scanSummary.score}/100)</span>
                      {m.scanSummary.categories.length > 0 && (
                        <span>Categories: <strong>{m.scanSummary.categories.join(', ')}</strong></span>
                      )}
                      {m.scanSummary.savedToDashboard && (
                        <span className="chat-synced">
                          <CheckCircle2 size={13} /> Synced to Overview &amp; History
                        </span>
                      )}
                    </div>
                    <div className="chat-preview-label">Redacted Preview:</div>
                    <pre id={'preview-' + m.id} className="chat-pre">{m.scanSummary.redactedPreview}</pre>
                    <ExportControls
                      documentId={m.scanSummary.documentId}
                      name={m.scanSummary.name}
                      text={m.scanSummary.textToExport}
                      alreadyRedacted={m.scanSummary.alreadyRedacted}
                      findingsCount={m.scanSummary.detectedCount}
                      remaining={m.scanSummary.remaining}
                      score={m.scanSummary.score}
                      riskLevel={m.scanSummary.risk}
                      onReview={() => {
                        const el = document.getElementById('preview-' + m.id);
                        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                      }}
                    />
                  </div>
                )}
              </div>
            </div>
          ))}
          {busy && (
            <div className="chat-bubble-row is-agent">
              <div className="chat-bubble is-agent">
                <div className="chat-role-label">PrivacyShield AI Agent</div>
                <p className="chat-text">Extracting document text &amp; running PII detection…</p>
              </div>
            </div>
          )}
        </div>

        <form className="chat-composer" onSubmit={handleSend}>
          {attachedFile && (
            <div className="chat-attached-bar">
              <div className="chat-file-chip">
                <FileText size={15} />
                <span>{attachedFile.name}</span>
                <span className="chat-format-pill">{attachedFile.ext}</span>
                <span className="chat-file-size">{attachedFile.sizeKB} KB</span>
              </div>
              <button
                type="button"
                className="chat-remove-file"
                onClick={() => setAttachedFile(null)}
                aria-label="Remove attached document"
              >
                <X size={15} />
              </button>
            </div>
          )}

          <div className="chat-input-row">
            <button
              type="button"
              className="chat-attach-btn"
              onClick={() => fileInputRef.current?.click()}
              title="Attach DOCX, PDF, TXT, CSV, JSON, or XML"
              aria-label="Attach document"
            >
              <Paperclip size={18} />
            </button>

            <input
              type="text"
              className="chat-input"
              placeholder="Paste sample text (e.g. My name is Rahul Sharma, email rahul@example.com) or attach DOCX/PDF/TXT/CSV/JSON/XML..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />

            <button type="submit" className="ps-btn ps-btn-primary" disabled={busy || (!input.trim() && !attachedFile)}>
              <Send size={15} />
              <span>Scan &amp; Send</span>
            </button>
          </div>
        </form>
      </div>

      <div className="chat-samples">
        <span className="chat-samples-label"><Sparkles size={14} /> Try a quick sample:</span>
        <button
          type="button"
          className="ps-btn ps-btn-secondary ps-btn-sm"
          onClick={() => setInput('My name is Rahul Sharma. Email: rahul@example.com. Phone: 9876543210.')}
        >
          Sample Customer Record
        </button>
        <button
          type="button"
          className="ps-btn ps-btn-secondary ps-btn-sm"
          onClick={() => setInput('{"customer":"Priya Verma","email":"priya.verma@acme.in","phone":"9820112233","pan":"ABCDE1234F"}')}
        >
          Sample JSON Payload
        </button>
      </div>
    </div>
  );
}
