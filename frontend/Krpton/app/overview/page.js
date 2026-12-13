'use client';
import { BarList, Donut } from '../components/charts';
import { Badge, Page, time, useApi } from '../components/ui';

export default function Overview() {
  const { data, error } = useApi('/api/overview');
  const stats = data && [
    ['Documents scanned', data.totals.documents],
    ['PII items found', data.totals.items],
    ['Waiting for human review', data.totals.review],
    ['Critical documents', data.totals.critical],
  ];
  return (
    <Page title="Privacy overview" subtitle="What the agent scanned, found and did across your data sources" data={data} error={error}>
      {data && (
        <>
          <div className="stats">
            {stats.map(([label, n]) => (
              <div className="card" key={label}><span className="muted">{label}</span><strong>{n.toLocaleString('en-IN')}</strong></div>
            ))}
          </div>
          <div className="split">
            <section className="card"><h2>PII found, by type</h2><BarList rows={data.byType} /></section>
            <section className="card"><h2>Documents by risk</h2><Donut byRisk={data.byRisk} /></section>
          </div>
          <section className="card scroll">
            <h2>Agent activity</h2>
            <table>
              <thead><tr><th>Time</th><th>Document</th><th>What the agent found</th><th>Action taken</th><th>Status</th></tr></thead>
              <tbody>
                {data.activity.map((a) => (
                  <tr key={a.id}><td>{time(a.time)}</td><td>{a.name}</td><td>{a.found}</td><td>{a.action}</td><td><Badge value={a.status} /></td></tr>
                ))}
              </tbody>
            </table>
            {!data.activity.length && <p className="muted">Nothing scanned yet. Open Chat Interface or Sources to scan a file.</p>}
          </section>
        </>
      )}
    </Page>
  );
}
