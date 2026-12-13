import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { POST as scanPost } from '../app/api/scan/route.js';
import { parseCsv } from '../lib/structured.js';
import { verifyRedactedOutput } from '../lib/pipeline.js';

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

const SECRETS = [
  'Priya Nair',
  'Aarav Mehta',
  'priya@example.com',
  '+91 9876543210',
  '9876543210',
  'https://priyanair.dev',
  '2345 6789 0123',
];

const SUFFIX_RE = /\[[A-Z0-9_]+_\d+\]/;

function multipartCsvOrJson(content, filename, mimeType) {
  const fd = new FormData();
  fd.append('file', new File([Buffer.from(content, 'utf8')], filename, { type: mimeType }));
  fd.append('source', 'Security Regression Test');
  return new Request('http://localhost/api/scan', { method: 'POST', body: fd });
}

test('CSV upload preserves headers, handles quotes/commas/multiline, and redacts all PII with zero leaks', async () => {
  const csvContent =
    'name,email,phone,address,username,url,aadhaar,notes\n' +
    'Priya Nair,priya@example.com,+91 9876543210,"42 MG Road, Pune",@priya_n,https://priyanair.dev,2345 6789 0123,"Multiline\nContact priya@example.com"\n' +
    '"Aarav ""Ace"" Mehta",priya@example.com,+91 9876543210,"742 Evergreen Terrace, Sector 5",@priya_n,https://priyanair.dev,2345 6789 0123,Safe note\n';

  const res = await scanPost(multipartCsvOrJson(csvContent, 'synthetic_test.csv', 'text/csv'));
  assert.equal(res.status, 200);
  const body = await res.json();

  const rows = parseCsv(body.redacted);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], ['name', 'email', 'phone', 'address', 'username', 'url', 'aadhaar', 'notes']);
  assert.ok(rows.every((r) => r.length === 8));

  for (const secret of SECRETS) {
    assert.ok(!body.redacted.includes(secret), `CSV leaked secret: ${secret}`);
  }
  assert.ok(!body.redacted.includes('*'));
  assert.ok(!SUFFIX_RE.test(body.redacted));
  assert.equal(rows[1][0], '[PERSON_NAME]');
  assert.equal(rows[1][1], '[EMAIL]');
  assert.equal(rows[1][2], '[PHONE]');
  assert.equal(rows[1][5], '[URL]');
  assert.equal(rows[1][6], '[AADHAAR]');
  assert.equal(body.remaining, 0);
  assert.ok(body.score >= 80);
});

test('JSON upload and pasted JSON preserve keys/nesting/arrays and redact all PII regardless of key names', async () => {
  const jsonObj = {
    name: 'Priya Nair',
    unusual_key_xyz: 'Aarav Mehta',
    email: 'priya@example.com',
    phone: '+91 9876543210',
    url: 'https://priyanair.dev',
    aadhaar: '2345 6789 0123',
    nested: {
      profile: {
        owner: 'Priya Nair',
        links: ['https://priyanair.dev', '@priya_n'],
      },
    },
    contacts: [
      { tag: 'work', val: 'priya@example.com' },
      { tag: 'misc', val: 'Call +91 9876543210 for Priya Nair' },
    ],
    safeCount: 42,
  };
  const jsonStr = JSON.stringify(jsonObj);

  const res = await scanPost(multipartCsvOrJson(jsonStr, 'synthetic_test.json', 'application/json'));
  assert.equal(res.status, 200);
  const body = await res.json();

  const parsed = JSON.parse(body.redacted);
  assert.deepEqual(Object.keys(parsed), Object.keys(jsonObj));
  assert.deepEqual(Object.keys(parsed.nested.profile), ['owner', 'links']);
  assert.equal(parsed.safeCount, 42);

  for (const secret of SECRETS) {
    assert.ok(!body.redacted.includes(secret), `JSON leaked secret: ${secret}`);
  }
  assert.ok(!body.redacted.includes('*'));
  assert.ok(!SUFFIX_RE.test(body.redacted));
  assert.equal(parsed.name, '[PERSON_NAME]');
  assert.equal(parsed.unusual_key_xyz, '[PERSON_NAME]');
  assert.equal(parsed.url, '[URL]');
  assert.equal(parsed.aadhaar, '[AADHAAR]');
  assert.equal(body.remaining, 0);
  assert.ok(body.score >= 80);
});

test('verifyRedactedOutput catches remaining PII in CSV/JSON and flags unavailable backend honestly', async () => {
  const leakedCsv = 'name,email,url\n[PERSON_NAME],priya@example.com,https://priyanair.dev\n';
  const vCsv = await verifyRedactedOutput(leakedCsv, { name: 'leaked.csv', checkBackend: false, initialBackendOk: false });
  assert.ok(vCsv.remaining >= 2);
  assert.equal(vCsv.status, 'PII_REMAINING');

  const leakedJson = JSON.stringify({ name: 'Priya Nair', url: 'https://priyanair.dev' });
  const vJson = await verifyRedactedOutput(leakedJson, { name: 'leaked.json', checkBackend: false, initialBackendOk: false });
  assert.ok(vJson.remaining >= 2);
  assert.equal(vJson.status, 'PII_REMAINING');

  const cleanJson = JSON.stringify({ name: '[PERSON_NAME]', url: '[URL]' });
  const vIncomplete = await verifyRedactedOutput(cleanJson, { name: 'clean.json', checkBackend: false, initialBackendOk: false });
  assert.equal(vIncomplete.remaining, 0);
  assert.equal(vIncomplete.status, 'INCOMPLETE_BACKEND_UNAVAILABLE');
});
