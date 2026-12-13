import { load } from '../../../lib/pipeline.js';
import { chainValid } from '../../../lib/store.js';

export const dynamic = 'force-dynamic';

export async function GET() {
  const { audit, documents } = load();
  return Response.json({
    sample: documents.some((d) => d.sample),
    valid: chainValid(audit),
    events: audit.map(({ hash, prev, ...e }) => e).reverse(),
  });
}
