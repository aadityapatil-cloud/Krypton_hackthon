import { addSamples } from '../../../lib/pipeline.js';
import { read, write } from '../../../lib/store.js';

export const dynamic = 'force-dynamic';

export async function POST() {
  const db = read();
  if (!db.documents.some((d) => d.sample)) addSamples(db);
  write(db);
  return Response.json({ ok: true });
}

export async function DELETE() {
  write({ documents: [], audit: [], settings: read().settings });
  return Response.json({ ok: true });
}
