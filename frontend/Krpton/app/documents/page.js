'use client';
import { useState } from 'react';
import { api, Badge, Page, useApi } from '../components/ui';
import ExportControls from '../components/ExportControls';
import { POINTS } from '../../lib/score';
import Monitor from './Monitor';

const FILTERS = ['All', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
const BONUS = [['Name + Location', '+45'], ['Name + Location, live cue', '+10 more'], ['Name + Phone or Email', '+25'], ['Name + Address', '+25']];

export default function Documents() {
  const { data, error, reload } = useApi('/documents/insights');
  const [filter, setFilter] = useState('All');
  const [open, setOpen] = useState(null);
  const [failed, setFailed] = useState('');
  const [scope, setScope] = useState('all');
  const [kind, setKind] = useState('');
  const docs = data?.documents || [];
  const base = docs.filter(d => {
    if (scope === 'all') return true;
    if (scope === 'uploads') return !d.sample;
    if (scope === 'samples') return d.sample;
    return d.id === scope;
  });
  const matching = base.filter(d => !kind || d.pii.includes(kind));
  const rows = matching.filter(d => filter === 'All' || d.risk === filter);
  const change = setter => value => { setOpen(null); setter(value); };
  const chooseScope = value => {
    change(setScope)(value);
    setFilter('All');
    setKind('');
  };

  const act = async (fn) => { try { setFailed(''); await fn(); } catch (e) { setFailed(e.message); } };
  const view = (id) => act(async () => setOpen({ id, ...(await api('/api/documents/' + id)) }));
  const approve = () => act(async () => { await api('/api/documents/' + open.id, { method: 'PATCH' }); setOpen(null); reload(); });

  return (
    <Page title="Document risk scores" subtitle="Every document gets a PII score from 0 to 100, highest risk first" data={data && { sample: rows.some(d => d.sample) }} error={error || failed}>
      <Monitor {...{ docs, base, rows, scope, kind, filter, chooseScope }}
        chooseKind={change(setKind)} chooseRisk={change(setFilter)} />
      <div className="split wide" id="document-list" style={{ scrollMarginTop: 80 }}>
        <section className="card scroll">
          <div className="filters">
            {FILTERS.map((f) => (
              <button key={f} className={filter === f ? 'on' : ''} onClick={() => change(setFilter)(f)}>{f[0] + f.slice(1).toLowerCase()}</button>
            ))}
          </div>
          <table>
            <thead><tr><th>Document</th><th>PII score (0-100)</th><th>Risk</th><th>PII found</th><th>Why</th><th>Action</th><th>Export</th></tr></thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.id}>
                  <td><button className="link" onClick={() => view(d.id)}>{d.name}</button></td>
                  <td><div className="score"><b>{d.score}</b><span><i className={d.risk} style={{ width: d.score + '%' }} /></span></div></td>
                  <td><Badge value={d.risk} /></td>
                  <td>{d.pii.join(', ') || 'None'}</td>
                  <td>{d.why}</td>
                  <td>{d.action}</td>
                  <td>
                    <ExportControls
                      documentId={d.id}
                      name={d.name}
                      remaining={d.remaining ?? 0}
                      compact
                      onReview={() => view(d.id)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <p className="muted">No documents in this group.</p>}
          {open && (
            <div className="preview">
              <h2>{open.name}: redacted copy</h2>
              <pre>{open.redacted}</pre>
              <p className="muted">Re-scan found {open.remaining} remaining items. It uses the same rules, so also read the text yourself.</p>
              <ExportControls
                documentId={open.id}
                name={open.name}
                text={open.redacted}
                alreadyRedacted
                remaining={open.remaining ?? 0}
              />
              <div style={{ marginTop: 10 }}>
                {open.review && <button className="primary" onClick={approve}>Approve after review</button>}{' '}
                <button onClick={() => setOpen(null)}>Close</button>
              </div>
            </div>
          )}
        </section>
        <aside className="card">
          <h2>How the score works</h2>
          <p className="muted">Points per item type found</p>
          <dl>{POINTS.map(([label, , p]) => <div key={label}><dt>{label}</dt><dd>{p}</dd></div>)}</dl>
          <p className="muted">Bonus when found together</p>
          <dl>{BONUS.map(([label, p]) => <div key={label}><dt>{label}</dt><dd>{p}</dd></div>)}</dl>
          <p className="muted">Any Aadhaar, PAN or card sets the score to at least 80. Total is capped at 100.</p>
          <p><Badge value="LOW" /> 0-19 <Badge value="MEDIUM" /> 20-49 <Badge value="HIGH" /> 50-79 <Badge value="CRITICAL" /> 80-100</p>
        </aside>
      </div>
    </Page>
  );
}
