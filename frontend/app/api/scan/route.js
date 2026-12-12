import { scan } from '../../../lib/pipeline.js';
import { TYPES } from '../../../lib/detect.js';

export const dynamic = 'force-dynamic';

const LIMIT = 500_000;

export async function POST(request) {
  const body = await request.json().catch(() => null);
  const text = typeof body?.text === 'string' ? body.text.replace(/\r\n/g, '\n') : '';
  if (!text.trim()) return Response.json({ error: 'Add some text or choose a file.' }, { status: 400 });
  if (text.length > LIMIT) return Response.json({ error: 'File is too large (limit 500,000 characters).' }, { status: 413 });
  const clean = (v, fallback) => String(v || '').trim().slice(0, 80) || fallback;

  try {
    const { doc, findings } = await scan({ text, name: clean(body.name, 'pasted_text.txt'), source: clean(body.source, 'manual-upload') });
    return Response.json({
      score: doc.score, risk: doc.risk, why: doc.why, action: doc.action, remaining: doc.remaining,
      original: text, redacted: doc.redacted,
      findings: findings.map((f) => ({ type: f.type, label: TYPES[f.type], start: f.start, end: f.end, value: f.value, method: f.method })),
    });
  } catch (error) {
    console.error(error.message);
    return Response.json({ error: 'Scan failed. Nothing was saved.' }, { status: 502 });
  }
}
