import { load } from '../../../lib/pipeline.js';
import { log, write } from '../../../lib/store.js';

export const dynamic = 'force-dynamic';

const MODES = { token: 'pseudonymise', mask: 'partial masking', replace: 'full replacement' };

export async function GET() {
  const db = load();
  const sources = {};
  for (const d of db.documents) {
    const s = (sources[d.source] ||= { name: d.source, documents: 0, items: 0, last: d.createdAt });
    s.documents++;
    s.items += d.findings.length;
    if (d.createdAt > s.last) s.last = d.createdAt;
  }
  return Response.json({ mode: db.settings.mode, sources: Object.values(sources), sample: db.documents.some((d) => d.sample) });
}

export async function PUT(request) {
  const { mode } = await request.json().catch(() => ({}));
  if (!Object.hasOwn(MODES, mode)) return Response.json({ error: 'Unknown redaction method' }, { status: 400 });
  const db = load();
  db.settings.mode = mode;
  log(db, 'policy', 'Policy changed', 'Redaction method set to ' + MODES[mode], 'ACTION');
  write(db);
  return Response.json({ ok: true });
}
