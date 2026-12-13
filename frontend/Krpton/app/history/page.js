'use client';
import { useState } from 'react';
import { Badge, Page, time, useApi } from '../components/ui';

const TABS = [['all', 'All'], ['scan', 'Scans'], ['alert', 'Risk alerts'], ['request', 'Data requests'], ['report', 'Reports'], ['policy', 'Policy']];

function dayLabel(iso) {
  const day = new Date(iso);
  const diff = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 864e5);
  const date = day.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return diff === 0 ? 'Today, ' + date : diff === 1 ? 'Yesterday, ' + date : date;
}

export default function History() {
  const { data, error, reload } = useApi('/api/history');
  const [tab, setTab] = useState('all');
  const events = data?.events.filter((e) => tab === 'all' || e.category === tab) || [];
  const today = data?.events.filter((e) => new Date(e.time).toDateString() === new Date().toDateString()) || [];

  async function exportCsv() {
    const res = await fetch('/api/report', { method: 'POST' });
    if (!res.ok) return alert('Export failed');
    const url = URL.createObjectURL(await res.blob());
    Object.assign(document.createElement('a'), { href: url, download: 'privacy-report.csv' }).click();
    URL.revokeObjectURL(url);
    reload();
  }

  return (
    <Page title="Agent history" subtitle="Every task the agent has done, newest first" data={data} error={error}>
      {data && (
        <div className="split wide">
          <section className="card">
            <div className="filters">{TABS.map(([id, label]) => <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>)}</div>
            <ol className="timeline">
              {events.map((e, i) => (
                <li key={i}>
                  {(!i || dayLabel(events[i - 1].time) !== dayLabel(e.time)) && <h3>{dayLabel(e.time)}</h3>}
                  <div>
                    <time>{time(e.time)}</time>
                    <p><b>{e.title}</b> <Badge value={e.status} /><br /><span className="muted">{e.detail}</span></p>
                  </div>
                </li>
              ))}
            </ol>
            {!events.length && <p className="muted">Nothing here yet.</p>}
          </section>
          <aside className="card">
            <h2>Today at a glance</h2>
            {[['Tasks completed', today.length], ['Documents scanned', today.filter((e) => e.title === 'Scan completed').length], ['Data requests handled', today.filter((e) => e.category === 'request').length]].map(([label, n]) => (
              <div key={label} className="glance"><span className="muted">{label}</span><strong>{n}</strong></div>
            ))}
            <p className="muted">Audit chain: {data.valid ? 'valid' : 'broken'}.</p>
            <button className="primary" onClick={exportCsv}>Export report (CSV)</button>
          </aside>
        </div>
      )}
    </Page>
  );
}
