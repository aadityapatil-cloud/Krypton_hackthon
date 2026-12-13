export const ALLOWED_EXPORT_FORMATS = ['txt', 'pdf', 'docx', 'json', 'csv', 'xml'];

export function getBackendBaseUrl() {
  const raw =
    process.env.FASTAPI_URL ||
    process.env.BACKEND_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    'http://127.0.0.1:8000';
  return raw.replace(/\/+$/, '');
}

export function resolveExportFormat(format, filename = '') {
  const raw = String(format || '').toLowerCase().trim().replace(/^\./, '');
  if (raw === 'original') {
    const idx = String(filename).lastIndexOf('.');
    const ext = idx >= 0 ? String(filename).slice(idx + 1).toLowerCase().trim() : '';
    if (ALLOWED_EXPORT_FORMATS.includes(ext)) return ext;
    if (ext === 'doc') return 'docx';
    return 'txt';
  }
  if (!ALLOWED_EXPORT_FORMATS.includes(raw)) {
    throw new Error(`Unsupported export format "${format}". Allowed: ${ALLOWED_EXPORT_FORMATS.join(', ')}.`);
  }
  return raw;
}

export function extractFilenameFromDisposition(headerValue, fallback = 'redacted_document.txt') {
  if (!headerValue) return fallback;
  const match = /filename="?([^";\r\n]+)"?/i.exec(headerValue);
  return match?.[1] ? match[1].trim() : fallback;
}
