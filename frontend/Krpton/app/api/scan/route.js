import { scan } from '../../../lib/pipeline.js';
import { TYPES } from '../../../lib/detect.js';
import {
  DocumentExtractionError,
  extractTextFromBuffer,
  MAX_UPLOAD_BYTES,
  sanitizeFilename,
} from '../../../lib/extractDocument.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const LIMIT = 500_000;

export async function POST(request) {
  const contentType = String(request.headers.get('content-type') || '').toLowerCase();
  const cleanSource = (v, fallback) =>
    String(v || '')
      .replace(/[\x00-\x1f\x7f]/g, '')
      .trim()
      .slice(0, 80) || fallback;

  let text = '';
  let name = 'pasted_text.txt';
  let source = 'manual-upload';

  if (contentType.includes('multipart/form-data')) {
    let formData;
    try {
      formData = await request.formData();
    } catch {
      return Response.json({ error: 'Invalid multipart form data.' }, { status: 400 });
    }

    const file = formData.get('file');
    if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') {
      return Response.json({ error: 'Please upload a valid document file.' }, { status: 400 });
    }

    if (typeof file.size === 'number' && file.size > MAX_UPLOAD_BYTES) {
      return Response.json({ error: 'File is too large (limit 10 MB).' }, { status: 413 });
    }

    try {
      const arrayBuf = await file.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      const extracted = await extractTextFromBuffer({
        buffer,
        filename: file.name || 'uploaded_document',
        mimeType: file.type || '',
      });
      text = extracted.text;
      name = extracted.name;
      source = cleanSource(formData.get('source'), `Upload (${extracted.ext.toUpperCase()})`);
    } catch (err) {
      if (err instanceof DocumentExtractionError) {
        return Response.json({ error: err.message }, { status: err.status });
      }
      return Response.json({ error: 'Document extraction failed.' }, { status: 400 });
    }
  } else {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return Response.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }
    text = typeof body.text === 'string' ? body.text.replace(/\r\n/g, '\n') : '';
    if (!text.trim()) {
      return Response.json({ error: 'Add some text or choose a file.' }, { status: 400 });
    }
    name = sanitizeFilename(body.name, 'pasted_text.txt');
    source = cleanSource(body.source, 'manual-upload');
  }

  if (!text.trim()) {
    return Response.json({ error: 'Document contains no readable text.' }, { status: 400 });
  }
  if (text.length > LIMIT) {
    return Response.json({ error: 'File is too large (limit 500,000 characters).' }, { status: 413 });
  }

  try {
    const { doc, findings, verification } = await scan({ text, name, source });
    return Response.json({
      id: doc.id,
      score: doc.score,
      risk: doc.risk,
      why: doc.why,
      action: doc.action,
      remaining: doc.remaining,
      verification,
      original: text,
      redacted: doc.redacted,
      findings: findings.map((f) => ({
        type: f.type,
        label: TYPES[f.type],
        replacement: f.replacement,
        start: f.start,
        end: f.end,
        value: f.value,
        method: f.method,
      })),
    });
  } catch (error) {
    console.error('scan_failed', error?.name || 'Error');
    return Response.json({ error: 'Scan failed. Nothing was saved.' }, { status: 502 });
  }
}
