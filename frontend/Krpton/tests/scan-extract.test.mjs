import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { extractTextFromBuffer, MAX_UPLOAD_BYTES } from '../lib/extractDocument.js';
import { POST as scanPost } from '../app/api/scan/route.js';

const DB_FILE = path.join(process.cwd(), 'data', 'db.json');
let dbExisted = false;
let dbBackup = null;

before(() => {
  dbExisted = existsSync(DB_FILE);
  if (dbExisted) dbBackup = readFileSync(DB_FILE, 'utf8');
});

after(() => {
  if (dbExisted && dbBackup !== null) {
    writeFileSync(DB_FILE, dbBackup, 'utf8');
  } else if (!dbExisted && existsSync(DB_FILE)) {
    unlinkSync(DB_FILE);
  }
});

// Minimal CRC32 + ZIP builder for valid synthetic DOCX archives in tests.
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const [name, contentStr] of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.from(contentStr, 'utf8');
    const compressed = deflateRawSync(dataBuf);
    const crc = crc32(dataBuf);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(8, 8); // deflate
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(compressed.length, 18);
    lh.writeUInt32LE(dataBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    locals.push(lh, nameBuf, compressed);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(compressed.length, 20);
    ch.writeUInt32LE(dataBuf.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...locals, centralBuf, eocd]);
}

function buildDocxBuffer(paragraphText) {
  const esc = String(paragraphText)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return buildZip([
    [
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '</Types>',
    ],
    [
      '_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        '</Relationships>',
    ],
    [
      'word/document.xml',
      '<?xml version="1.0" encoding="UTF-8"?>' +
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        `<w:body><w:p><w:r><w:t>${esc}</w:t></w:r></w:p></w:body></w:document>`,
    ],
  ]);
}

function buildPdfBuffer(text) {
  const safe = String(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const stream = safe ? `BT\n/F1 12 Tf\n72 720 Td\n(${safe}) Tj\nET\n` : '';
  const objs = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}endstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const o of objs) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += o;
  }
  const xrefPos = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

function multipartRequest(fileBuffer, filename, mimeType, source = 'Test Upload') {
  const fd = new FormData();
  fd.append('file', new File([fileBuffer], filename, { type: mimeType }));
  fd.append('source', source);
  return new Request('http://localhost/api/scan', { method: 'POST', body: fd });
}

