import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  ALLOWED_EXPORT_FORMATS,
  extractFilenameFromDisposition,
  getBackendBaseUrl,
  resolveExportFormat,
} from '../lib/backend.js';
import {
  EXPORT_FORMAT_OPTIONS,
  parseDownloadFilename,
  requestRedactedExport,
} from '../lib/exportClient.js';

test('resolveExportFormat handles all supported formats and original extension mapping', () => {
  for (const fmt of ALLOWED_EXPORT_FORMATS) {
    assert.equal(resolveExportFormat(fmt, 'sample.txt'), fmt);
  }
  assert.equal(resolveExportFormat('original', 'report.pdf'), 'pdf');
  assert.equal(resolveExportFormat('original', 'legacy.doc'), 'docx');
  assert.equal(resolveExportFormat('original', 'notes.md'), 'txt');
  assert.throws(() => resolveExportFormat('exe', 'bad.exe'), /Unsupported export format/);
});

test('getBackendBaseUrl respects environment configuration and strips trailing slashes', () => {
  const prev = process.env.FASTAPI_URL;
  try {
    process.env.FASTAPI_URL = 'http://127.0.0.1:8000///';
    assert.equal(getBackendBaseUrl(), 'http://127.0.0.1:8000');
  } finally {
    if (prev === undefined) delete process.env.FASTAPI_URL;
    else process.env.FASTAPI_URL = prev;
  }
});

test('extractFilenameFromDisposition and parseDownloadFilename extract attachment filenames', () => {
  assert.equal(
    extractFilenameFromDisposition('attachment; filename="employee_redacted.pdf"', 'fallback.pdf'),
    'employee_redacted.pdf',
  );
  assert.equal(
    parseDownloadFilename('attachment; filename="chat_redacted.docx"', 'fallback.docx'),
    'chat_redacted.docx',
  );
  assert.equal(parseDownloadFilename('', 'fallback.txt'), 'fallback.txt');
});

test('requestRedactedExport sends JSON payload and returns Blob + filename', async () => {
  let capturedUrl = '';
  let capturedInit = null;

  const mockFetch = async (url, init) => {
    capturedUrl = url;
    capturedInit = init;
    return new Response(new Blob(['[NAME_STUDENT] redacted'], { type: 'text/plain' }), {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': 'attachment; filename="sample_redacted.txt"',
        'X-PrivacyShield-Filename': 'sample_redacted.txt',
        'X-PrivacyShield-Remaining': '1',
      },
    });
  };

  const result = await requestRedactedExport(
    { name: 'sample.txt', text: 'My name is Rahul Sharma', format: 'txt', mode: 'placeholder' },
    mockFetch,
  );

  assert.equal(capturedUrl, '/api/export');
  assert.equal(capturedInit.method, 'POST');
  assert.equal(result.filename, 'sample_redacted.txt');
  assert.equal(result.remaining, 1);
  assert.equal(await result.blob.text(), '[NAME_STUDENT] redacted');
});

test('requestRedactedExport surfaces backend error messages', async () => {
  const mockFetch = async () =>
    new Response(JSON.stringify({ error: 'Unsupported export format' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });

  await assert.rejects(
    () => requestRedactedExport({ name: 'a.txt', text: 'hi', format: 'exe' }, mockFetch),
    /Unsupported export format/,
  );
});

test('ExportControls UI includes all required formats, loading state, duplicate-click guard, and remaining PII warning', () => {
  assert.deepEqual(
    EXPORT_FORMAT_OPTIONS.map((o) => o.value),
    ['original', 'txt', 'pdf', 'docx', 'json', 'csv', 'xml'],
  );

  const componentSrc = readFileSync(
    path.join(process.cwd(), 'app', 'components', 'ExportControls.js'),
    'utf8',
  );
  assert.match(componentSrc, /Needs Review: \{remaining\} potential PII items remain after scanning\./);
  assert.match(componentSrc, /disabled=\{exporting\}/);
  assert.match(componentSrc, /Exporting…/);
  assert.match(componentSrc, /Review before exporting/);
  assert.match(componentSrc, /Export anyway/);
});
