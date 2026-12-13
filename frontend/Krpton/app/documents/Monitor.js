'use client';

import { useEffect, useState } from 'react';
import { Activity, Download, Sun, Moon, Files, Tags, ShieldCheck, ChartColumn, List } from 'lucide-react';
import s from './Monitor.module.css';

const colors = {
  Person: '#689ffc',
  Email: '#ba98ff',
  Address: '#46d9b5',
  Phone: '#ffb355',
  Username: '#f87faf',
  'Personal URL': '#4ed6f6',
  Location: '#a4dd72',
  Aadhaar: '#ff846e',
  PAN: '#ede269',
  Card: '#db89ff',
  'Bank account': '#78cced',
};
const bands = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const fmt = (n) => n.toLocaleString('en-US');
const sum = (a) => a.reduce((n, x) => n + x, 0);
const pct = (a, b) => (b ? ((100 * a) / b).toFixed(1) + '%' : '—');
const title = (b) => b[0] + b.slice(1).toLowerCase();
const groupByRisk = (docs) => bands.map((b) => docs.filter((d) => d.risk === b));

function exportSummary(rows, types) {
  const data = [['PII type', 'Mentions', 'Documents with type', 'Selected documents']];
  for (const t of types) data.push([t.name, t.mentions, t.docs, rows.length]);
  const url = URL.createObjectURL(
    new Blob([data.map((row) => row.join(',')).join('\r\n')], { type: 'text/csv' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = 'document-score-summary.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Metrics({ rows }) {
  const metrics = (docs) => {
    const n = docs.length,
      count = sum(docs.map((d) => d.mentions));
    return [n, count, n ? (100 * docs.filter((d) => d.mentions).length) / n : 0, n ? count / n : 0];
  };
  const values = metrics(rows),
    breakdown = groupByRisk(rows).map(metrics);
  const display = (v, i) => (i === 2 ? v.toFixed(1) + '%' : i === 3 ? v.toFixed(2) : fmt(v));
  return (
    <div className={s.metrics}>
      {[
        ['Documents', Files, '#679fff'],
        ['PII mentions', Tags, '#b598ff'],
        ['PII coverage', ShieldCheck, '#46d9b5'],
        ['Avg. per document', ChartColumn, '#ffb355'],
      ].map(([name, Icon, color], i) => {
        const max = i === 2 ? 100 : Math.max(1, ...breakdown.map((m) => m[i]));
        return (
          <article className={s.metric} key={name} style={{ '--tone': color }}>
            <div>
              <Icon size={16} />
              {name}
            </div>
            <strong>{!rows.length && i > 1 ? '—' : display(values[i], i)}</strong>
            <span className={s.mini}>
              {breakdown.map((m, j) => (
                <i
                  key={j}
                  title={title(bands[j]) + ' · ' + name + ' · ' + (!m[0] && i > 1 ? '—' : display(m[i], i))}
                  style={{ height: Math.max(3, (100 * m[i]) / max) + '%', opacity: m[i] ? 1 : 0.18 }}
                />
              ))}
            </span>
          </article>
        );
      })}
    </div>
  );
}

function Scatter({ rows }) {
  const [axis, setAxis] = useState('words'),
    [metric, setMetric] = useState('mentions');
  const [trend, setTrend] = useState(true),
    [active, setActive] = useState('');
  const measures = {
    mentions: 'PII mentions',
    density: 'Mentions per 100 words',
    types: 'Distinct PII types',
  };
  const axes = { words: 'Redacted word count', score: 'Risk score' };
  const points = new Map();
  for (const d of rows) {
    if (metric === 'density' && !d.words) continue;
    const x = d[axis],
      y =
        metric === 'mentions' ? d.mentions : metric === 'types' ? d.pii.length : (100 * d.mentions) / d.words;
    const key = x + ':' + y;
    if (!points.has(key)) points.set(key, { x, y, key, n: 0 });
    points.get(key).n++;
  }
  const list = [...points.values()];
  const n = sum(list.map((p) => p.n));
  const meanX = sum(list.map((p) => p.x * p.n)) / n,
    meanY = sum(list.map((p) => p.y * p.n)) / n;
  const xx = sum(list.map((p) => p.n * (p.x - meanX) ** 2)),
    yy = sum(list.map((p) => p.n * (p.y - meanY) ** 2));
  const xy = sum(list.map((p) => p.n * (p.x - meanX) * (p.y - meanY)));
  const extent = (field, initial, op) => list.reduce((a, p) => op(a, p[field]), initial);
  const x1 = extent('x', Infinity, Math.min),
    x2 = extent('x', 0, Math.max);
  function scale(v) {
    const step = Math.max(1, v / 5),
      magnitude = 10 ** Math.floor(Math.log10(step));
    return (
      5 *
      magnitude *
      [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(
        (k) => k * magnitude >= step && Number.isInteger(k * magnitude),
      )
    );
  }
  const xMax = axis === 'score' ? 100 : scale(x2),
    yMax = scale(extent('y', 0, Math.max));
  const px = (x) => (100 * x) / xMax,
    py = (y) => 100 * (1 - y / yMax);
  const fit = (x) => py(meanY + (xy / xx) * (x - meanX));
  const describe = (p) =>
    fmt(p.n) +
    (p.n === 1 ? ' document' : ' documents') +
    ' · ' +
    axes[axis] +
    ' ' +
    fmt(p.x) +
    ' · ' +
    measures[metric] +
    ' ' +
    fmt(Number(p.y.toFixed(2)));
  const focused = points.get(active);
  return (
    <article className={s.card}>
      <div className={s.row}>
        <h2>Document scatter plot</h2>
        <div className={s.tools}>
          <label>
            X{' '}
            <select
              aria-label="X axis"
              value={axis}
              onChange={(e) => {
                setAxis(e.target.value);
                setActive('');
              }}
            >
              {Object.entries(axes).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            Y{' '}
            <select
              aria-label="Y axis"
              value={metric}
              onChange={(e) => {
                setMetric(e.target.value);
                setActive('');
              }}
            >
              {Object.entries(measures).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            <input type="checkbox" checked={trend} onChange={(e) => setTrend(e.target.checked)} /> Trend line
          </label>
        </div>
      </div>
      <p>Each dot represents one or more scans. Word counts use the redacted copy.</p>
      {n ? (
        <div className={s.plot}>
          <b className={s.yTitle}>{measures[metric]}</b>
          <b className={s.xTitle}>{axes[axis]}</b>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i}>
              <span className={s.xtick} style={{ left: i * 20 + '%' }}>
                {fmt((xMax * i) / 5)}
              </span>
              <span className={s.ytick} style={{ bottom: i * 20 + '%' }}>
                {fmt((yMax * i) / 5)}
              </span>
            </div>
          ))}
          {trend && xx > 0 && (
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <line
                x1={px(x1)}
                x2={px(x2)}
                y1={fit(x1)}
                y2={fit(x2)}
                stroke="#ffa94c"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          )}
          {list.map((p) => (
            <button
              type="button"
              key={p.key}
              className={s.dot}
              onFocus={() => setActive(p.key)}
              onMouseEnter={() => setActive(p.key)}
              onClick={() => setActive(p.key)}
              title={describe(p)}
              aria-label={describe(p)}
              style={{ left: px(p.x) + '%', top: py(p.y) + '%', width: Math.min(25, 8 + 3 * Math.sqrt(p.n)) }}
            />
          ))}
        </div>
      ) : (
        <p>No word counts available for this selection.</p>
      )}
      <div className={s.row}>
        <small>{focused ? describe(focused) : 'Hover or tap a dot for values.'}</small>
        <small>
          {fmt(n)} plotted · Pearson r = {xx && yy ? (xy / Math.sqrt(xx * yy)).toFixed(2) : '—'}
        </small>
      </div>
    </article>
  );
}

function Histogram({ rows }) {
  const [selected, setSelected] = useState(null);
  const max = rows.reduce((m, d) => Math.max(m, d.mentions), 0);
  const bins = Array(Math.min(15, Math.max(max, 5)) + 1).fill(0);
  rows.forEach((d) => bins[Math.min(15, d.mentions)]++);
  const label = (i) => (i === 15 ? '15+' : i);
  const peak = Math.max(...bins);
  const i = selected != null && selected < bins.length ? selected : bins.indexOf(peak);
  return (
    <article className={s.card}>
      <div className={s.row}>
        <h2>Mentions per document</h2>
        <small>
          {label(i)} mentions · {fmt(bins[i])} documents ({pct(bins[i], rows.length)})
        </small>
      </div>
      <div className={s.hist}>
        {bins.map((v, j) => (
          <button
            key={j}
            aria-label={label(j) + ' mentions, ' + v + ' documents'}
            onClick={() => setSelected(j)}
            onMouseEnter={() => setSelected(j)}
            onFocus={() => setSelected(j)}
            style={{ height: Math.max(1, (v / peak) * 100) + '%' }}
          >
            <b>{fmt(v)}</b>
            <span>{label(j)}</span>
          </button>
        ))}
      </div>
    </article>
  );
}

export default function Monitor({
  docs,
  base,
  rows,
  scope,
  kind,
  filter,
  chooseScope,
  chooseKind,
  chooseRisk,
}) {
  const [light, setLight] = useState(false),
    [byDoc, setByDoc] = useState(false);
  const [hint, setHint] = useState('');
  useEffect(() => {
    try {
      setLight(localStorage.getItem('document-theme') === 'light');
    } catch {}
  }, []);
  function toggleTheme() {
    setLight(!light);
    try {
      localStorage.setItem('document-theme', light ? 'dark' : 'light');
    } catch {}
  }
  const key = byDoc ? 'docs' : 'mentions';
  const types = [...new Set(base.flatMap((d) => d.pii))]
    .map((name) => ({
      name,
      mentions: sum(rows.map((d) => d.counts[name] || 0)),
      docs: rows.filter((d) => d.counts[name]).length,
    }))
    .sort((a, b) => b[key] - a[key] || a.name.localeCompare(b.name));
  const groups = groupByRisk(base),
    peak = types[0]?.[key] || 1;
  const latest = [...docs].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const ThemeIcon = light ? Moon : Sun;
  return (
    <section className={s.monitor} data-theme={light ? 'light' : 'dark'} aria-label="PII monitoring">
      <div className={s.row}>
        <div className={s.title}>
          <Activity size={21} />
          <h2>PII monitoring</h2>
        </div>
        <div className={s.tools}>
          <a href="#document-list">
            <List size={15} /> Scores
          </a>
          <button title="Change dashboard theme" aria-label="Change dashboard theme" onClick={toggleTheme}>
            <ThemeIcon size={16} />
          </button>
          <button
            className={s.export}
            onClick={() => exportSummary(rows, types)}
            disabled={!types.length || !rows.length}
          >
            <Download size={15} />
            Export CSV
          </button>
        </div>
      </div>
      <div className={s.row}>
        <div className={s.tools}>
          <select aria-label="Document scope" value={scope} onChange={(e) => chooseScope(e.target.value)}>
            <option value="all">All scans ({docs.length})</option>
            <option value="uploads">My scans ({docs.filter((d) => !d.sample).length})</option>
            <option value="samples">Samples only</option>
            <optgroup label="Individual scans · newest first">
              {latest.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.sample ? 'Sample · ' : ''}
                  {d.name} · {d.id}
                </option>
              ))}
            </optgroup>
          </select>
          <select value={filter} aria-label="Risk level" onChange={(e) => chooseRisk(e.target.value)}>
            <option value="All">All risks</option>
            {bands.map((b) => (
              <option key={b} value={b}>
                {title(b)}
              </option>
            ))}
          </select>
          <select value={kind} aria-label="Contains PII type" onChange={(e) => chooseKind(e.target.value)}>
            <option value="">All PII types</option>
            {types.map((t) => (
              <option key={t.name} value={t.name}>
                Has {t.name}
              </option>
            ))}
          </select>
          {(kind || filter !== 'All' || scope !== 'all') && (
            <button onClick={() => chooseScope('all')}>Reset</button>
          )}
        </div>
        <small>{rows.some((d) => d.sample) ? 'Includes samples · ' : ''}Refreshes every 5s</small>
      </div>
      <Metrics rows={rows} />
      {base.length > 0 && types.length > 0 && (
        <div className={s.duo}>
          <article className={s.card}>
            <div className={s.row}>
              <h2>PII by type</h2>
              <div className={s.switcher}>
                {['Mentions', 'Documents'].map((label, i) => (
                  <button
                    key={label}
                    aria-pressed={byDoc === Boolean(i)}
                    onClick={() => setByDoc(Boolean(i))}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <p>
              {byDoc ? 'One count per document for each type.' : 'All findings, including repeated mentions.'}
            </p>
            <div className={s.bars}>
              {types.map((t) => (
                <button
                  key={t.name}
                  className={s.bar}
                  style={{ '--tone': colors[t.name] }}
                  onClick={() => chooseKind(kind === t.name ? '' : t.name)}
                  aria-pressed={kind === t.name}
                >
                  <span>{t.name}</span>
                  <i>
                    <b style={{ width: (100 * t[key]) / peak + '%' }} />
                  </i>
                  <strong>{fmt(t[key])}</strong>
                </button>
              ))}
            </div>
            <small>
              {kind
                ? 'Showing all findings in scans containing ' + kind + '.'
                : 'Select a bar to filter the scores and charts.'}
            </small>
          </article>
          <article className={s.card}>
            <h2>PII density by risk</h2>
            <p>Share of scans containing each type, across the full document selection.</p>
            <div className={s.matrix}>
              <span />
              {bands.map((b) => (
                <button
                  key={b}
                  aria-pressed={filter === b}
                  onClick={() => chooseRisk(filter === b ? 'All' : b)}
                >
                  {title(b)}
                </button>
              ))}
              {types.map(({ name }) => (
                <div className={s.matrixRow} key={name}>
                  <span style={{ '--tone': colors[name] }}>{name}</span>
                  {groups.map((group, i) => {
                    const count = group.filter((d) => d.counts[name]).length,
                      f = count / group.length,
                      b = bands[i];
                    const text = title(b) + ' · ' + name + ' in ' + count + ' of ' + group.length + ' scans';
                    return (
                      <button
                        key={b}
                        disabled={!group.length}
                        title={text}
                        aria-label={text}
                        onMouseEnter={() => setHint(text)}
                        onFocus={() => setHint(text)}
                        onMouseLeave={() => setHint('')}
                        onBlur={() => setHint('')}
                        onClick={() => {
                          chooseRisk(b);
                          chooseKind(name);
                        }}
                        style={
                          group.length
                            ? {
                                background: 'color-mix(in srgb, var(--high) ' + 100 * f + '%, var(--track))',
                                color: (light ? f > 0.8 : f < 0.44) ? '#fff' : '#04151c',
                              }
                            : {}
                        }
                      >
                        {group.length
                          ? (f > 0 && f < 0.005 ? '<1' : f > 0.995 && f < 1 ? '>99' : Math.round(100 * f)) +
                            '%'
                          : '—'}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
            <div className={s.row}>
              <small>{hint || 'Select a cell to filter by risk and type.'}</small>
              <small className={s.legend}>
                0% <i /> 100%
              </small>
            </div>
          </article>
        </div>
      )}
      {!rows.length ? (
        <div className={s.card}>
          No scans match this selection. Reset filters or scan a document in <a href="/sources">Sources</a>.
        </div>
      ) : (
        <>
          {!types.length && <div className={s.card}>No PII findings in the selected scans.</div>}
          <Scatter rows={rows} />
          <Histogram rows={rows} />
        </>
      )}
      <details>
        <summary>How to read these charts</summary>
        <p>
          Coverage is the percentage of scans with a finding. Mini bars show low, medium, high and critical
          risk from left to right. The heatmap compares all risk bands in the selected document scope. Other
          charts and the table follow the risk and type filters.
        </p>
        <p>
          Mentions count every saved finding. Risk scores use the original scoring rules. Words are
          whitespace-separated parts of the saved redacted text. Density excludes empty copies. The orange
          line is a linear fit when X varies. Correlation requires variation in both axes.
        </p>
      </details>
    </section>
  );
}
