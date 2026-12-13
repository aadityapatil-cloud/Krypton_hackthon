import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LABEL_MAP,
  replaceWithPlaceholders,
  toPlaceholderLabel,
} from '../lib/pipeline.js';
import { detect } from '../lib/detect.js';

test('LABEL_MAP and toPlaceholderLabel map all frontend, model, and custom labels without numeric suffixes', () => {
  assert.equal(toPlaceholderLabel('PERSON'), '[PERSON_NAME]');
  assert.equal(toPlaceholderLabel('NAME_STUDENT'), '[PERSON_NAME]');
  assert.equal(toPlaceholderLabel('EMAIL'), '[EMAIL]');
  assert.equal(toPlaceholderLabel('PHONE'), '[PHONE]');
  assert.equal(toPlaceholderLabel('PHONE_NUM'), '[PHONE]');
  assert.equal(toPlaceholderLabel('USERNAME'), '[USERNAME]');
  assert.equal(toPlaceholderLabel('ADDRESS'), '[ADDRESS]');
  assert.equal(toPlaceholderLabel('STREET_ADDRESS'), '[ADDRESS]');
  assert.equal(toPlaceholderLabel('LOCATION'), '[LOCATION]');
  assert.equal(toPlaceholderLabel('URL'), '[URL]');
  assert.equal(toPlaceholderLabel('URL_PERSONAL'), '[URL]');
  assert.equal(toPlaceholderLabel('ID_NUMBER'), '[ID_NUMBER]');
  assert.equal(toPlaceholderLabel('ID_NUM'), '[ID_NUMBER]');
  assert.equal(toPlaceholderLabel('credit card'), '[CREDIT_CARD]');
  assert.equal(LABEL_MAP.PERSON, '[PERSON_NAME]');
});

test('replaceWithPlaceholders handles normal text without asterisks or partial masking', () => {
  const input =
    'Rahul Patil works in Pune. Email rahul.patil@example.com or call 9876543210. Username is rahul_data.';
  const findings = [
    { type: 'PERSON', start: 0, end: 11 },
    { type: 'LOCATION', start: 21, end: 25 },
    { type: 'EMAIL', start: 33, end: 56 },
    { type: 'PHONE', start: 65, end: 75 },
    { type: 'USERNAME', start: 89, end: 99 },
  ];
  const { text, items } = replaceWithPlaceholders(input, findings);
  assert.equal(
    text,
    '[PERSON_NAME] works in [LOCATION]. Email [EMAIL] or call [PHONE]. Username is [USERNAME].',
  );
  assert.doesNotMatch(text, /\*/);
  assert.equal(items.length, 5);
  assert.equal(items[0].replacement, '[PERSON_NAME]');
});

test('replaceWithPlaceholders merges adjacent address pieces separated by commas or spaces into one [ADDRESS]', () => {
  const input = 'He currently lives at Flat 12B, Maple Residency, Wakad, Pune, Maharashtra 411045, India.';
  const findings = [
    { type: 'ADDRESS', start: 22, end: 30 },  // Flat 12B
    { type: 'ADDRESS', start: 32, end: 47 },  // Maple Residency
    { type: 'LOCATION', start: 49, end: 54 }, // Wakad
    { type: 'LOCATION', start: 56, end: 60 }, // Pune
  ];
  const { text, items } = replaceWithPlaceholders(input, findings);
  assert.equal(text, 'He currently lives at [ADDRESS], Maharashtra 411045, India.');
  assert.equal(items.length, 1);
  assert.equal(items[0].type, 'ADDRESS');
  assert.equal(items[0].replacement, '[ADDRESS]');
});

test('replaceWithPlaceholders resolves overlapping spans by keeping the longer span and prevents nested brackets', () => {
  const input = 'Contact [EMAIL] or alice.smith@company.com today.';
  const emailStart = input.indexOf('alice.smith@company.com');
  const findings = [
    { type: 'EMAIL', start: input.indexOf('[EMAIL]'), end: input.indexOf('[EMAIL]') + 7 },
    { type: 'USERNAME', start: emailStart + 11, end: emailStart + 19 }, // @company (shorter)
    { type: 'EMAIL', start: emailStart, end: emailStart + 23 },        // alice.smith@company.com (longer)
  ];
  const { text, items } = replaceWithPlaceholders(input, findings);
  assert.equal(text, 'Contact [EMAIL] or [EMAIL] today.');
  assert.doesNotMatch(text, /\[\[/);
  assert.equal(items.length, 1);
  assert.equal(items[0].replacement, '[EMAIL]');
});

test('replaceWithPlaceholders leaves text with no PII unchanged and detect skips existing placeholders', () => {
  const safe = 'Quarterly financial summary has no personal records. Already redacted: [EMAIL].';
  const { text, items } = replaceWithPlaceholders(safe, []);
  assert.equal(text, safe);
  assert.equal(items.length, 0);
  assert.equal(detect('[EMAIL] and [PERSON_NAME] and [ADDRESS]').length, 0);
});
