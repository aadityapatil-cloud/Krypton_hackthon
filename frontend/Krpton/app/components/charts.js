const COLORS = { CRITICAL: '#b42318', HIGH: '#b54708', MEDIUM: '#1d4ed8', LOW: '#107c5a' };

export function BarList({ rows }) {
  if (!rows.length) return <p className="muted">No PII found yet.</p>;
  const max = Math.max(...rows.map((r) => r.count));
  return (
    <ul className="bars">
      {rows.map((r) => (
        <li key={r.label} title={`${r.label}: ${r.count}`}>
          <span>{r.label}</span>
          <div><i style={{ width: `${(r.count / max) * 85}%` }} /><b>{r.count.toLocaleString('en-IN')}</b></div>
        </li>
      ))}
    </ul>
  );
}

export function Donut({ byRisk }) {
  const total = Object.values(byRisk).reduce((a, b) => a + b, 0);
  const R = 46, C = 2 * Math.PI * R;
  let offset = 0;
  return (
    <>
      <svg viewBox="0 0 120 120" className="donut" role="img" aria-label={`${total} documents by risk`}>
        <circle cx="60" cy="60" r={R} fill="none" stroke="#e8ebef" strokeWidth="13" />
        {Object.entries(byRisk).filter(([, n]) => n).map(([risk, n]) => {
          const length = (n / total) * C;
          const slice = (
            <circle key={risk} cx="60" cy="60" r={R} fill="none" stroke={COLORS[risk]} strokeWidth="13"
              strokeDasharray={`${Math.max(length - 1.5, 1)} ${C}`} strokeDashoffset={-offset} transform="rotate(-90 60 60)">
              <title>{`${risk}: ${n}`}</title>
            </circle>
          );
          offset += length;
          return slice;
        })}
        <text x="60" y="60" textAnchor="middle" className="donut-n">{total}</text>
        <text x="60" y="73" textAnchor="middle" className="donut-l">documents</text>
      </svg>
      <ul className="legend">
        {Object.entries(byRisk).map(([risk, n]) => (
          <li key={risk}><span className={'badge ' + risk}>{risk}</span> {n}</li>
        ))}
      </ul>
    </>
  );
}
