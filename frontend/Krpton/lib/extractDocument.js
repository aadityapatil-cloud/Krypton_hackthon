import mammoth from 'mammoth';
import { PDFParse } from 'pdf-parse';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_MIME_BY_EXT = {
  docx: new Set([
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/zip',
    'application/x-zip-compressed',
    'application/octet-stream',
    '',
  ]),
  pdf: new Set([
    'application/pdf',
    'application/x-pdf',
    'application/octet-stream',
    '',
  ]),
  txt: new Set(['text/plain', 'application/octet-stream', '']),
  csv: new Set([
    'text/csv',
    'application/csv',
    'application/vnd.ms-excel',
    'text/plain',
    'application/octet-stream',
    '',
  ]),
  json: new Set(['application/json', 'text/json', 'text/plain', 'application/octet-stream', '']),
  xml: new Set(['application/xml', 'text/xml', 'text/plain', 'application/octet-stream', '']),
};

export const SUPPORTED_EXTENSIONS = Object.keys(ALLOWED_MIME_BY_EXT);

export class DocumentExtractionError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'DocumentExtractionError';
    this.status = status;
  }
}

export function sanitizeFilename(name, fallback = 'uploaded_document.txt') {
  const base = String(name || '')
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    ?.replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/^\.+/, '')
    .trim();
  if (!base || base === '.' || base === '..') return fallback;
  return base.slice(0, 80);
}

export function getExtension(filename) {
  const clean = String(filename || '').trim();
  const idx = clean.lastIndexOf('.');
  if (idx <= 0 || idx === clean.length - 1) return '';
  return clean.slice(idx + 1).toLowerCase();
}

function hasZipSignature(buffer) {
  return (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    (buffer[2] === 0x03 || buffer[2] === 0x05) &&
    (buffer[3] === 0x04 || buffer[3] === 0x06)
  );
}

function hasPdfSignature(buffer) {
  const head = buffer.subarray(0, 1024).toString('latin1');
  return head.includes('%PDF-');
}

function validateMime(ext, mimeType) {
  const normalized = String(mimeType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const allowed = ALLOWED_MIME_BY_EXT[ext];
  if (!allowed || !allowed.has(normalized)) {
    throw new DocumentExtractionError(
      `MIME type "${normalized || 'unknown'}" does not match .${ext} file.`,
      415,
    );
  }
}

export async function extractTextFromBuffer({ buffer, filename, mimeType = '' }) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new DocumentExtractionError('Uploaded file is empty.', 400);
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new DocumentExtractionError('File is too large (limit 10 MB).', 413);
  }

  const safeName = sanitizeFilename(filename);
  const ext = getExtension(safeName);
  if (!ext || !Object.hasOwn(ALLOWED_MIME_BY_EXT, ext)) {
    throw new DocumentExtractionError(
      `Unsupported file format ".${ext || 'unknown'}". Allowed: DOCX, PDF, TXT, CSV, JSON, XML.`,
      415,
    );
  }

  validateMime(ext, mimeType);

  let text = '';

  if (ext === 'docx') {
    if (!hasZipSignature(buffer)) {
      throw new DocumentExtractionError('Invalid or corrupted DOCX file.', 400);
    }
    try {
      const result = await mammoth.extractRawText({ buffer });
      text = typeof result?.value === 'string' ? result.value : '';
    } catch {
      throw new DocumentExtractionError('Invalid or corrupted DOCX file.', 400);
    }
  } else if (ext === 'pdf') {
    if (!hasPdfSignature(buffer)) {
      throw new DocumentExtractionError('Invalid or corrupted PDF file.', 400);
    }
    let parser;
    try {
      parser = new PDFParse({ data: buffer });
      const result = await parser.getText({ pageJoiner: '' });
      text = typeof result?.text === 'string' ? result.text : '';
    } catch {
      throw new DocumentExtractionError('Invalid or corrupted PDF file.', 400);
    } finally {
      if (parser && typeof parser.destroy === 'function') {
        await parser.destroy().catch(() => {});
      }
    }
  } else {
    if (hasZipSignature(buffer) || hasPdfSignature(buffer) || buffer.includes(0x00)) {
      throw new DocumentExtractionError(`File content does not match .${ext} text format.`, 400);
    }
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      throw new DocumentExtractionError(`Invalid UTF-8 text encoding in .${ext} file.`, 400);
    }
  }

  const normalized = text.replace(/\r\n/g, '\n').replace(/\u0000/g, '').trim();
  if (!normalized) {
    throw new DocumentExtractionError('Document contains no readable text.', 400);
  }

  return { text: normalized, name: safeName, ext };
}
