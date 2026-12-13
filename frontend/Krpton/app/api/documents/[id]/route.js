import { load } from '../../../../lib/pipeline.js';
import { log, write } from '../../../../lib/store.js';

export const dynamic = 'force-dynamic';

export async function GET(_request, { params }) {
  const { id } = await params;
  const doc = load().documents.find((d) => d.id === id);
  if (!doc) return Response.json({ error: 'Document not found' }, { status: 404 });
  return Response.json({ name: doc.name, redacted: doc.redacted, review: doc.review, remaining: doc.remaining });
}

// Mark a document as checked by a person.
export async function PATCH(_request, { params }) {
  const { id } = await params;
  const db = load();
  const doc = db.documents.find((d) => d.id === id);
  if (!doc) return Response.json({ error: 'Document not found' }, { status: 404 });
  doc.review = false;
  doc.action = doc.action.replace(', in review', ', reviewed');
  log(db, 'scan', 'Human review completed', doc.name + ': approved', 'OK');
  write(db);
  return Response.json({ ok: true });
}
