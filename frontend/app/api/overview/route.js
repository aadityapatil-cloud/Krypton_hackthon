import { load } from '../../../lib/pipeline.js';
import { TYPES } from '../../../lib/detect.js';

export const dynamic = 'force-dynamic';

export async function GET() {
  const { documents } = load();
  const byType = {};
  const byRisk = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
  for (const d of documents) {
    byRisk[d.risk]++;
    for (const f of d.findings) byType[f.type] = (byType[f.type] || 0) + 1;
  }
  return Response.json({
    sample: documents.some((d) => d.sample),
    totals: {
      documents: documents.length,
      items: documents.reduce((s, d) => s + d.findings.length, 0),
      review: documents.filter((d) => d.review).length,
      critical: byRisk.CRITICAL,
    },
    byType: Object.entries(byType).map(([t, count]) => ({ label: TYPES[t], count })).sort((a, b) => b.count - a.count),
    byRisk,
    activity: [...documents].reverse().slice(0, 6).map((d) => ({
      id: d.id, time: d.createdAt, name: d.name, action: d.action,
      found: d.types.map((t) => TYPES[t]).join(', ') || 'Nothing',
      status: d.review ? 'REVIEW' : d.risk,
    })),
  });
}
