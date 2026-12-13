'use client';
import { useCallback, useEffect, useState } from 'react';

export async function api(url, options) {
  const res = await fetch(url, { cache: 'no-store', ...options, headers: options?.body ? { 'content-type': 'application/json' } : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed (' + res.status + ')');
  return data;
}

// Fetches on load and again every 5 seconds, so new scans appear by themselves.
export function useApi(url) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const reload = useCallback(() => api(url).then((d) => { setData(d); setError(''); }, (e) => setError(e.message)), [url]);
  useEffect(() => {
    reload();
    const timer = setInterval(reload, 5000);
    return () => clearInterval(timer);
  }, [reload]);
  return { data, error, reload };
}

export function Page({ title, subtitle, data, error, children }) {
  return (
    <>
      <header>
        <div><h1>{title}</h1><p className="muted">{subtitle}</p></div>
        {data && <span className="pill">{data.sample ? 'Includes sample data' : 'Your data'}</span>}
      </header>
      {error && <p className="error" role="alert">{error}</p>}
      {data ? children : !error && <p className="muted">Loading…</p>}
    </>
  );
}

export const Badge = ({ value }) => <span className={'badge ' + value}>{value}</span>;
export const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
