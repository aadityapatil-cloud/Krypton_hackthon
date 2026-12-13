import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { detect } from '../lib/detect.js';
import { redact } from '../lib/redact.js';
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

test('detect + redact handle short-context names across cases using bracketed labels', () => {
  const cases = [
    ['Priya Verma joined today. Email priya@acme.in', '[PERSON_NAME] joined today. Email [EMAIL]'],
    ['my name is aaditya patil', 'my name is [PERSON_NAME]'],
    ['My name is Aaditya Patil', 'My name is [PERSON_NAME]'],
    ['MY NAME IS AADITYA PATIL', 'MY NAME IS [PERSON_NAME]'],
    ['My name is AaDiTyA pAtIl', 'My name is [PERSON_NAME]'],
    ['Name: Rahul Sharma', 'Name: [PERSON_NAME]'],
    ['Contact person: Priya Verma', 'Contact person: [PERSON_NAME]'],
    ['This document belongs to Amit Shah.', 'This document belongs to [PERSON_NAME].'],
    ['John Smith submitted the report.', '[PERSON_NAME] submitted the report.'],
  ];

  for (const [input, expectedRedacted] of cases) {
    const findings = detect(input);
    assert.ok(
      findings.some((f) => f.type === 'PERSON'),
      `Expected PERSON finding in: ${input}`,
    );
    const { text: redacted } = redact(input, findings);
    assert.equal(redacted, expectedRedacted);
  }
});

test('non-name capitalized phrases are not flagged as PERSON', () => {
  const safeTexts = [
    'Privacy Policy Update for Financial Services.',
    'United States Department of Health reported gains.',
    'The System reported an error.',
    'Meeting on 2026-12-12 for order ID 123456.',
  ];
  for (const text of safeTexts) {
    const findings = detect(text);
    assert.equal(
      findings.filter((f) => f.type === 'PERSON').length,
      0,
      `Unexpected PERSON false positive in: ${text}`,
    );
  }
});

test('/api/scan returns exact [PERSON_NAME] and [EMAIL] without asterisks or numeric suffixes', async () => {
  const req = new Request('http://localhost/api/scan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'short_context.txt',
      text: 'Priya Verma joined today. Email priya@acme.in',
      source: 'Regression Test',
    }),
  });
  const res = await scanPost(req);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.redacted, '[PERSON_NAME] joined today. Email [EMAIL]');
  assert.doesNotMatch(body.redacted, /\*/);
  assert.ok(body.findings.some((f) => f.type === 'PERSON' && f.value === 'Priya Verma' && f.replacement === '[PERSON_NAME]'));
  assert.ok(body.findings.some((f) => f.type === 'EMAIL' && f.value === 'priya@acme.in' && f.replacement === '[EMAIL]'));
});
