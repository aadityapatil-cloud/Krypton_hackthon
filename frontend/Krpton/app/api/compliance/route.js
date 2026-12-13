import { load } from '../../../lib/pipeline.js';
import { chainValid, RETENTION_DAYS } from '../../../lib/store.js';

export const dynamic = 'force-dynamic';

export async function GET() {
  const { documents, audit } = load();
  const clean = documents.filter((d) => d.remaining === 0 && !d.review).length;
  const old = documents.filter((d) => Date.now() - Date.parse(d.createdAt) > RETENTION_DAYS * 864e5).length;
  const valid = chainValid(audit);
  return Response.json({
    sample: documents.some((d) => d.sample),
    chain: { valid, entries: audit.length },
    obligations: [
      { name: 'Notice and consent', evidence: 'Consent records are not connected to this app', status: 'GAP' },
      { name: 'Security safeguards', evidence: clean + ' of ' + documents.length + ' documents redacted and passed re-scan', status: documents.length && clean === documents.length ? 'MET' : 'ACTION' },
      { name: 'Breach reporting readiness', evidence: valid ? 'Hash-chained audit log, verified just now' : 'Audit log failed verification', status: valid ? 'MET' : 'GAP' },
      { name: 'Erase when purpose is served', evidence: old + ' documents older than ' + RETENTION_DAYS + ' days', status: old ? 'ACTION' : 'MET' },
    ],
  });
}
