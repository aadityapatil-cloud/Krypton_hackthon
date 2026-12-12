import { load } from '../../../lib/pipeline.js';
import { log, write } from '../../../lib/store.js';

export const dynamic = 'force-dynamic';

// Quote every cell and neutralise spreadsheet formulas.
const cell = (v) => '"' + String(v).replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""') + '"';

export async function POST() {
  const db = load();
  const rows = [['Scan ID', 'Document', 'Scanned at', 'Source', 'Score', 'Risk', 'PII types', 'Items', 'Action', 'Remaining after re-scan', 'Needs review'],
    ...db.documents.map((d) => [d.id, d.name, d.createdAt, d.source, d.score, d.risk, d.types.join(' '), d.findings.length, d.action, d.remaining, d.review ? 'yes' : 'no'])];
  log(db, 'report', 'Report exported', db.documents.length + ' documents saved as CSV', 'DONE');
  write(db);
  return new Response(rows.map((r) => r.map(cell).join(',')).join('\n'), {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="privacy-report.csv"' },
  });
}
