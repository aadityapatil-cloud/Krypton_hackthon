import { getBackendBaseUrl } from '../../../lib/backend.js';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  const body = await request.json().catch(() => null);
  if (!body?.name || !body?.content_base64) {
    return Response.json({ error: 'Missing file name or file data.' }, { status: 400 });
  }

  try {
    const res = await fetch(`${getBackendBaseUrl()}/api/extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: String(body.name).slice(0, 255),
        content_base64: body.content_base64,
      }),
      signal: AbortSignal.timeout(30000),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return Response.json(
        { error: data.detail || data.error || `Extraction failed (${res.status})` },
        { status: res.status },
      );
    }
    return Response.json({ name: data.name, ext: data.ext, text: data.text });
  } catch {
    return Response.json(
      { error: 'Document extraction service is unreachable. Ensure the FastAPI backend is running.' },
      { status: 502 },
    );
  }
}
