export const EXPORT_FORMAT_OPTIONS = [
  { value: 'original', label: 'Original Format' },
  { value: 'txt', label: 'TXT' },
  { value: 'pdf', label: 'PDF' },
  { value: 'docx', label: 'DOCX' },
  { value: 'json', label: 'JSON' },
  { value: 'csv', label: 'CSV' },
  { value: 'xml', label: 'XML' },
];

export function parseDownloadFilename(contentDisposition, fallbackName) {
  if (contentDisposition) {
    const match = /filename="?([^";\r\n]+)"?/i.exec(contentDisposition);
    if (match?.[1]) return match[1].trim();
  }
  return fallbackName;
}

export async function requestRedactedExport(payload, fetchImpl = fetch) {
  const res = await fetchImpl('/api/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || err.detail || `Export failed (${res.status})`);
  }

  const blob = await res.blob();
  const ext = payload.format === 'original' ? 'txt' : payload.format || 'txt';
  const fallback = `redacted_document.${ext}`;
  const filename =
    res.headers.get('x-privacyshield-filename') ||
    parseDownloadFilename(res.headers.get('content-disposition'), fallback);

  const remaining = Number(res.headers.get('x-privacyshield-remaining') ?? 0);
  return { blob, filename, remaining };
}

export function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
