import { load } from '../../../lib/pipeline.js';
import { hashValue, log, write } from '../../../lib/store.js';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  const { query, erase } = await request.json().catch(() => ({}));
  if (!String(query || '').trim()) return Response.json({ error: 'Enter a full name, email or phone number.' }, { status: 400 });

  const db = load();
  const hash = hashValue(query);
  const matches = [];
  for (const doc of db.documents) {
    const hits = doc.findings.filter((f) => f.hash === hash);
    if (!hits.length) continue;
    matches.push({ name: doc.name, source: doc.source, count: hits.length });
    if (!erase) continue;
    // Replace from the end so earlier positions stay correct.
    for (const f of [...doc.findings].sort((a, b) => b.at - a.at)) {
      if (f.hash !== hash) continue;
      doc.redacted = doc.redacted.slice(0, f.at) + '[ERASED]' + doc.redacted.slice(f.at + f.replacement.length);
      const shift = 8 - f.replacement.length;
      doc.findings.forEach((o) => { if (o.at > f.at) o.at += shift; });
      doc.findings.splice(doc.findings.indexOf(f), 1);
    }
  }
  const items = matches.reduce((s, m) => s + m.count, 0);
  // The searched value is deliberately not logged.
  log(db, 'request', erase ? 'Data erased for a request' : 'Data request search',
    items + ' items in ' + matches.length + ' documents' + (erase ? ' erased from this app' : ' found'), 'DONE');
  write(db);
  return Response.json({ items, matches, erased: !!erase });
}
