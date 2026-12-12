'use client';
import { useState } from 'react';
import { api, Badge, Page, time, useApi } from '../components/ui';

function Highlighted({ text, findings }) {
  const parts = [];
  let last = 0;
  findings.forEach((f, i) => {
    parts.push(text.slice(last, f.start), <mark key={i} className={f.type} title={f.label}>{f.value}</mark>);
    last = f.end;
  });
  parts.push(text.slice(last));
  return <pre>{parts}</pre>;
}

export default function Sources() {
  const { data, error, reload } = useApi('/api/settings');
  const [form, setForm] = useState({ name: '', source: '', text: '' });
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');

  const act = async (fn) => {
    setBusy(true); setFailed('');
    try { await fn(); await reload(); } catch (e) { setFailed(e.message); }
    setBusy(false);
  };

  async function pick(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (!/\.(txt|csv)$/i.test(file.name)) return setFailed('Only TXT and CSV files are supported.');
    if (file.size > 500_000) return setFailed('File is larger than 500 KB.');
    setFailed(''); setResult(null);
    const text = (await file.text()).replace(/\r\n/g, '\n');
    setForm((f) => ({ ...f, name: file.name, text }));
  }

  const scan = () => act(async () => setResult(await api('/api/scan', { method: 'POST', body: JSON.stringify(form) })));
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  return (
    <Page title="Sources" subtitle="Add data, scan it and choose how it is redacted" data={data} error={error || failed}>
      {data && (
        <>
          <div className="split">
            <section className="card">
              <h2>New privacy scan</h2>
              <label className="drop">Choose a TXT or CSV file (up to 500 KB)<input type="file" accept=".txt,.csv" onChange={pick} /></label>
              <input value={form.name} onChange={set('name')} placeholder="Document name, e.g. chat.txt" aria-label="Document name" />
              <input value={form.source} onChange={set('source')} placeholder="Source, e.g. support-chats" aria-label="Source" />
              <textarea rows={6} value={form.text} onChange={set('text')} placeholder="Or paste text to scan" aria-label="Text to scan" />
              <button className="primary" disabled={busy || !form.text.trim()} onClick={scan}>{busy ? 'Working…' : 'Start privacy scan'}</button>
            </section>
            <div>
              <section className="card">
                <h2>Redaction method</h2>
                <select value={data.mode} aria-label="Redaction method" onChange={(e) => act(() => api('/api/settings', { method: 'PUT', body: JSON.stringify({ mode: e.target.value }) }))}>
                  <option value="token">Pseudonymise: [PERSON_1]</option>
                  <option value="mask">Partial masking: r****@mail.com</option>
                  <option value="replace">Full replacement: [PERSON]</option>
                </select>
                <p className="muted">Critical and contact-only documents are always masked.</p>
              </section>
              <section className="card">
                <h2>Demo data</h2>
                <button disabled={busy} onClick={() => act(() => api('/api/data', { method: 'POST' }))}>Load samples</button>{' '}
                <button disabled={busy} onClick={() => confirm('Delete all records and history?') && act(async () => { await api('/api/data', { method: 'DELETE' }); setResult(null); })}>Clear all data</button>
              </section>
            </div>
          </div>

          {result && (
            <section className="card">
              <h2>Scan result: score {result.score} <Badge value={result.risk} /></h2>
              <p className="muted">{result.why}. {result.action}. Re-scan found {result.remaining} remaining items.</p>
              <div className="compare">
                <div><h3>Original (not saved)</h3><Highlighted text={result.original} findings={result.findings} /></div>
                <div><h3>Redacted</h3><pre>{result.redacted}</pre></div>
              </div>
              <div className="scroll">
                <table>
                  <thead><tr><th>Detected text</th><th>Category</th><th>Method</th></tr></thead>
                  <tbody>{result.findings.map((f, i) => <tr key={i}><td>{f.value}</td><td>{f.label}</td><td>{f.method}</td></tr>)}</tbody>
                </table>
              </div>
            </section>
          )}

          <section className="card scroll">
            <h2>Connected sources</h2>
            <table>
              <thead><tr><th>Source</th><th>Documents</th><th>PII items</th><th>Last scan</th></tr></thead>
              <tbody>{data.sources.map((s) => <tr key={s.name}><td>{s.name}</td><td>{s.documents}</td><td>{s.items}</td><td>{time(s.last)}</td></tr>)}</tbody>
            </table>
            {!data.sources.length && <p className="muted">No sources yet.</p>}
          </section>
        </>
      )}
    </Page>
  );
}
