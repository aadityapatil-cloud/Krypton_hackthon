import { randomUUID } from 'node:crypto';
import { load, redactDocumentText } from '../../../lib/pipeline.js';
import { log, write } from '../../../lib/store.js';
import {
  extractFilenameFromDisposition,
  getBackendBaseUrl,
  resolveExportFormat,
} from '../../../lib/backend.js';

export const dynamic = 'force-dynamic';

const MODE_MAP = {
  placeholder: 'placeholder',
  token: 'placeholder',
  replace: 'placeholder',
  mask: 'mask',
  remove: 'remove',
};

export async function GET() {
  const db = load();
  const exportsList = Array.isArray(db.exports) ? [...db.exports].reverse() : [];
  return Response.json({ exports: exportsList, count: exportsList.length });
}

export async function POST(request) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return Response.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const db = load();
  let name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : 'document.txt';
  let text = typeof body.text === 'string' ? body.text : '';
  let alreadyRedacted = Boolean(body.already_redacted);
  let findingsCount = typeof body.findings_count === 'number' ? body.findings_count : undefined;
  let score = typeof body.score === 'number' ? body.score : undefined;
  let riskLevel = typeof body.risk_level === 'string' ? body.risk_level : undefined;

  if (body.documentId) {
    const doc = db.documents.find((d) => d.id === body.documentId);
    if (!doc) {
      return Response.json({ error: 'Document not found.' }, { status: 404 });
    }
    name = doc.name;
    text = doc.redacted || '';
    alreadyRedacted = true;
    findingsCount = Array.isArray(doc.findings) ? doc.findings.length : 0;
    score = doc.score;
    riskLevel = doc.risk;
  }

  if (!text.trim()) {
    return Response.json({ error: 'Cannot export empty content.' }, { status: 400 });
  }

  let resolvedFormat;
  try {
    resolvedFormat = resolveExportFormat(body.format || 'txt', name);
  } catch (err) {
    return Response.json({ error: err.message }, { status: 400 });
  }

  const mode = MODE_MAP[String(body.mode || 'placeholder').toLowerCase()] || 'placeholder';

  if (!alreadyRedacted) {
    const redRes = await redactDocumentText(text, { name });
    text = redRes.redacted;
    alreadyRedacted = true;
    findingsCount = findingsCount ?? redRes.findingsCount;
    score = score ?? redRes.score;
    riskLevel = riskLevel ?? redRes.risk;
  }

  const backendUrl = `${getBackendBaseUrl()}/api/export`;

  let backendRes;
  try {
    backendRes = await fetch(backendUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        text,
        format: resolvedFormat,
        mode,
        model: 'hybrid',
        already_redacted: alreadyRedacted,
        findings_count: findingsCount,
        score,
        risk_level: riskLevel,
      }),
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    return Response.json(
      { error: 'Export service is unreachable. Ensure the FastAPI backend is running.' },
      { status: 502 },
    );
  }

  if (!backendRes.ok) {
    const errBody = await backendRes.json().catch(() => ({}));
    const msg = errBody.detail || errBody.error || `Export failed (${backendRes.status})`;
    return Response.json({ error: msg }, { status: backendRes.status });
  }

  const buf = await backendRes.arrayBuffer();
  const contentType = backendRes.headers.get('content-type') || 'application/octet-stream';
  const disposition = backendRes.headers.get('content-disposition');
  const outFilename =
    backendRes.headers.get('x-privacyshield-filename') ||
    extractFilenameFromDisposition(disposition, `redacted_document.${resolvedFormat}`);
  const outFindings = Number(backendRes.headers.get('x-privacyshield-findings') ?? findingsCount ?? 0);
  const outRemaining = Number(backendRes.headers.get('x-privacyshield-remaining') ?? 0);
  const exportId = backendRes.headers.get('x-privacyshield-export-id') || randomUUID().slice(0, 12);

  // Record privacy-safe export history in db.json (never stores raw PII)
  db.exports = Array.isArray(db.exports) ? db.exports : [];
  const timestamp = new Date().toISOString();
  db.exports.push({
    export_id: exportId,
    filename: outFilename,
    format: resolvedFormat,
    timestamp,
    findings_count: outFindings,
    remaining_flagged: outRemaining,
    status: 'SUCCESS',
  });
  log(
    db,
    'report',
    'Redacted file exported',
    `${outFilename} (${resolvedFormat.toUpperCase()}): ${outFindings} findings, ${outRemaining} remaining`,
    outRemaining > 0 ? 'ACTION' : 'DONE',
    timestamp,
  );
  write(db);

  return new Response(buf, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Disposition': `attachment; filename="${outFilename}"`,
      'X-PrivacyShield-Filename': outFilename,
      'X-PrivacyShield-Findings': String(outFindings),
      'X-PrivacyShield-Remaining': String(outRemaining),
      'X-PrivacyShield-Export-Id': exportId,
      'Cache-Control': 'no-store',
    },
  });
}
