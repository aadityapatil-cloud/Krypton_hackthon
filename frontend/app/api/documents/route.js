import { load } from '../../../lib/pipeline.js';
import { TYPES } from '../../../lib/detect.js';

export const dynamic = 'force-dynamic';

export async function GET() {
  const { documents } = load();
  return Response.json({
    sample: documents.some((d) => d.sample),
    documents: documents
      .map(({ findings, redacted, types, ...d }) => ({ ...d, pii: types.map((t) => TYPES[t]) }))
      .sort((a, b) => b.score - a.score),
  });
}
