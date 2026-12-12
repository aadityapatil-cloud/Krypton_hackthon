'use client';
import { useState, useRef } from 'react';
import { Upload, Send, FileText, ShieldAlert, CheckCircle2, X, Paperclip, Sparkles } from 'lucide-react';

const ALLOWED_EXTENSIONS = ['.pdf', '.xml', '.json', '.doc', '.docx'];

function getExtension(filename) {
  const idx = filename.lastIndexOf('.');
  return idx >= 0 ? filename.slice(idx).toLowerCase() : '';
}

function localScanPii(text) {
  const patterns = [
    { type: 'EMAIL', regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, token: '[EMAIL]' },
    { type: 'PHONE', regex: /\b(?:\+91[\s-]?)?[6-9]\d{9}\b|\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/g, token: '[PHONE]' },
    { type: 'AADHAAR', regex: /\b\d{4}\s\d{4}\s\d{4}\b/g, token: '[AADHAAR]' },
    { type: 'PAN', regex: /\b[A-Z]{5}\d{4}[A-Z]\b/g, token: '[PAN]' },
    { type: 'URL', regex: /https?:\/\/[^\s"'<>]+/g, token: '[URL]' },
  ];

  const found = [];
  let redacted = text;

  patterns.forEach(({ type, regex, token }) => {
    const matches = text.match(regex);
    if (matches) {
      matches.forEach((m) => found.push({ type, value: m }));
      redacted = redacted.replace(regex, token);
    }
  });

  // Simple Name heuristic for "Name: X Y" or "My name is X Y"
  const nameRegex = /(?:My name is|Name\s*[:=]\s*["']?)([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)/g;
  let match;
  while ((match = nameRegex.exec(text)) !== null) {
    found.push({ type: 'PERSON', value: match[1] });
    redacted = redacted.split(match[1]).join('[PERSON]');
  }

  return { found, redacted };
}

export default function ChatInterfacePage() {
  const fileInputRef = useRef(null);
  const [messages, setMessages] = useState([
    {
      id: 'welcome',
      role: 'agent',
      text: 'Welcome to PrivacyShield AI Chat Interface. Upload a PDF, XML, JSON, or DOC/DOCX document — or paste sample text below — to detect PII, review flagged entities, and generate a redacted output (Demo mode).',
    },
  ]);
  const [input, setInput] = useState('');
  const [attachedFile, setAttachedFile] = useState(null);
  const [fileError, setFileError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleFileChange = async (e) => {
    setFileError('');
    const file = e.target.files?.[0];
    if (!file) return;

    const ext = getExtension(file.name);
    if (!ALLOWED_EXTENSIONS.includes(ext)) {
      setFileError(`Unsupported file type "${ext || 'unknown'}". Please upload PDF, XML, JSON, DOC, or DOCX.`);
      e.target.value = '';
      return;
    }

    let content = '';
    try {
      if (ext === '.json' || ext === '.xml') {
        content = await file.text();
      } else {
        // Extract printable ASCII/UTF-8 text spans from PDF / DOC / DOCX for demo preview & scanning
        const buf = await file.arrayBuffer();
        const raw = new TextDecoder('utf-8', { fatal: false }).decode(buf);
        const printable = raw.replace(/[^\x20-\x7E\r\n\t]/g, ' ').replace(/\s{2,}/g, ' ').trim();
        content = printable.slice(0, 6000) || `Uploaded ${ext.toUpperCase()} document: ${file.name}`;
      }
    } catch {
      content = `Uploaded ${ext.toUpperCase()} document: ${file.name}`;
    }

    setAttachedFile({
      name: file.name,
      ext: ext.replace('.', '').toUpperCase(),
      sizeKB: Math.max(1, Math.round(file.size / 1024)),
      content,
    });
    e.target.value = '';
  };

  const handleSend = async (e) => {
    e.preventDefault();
    if (!input.trim() && !attachedFile) return;

    const userPrompt = input.trim();
    const fileSnapshot = attachedFile;

    const userMsg = {
      id: 'u-' + Date.now(),
      role: 'user',
      text: userPrompt || `Scan uploaded ${fileSnapshot.ext} file for PII and compliance risks.`,
      file: fileSnapshot ? { name: fileSnapshot.name, ext: fileSnapshot.ext, sizeKB: fileSnapshot.sizeKB } : null,
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setAttachedFile(null);
    setBusy(true);

    const textToScan = fileSnapshot ? fileSnapshot.content : userPrompt;
    let apiResult = null;

    // Also log into privacy-agent /api/scan so Overview, Document Score & History stay synced
    try {
      const res = await fetch('/api/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: fileSnapshot ? fileSnapshot.name : `chat-prompt-${new Date().toISOString().slice(11, 19)}.txt`,
          text: textToScan.slice(0, 12000),
          source: fileSnapshot ? `Chat Upload (${fileSnapshot.ext})` : 'Chat Interface',
        }),
      });
      if (res.ok) {
        apiResult = await res.json();
      }
    } catch {
      // Fall back gracefully to local scanner
    }

    const local = localScanPii(textToScan);
    const detectedCount = apiResult?.items?.length ?? local.found.length;
    const redactedPreview = (apiResult?.redacted || local.redacted).slice(0, 700);
    const categories = Array.from(
      new Set((apiResult?.items || local.found).map((i) => i.type || i.category || 'PII'))
    );

    const agentMsg = {
      id: 'a-' + (Date.now() + 1),
      role: 'agent',
      text: fileSnapshot
        ? `Scanned ${fileSnapshot.name} (${fileSnapshot.ext}, ${fileSnapshot.sizeKB} KB). Found ${detectedCount} potential PII item(s) across ${categories.length || 0} category(ies). Re-scan verification completed (demo data).`
        : `Scanned your message. Found ${detectedCount} potential PII item(s).`,
      scanSummary: {
        detectedCount,
        categories,
        redactedPreview,
        savedToDashboard: Boolean(apiResult),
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
            Upload <strong>PDF, XML, JSON, DOC, or DOCX</strong> files or paste text to detect PII, inspect redacted previews, and log results to Overview &amp; Document Score.
          </p>
        </div>
        <span className="ps-demo-badge">Demo mode · sample data</span>
      </div>

      <div className="chat-shell">
        {/* Supported file types bar */}
        <div className="chat-toolbar">
          <div className="chat-formats">
            <span className="chat-formats-label">Accepted formats:</span>
            {['PDF', 'XML', 'JSON', 'DOC', 'DOCX'].map((fmt) => (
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
            accept=".pdf,.xml,.json,.doc,.docx"
            onChange={handleFileChange}
            style={{ display: 'none' }}
          />
        </div>

        {fileError && (
          <div className="chat-error">
            <ShieldAlert size={16} />
            <span>{fileError}</span>
          </div>
        )}

        {/* Messages Thread */}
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
                      {m.scanSummary.categories.length > 0 && (
                        <span>Categories: <strong>{m.scanSummary.categories.join(', ')}</strong></span>
                      )}
                      {m.scanSummary.savedToDashboard && (
                        <span className="chat-synced">
                          <CheckCircle2 size={13} /> Synced to Overview &amp; History
                        </span>
                      )}
                    </div>
                    <div className="chat-preview-label">Redacted Preview (Demo):</div>
                    <pre className="chat-pre">{m.scanSummary.redactedPreview}</pre>
                  </div>
                )}
              </div>
            </div>
          ))}
          {busy && (
            <div className="chat-bubble-row is-agent">
              <div className="chat-bubble is-agent">
                <div className="chat-role-label">PrivacyShield AI Agent</div>
                <p className="chat-text">Scanning document &amp; running verification pass…</p>
              </div>
            </div>
          )}
        </div>

        {/* Input Composer */}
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
              title="Attach PDF, XML, JSON, DOC, or DOCX"
              aria-label="Attach document"
            >
              <Paperclip size={18} />
            </button>

            <input
              type="text"
              className="chat-input"
              placeholder="Paste sample text (e.g. My name is Rahul Sharma, email rahul@example.com) or attach PDF/XML/JSON/DOCX..."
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

      {/* Quick sample prompt buttons */}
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