test('1. DOCX extraction returns readable text without ZIP signatures', async () => {
  const text = 'Employee: Rahul Sharma. Email: rahul.sharma@example.com. Phone: +91 98765 43210.';
  const buf = buildDocxBuffer(text);
  const res = await extractTextFromBuffer({
    buffer: buf,
    filename: 'employee.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
  assert.match(res.text, /Rahul Sharma/);
  assert.match(res.text, /rahul\.sharma@example\.com/);
  assert.doesNotMatch(res.text, /\[Content_Types\]\.xml/);
  assert.doesNotMatch(res.text, /^PK/);
});

test('2. PDF extraction returns readable text without PDF binary operators', async () => {
  const text = 'Applicant: Priya Verma, email priya.verma@acme.org, phone 9820112233.';
  const buf = buildPdfBuffer(text);
  const res = await extractTextFromBuffer({
    buffer: buf,
    filename: 'applicant.pdf',
    mimeType: 'application/pdf',
  });
  assert.match(res.text, /Priya Verma/);
  assert.match(res.text, /priya\.verma@acme\.org/);
  assert.doesNotMatch(res.text, /%PDF-/);
  assert.doesNotMatch(res.text, /endobj/);
});

test('3-6. TXT, CSV, JSON, and XML extraction decode clean UTF-8 text', async () => {
  const cases = [
    ['notes.txt', 'text/plain', 'My name is Rahul Sharma and email is rahul@test.com'],
    ['users.csv', 'text/csv', 'name,email\nPriya Verma,priya@acme.in'],
    ['payload.json', 'application/json', '{"name":"Amit Patel","email":"amit@corp.io"}'],
    ['record.xml', 'application/xml', '<user><name>Neha Rao</name><email>neha@example.org</email></user>'],
  ];
  for (const [filename, mimeType, content] of cases) {
    const out = await extractTextFromBuffer({
      buffer: Buffer.from(content, 'utf8'),
      filename,
      mimeType,
    });
    assert.equal(out.text, content);
  }
});

test('7. Empty DOCX and empty PDF are rejected with HTTP 400', async () => {
  const emptyDocx = buildDocxBuffer('   ');
  const r1 = await scanPost(
    multipartRequest(
      emptyDocx,
      'empty.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ),
  );
  assert.equal(r1.status, 400);

  const emptyPdf = buildPdfBuffer('');
  const r2 = await scanPost(multipartRequest(emptyPdf, 'empty.pdf', 'application/pdf'));
  assert.equal(r2.status, 400);
});

test('8. Corrupted DOCX and corrupted PDF are rejected with HTTP 400', async () => {
  const r1 = await scanPost(
    multipartRequest(
      Buffer.from('not-a-real-docx-zip', 'utf8'),
      'corrupt.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ),
  );
  assert.equal(r1.status, 400);

  const r2 = await scanPost(
    multipartRequest(Buffer.from('not-a-pdf-header', 'utf8'), 'corrupt.pdf', 'application/pdf'),
  );
  assert.equal(r2.status, 400);
});

test('9. Unsupported extension returns HTTP 415', async () => {
  const res = await scanPost(
    multipartRequest(Buffer.from('MZ...', 'utf8'), 'malware.exe', 'application/octet-stream'),
  );
  assert.equal(res.status, 415);
});

test('10. Oversized file returns HTTP 413', async () => {
  const oversized = Buffer.alloc(MAX_UPLOAD_BYTES + 1, 0x41);
  await assert.rejects(
    () => extractTextFromBuffer({ buffer: oversized, filename: 'big.txt', mimeType: 'text/plain' }),
    (err) => err.status === 413,
  );
});

test('11. Existing JSON /api/scan requests remain working', async () => {
  const req = new Request('http://localhost/api/scan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'json-check.txt',
      text: 'My name is Rahul Sharma, email rahul@example.com, phone +91 98765 43210.',
      source: 'JSON Test',
    }),
  });
  const res = await scanPost(req);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.id);
  assert.ok(body.findings.length >= 3);
  assert.doesNotMatch(body.redacted, /Rahul Sharma/);
  assert.doesNotMatch(body.redacted, /rahul@example\.com/);
});

test('12. Actual PII detection runs on clean extracted DOCX text', async () => {
  const piiText = 'My name is Rahul Sharma. Email: rahul.sharma@example.com. Phone: +91 98765 43210.';
  const docxBuf = buildDocxBuffer(piiText);
  const res = await scanPost(
    multipartRequest(
      docxBuf,
      'employee_record.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Chat Upload (DOCX)',
    ),
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.id);
  assert.match(body.original, /Rahul Sharma/);
  assert.doesNotMatch(body.original, /\[Content_Types\]\.xml/);
  assert.doesNotMatch(body.original, /^PK/);
  const types = new Set(body.findings.map((f) => f.type));
  assert.ok(types.has('PERSON'));
  assert.ok(types.has('EMAIL'));
  assert.ok(types.has('PHONE'));
  assert.ok(body.score > 0);
  assert.doesNotMatch(body.redacted, /Rahul Sharma/);
  assert.doesNotMatch(body.redacted, /rahul\.sharma@example\.com/);
});

test('13. Actual PII redaction runs on clean extracted PDF text', async () => {
  const piiText = 'Name: Priya Verma, email priya.verma@acme.org, phone +91 98201 12233.';
  const pdfBuf = buildPdfBuffer(piiText);
  const res = await scanPost(
    multipartRequest(pdfBuf, 'resume.pdf', 'application/pdf', 'Chat Upload (PDF)'),
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.id);
  assert.match(body.original, /Priya Verma/);
  assert.doesNotMatch(body.original, /%PDF-/);
  assert.ok(body.findings.length >= 3);
  assert.doesNotMatch(body.redacted, /Priya Verma/);
  assert.doesNotMatch(body.redacted, /priya\.verma@acme\.org/);
  assert.doesNotMatch(body.redacted, /98201 12233/);
});
