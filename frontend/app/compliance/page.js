'use client';
import { useState } from 'react';
import { api, Badge, Page, useApi } from '../components/ui';

export default function Compliance() {
  const { data, error, reload } = useApi('/api/compliance');
  const [query, setQuery] = useState('');
  const [result, setResult] = useState(null);
  const [failed, setFailed] = useState('');

  async function request(erase) {
    if (erase && !confirm('Erase matches of this value from this app? This cannot be undone.')) return;
    try {
      setFailed('');
      setResult(await api('/api/dsar', { method: 'POST', body: JSON.stringify({ query, erase }) }));
      reload();
    } catch (e) { setFailed(e.message); }
  }

  return (
    <Page title="Compliance and data requests" subtitle="DPDP obligations, erasure requests and proof for auditors" data={data} error={error || failed}>
      {data && (
        <div className="split">
          <section className="card scroll">
            <h2>Obligations mapped to your data (draft aid)</h2>
            <table>
              <thead><tr><th>Obligation</th><th>Evidence from the agent</th><th>Status</th></tr></thead>
              <tbody>{data.obligations.map((o) => <tr key={o.name}><td>{o.name}</td><td>{o.evidence}</td><td><Badge value={o.status} /></td></tr>)}</tbody>
            </table>
            <p className="muted">Mapping assists your DPO; legal interpretation stays with a lawyer.</p>
          </section>
          <div>
            <section className="card">
              <h2>Data subject request (DSAR)</h2>
              <input value={query} onChange={(e) => { setQuery(e.target.value); setResult(null); }} placeholder="Full name, email or phone" aria-label="Value to search" />
              <p>
                <button className="primary" onClick={() => request(false)}>Find all data</button>{' '}
                <button disabled={!result?.items || result.erased} onClick={() => request(true)}>Erase</button>
              </p>
              {result && (
                <>
                  <p>{result.erased ? 'Erased' : 'Found'} {result.items} items in {result.matches.length} documents.</p>
                  <ul>{result.matches.map((m, i) => <li key={i}>{m.name} ({m.source}): {m.count}</li>)}</ul>
                </>
              )}
              <p className="muted">Exact values only. Erase does not delete anything in your original systems.</p>
            </section>
            <section className="card">
              <h2>Audit log integrity</h2>
              <p><Badge value={data.chain.valid ? 'MET' : 'GAP'} /> {data.chain.valid ? 'Chain valid' : 'Chain broken'}</p>
              <p className="muted">{data.chain.entries} entries. Raw personal data is never stored here.</p>
            </section>
          </div>
        </div>
      )}
    </Page>
  );
}
