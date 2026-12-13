import { load } from '../../../lib/pipeline.js';
import { TYPES } from '../../../lib/detect.js';

export const dynamic = 'force-dynamic';

// Same saved scan as the review table. Do not send text, hashes or raw findings.
export function GET() {
  const { documents } = load();
  const summaries = documents.map((doc) => {
    const counts = {};
    for (const finding of doc.findings) {
      const label = TYPES[finding.type];
      if (label) counts[label] = (counts[label] ?? 0) + 1;
    }
    return {
      id: doc.id,
      name: doc.name,
      sample: doc.sample,
      createdAt: doc.createdAt,
      risk: doc.risk,
      score: doc.score,
      why: doc.why,
      action: doc.action,
      pii: doc.types.map((type) => TYPES[type]),
      counts,
      mentions: doc.findings.length,
      remaining: doc.remaining ?? 0,
      review: Boolean(doc.review),
      // The pipeline intentionally does not store the original text.
      words: doc.redacted?.match(/\S+/g)?.length ?? 0,
    };
  });
  return Response.json(
    {
      sample: summaries.some((doc) => doc.sample),
      documents: summaries.sort((a, b) => b.score - a.score),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
