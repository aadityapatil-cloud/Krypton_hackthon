import { detect, LIVE_CUE, TYPES } from './detect.js';
import { scoreDocument } from './score.js';
import { exists, hashValue, log, newId, read, write } from './store.js';
import { SAMPLES } from './samples.js';
import { getBackendBaseUrl } from './backend.js';
import {
  collectStructuredTexts,
  processStructuredDocument,
  verifyStructuredRedacted,
} from './structured.js';

const MODEL_TYPES = {
  NAME_STUDENT: 'PERSON',
  EMAIL: 'EMAIL',
  PHONE_NUM: 'PHONE',
  STREET_ADDRESS: 'ADDRESS',
  URL_PERSONAL: 'URL',
  ID_NUM: 'ID_NUMBER',
  USERNAME: 'USERNAME',
};

export const LABEL_MAP = Object.freeze({
  PERSON: '[PERSON_NAME]',
  EMAIL: '[EMAIL]',
  PHONE: '[PHONE]',
  USERNAME: '[USERNAME]',
  ADDRESS: '[ADDRESS]',
  LOCATION: '[LOCATION]',
  URL: '[URL]',
  ID_NUMBER: '[ID_NUMBER]',
  NAME_STUDENT: '[PERSON_NAME]',
  STREET_ADDRESS: '[ADDRESS]',
  PHONE_NUM: '[PHONE]',
  URL_PERSONAL: '[URL]',
  ID_NUM: '[ID_NUMBER]',
});

const PLACEHOLDER_VALUE_RE = /^\s*\[[A-Z0-9_]+\]\s*$/;
const ADDRESS_MERGE_SEP_RE = /^[,\s]+$/;

export function toPlaceholderLabel(label) {
  const normalized =
    String(label || 'PII')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'PII';
  return LABEL_MAP[normalized] || `[${normalized}]`;
}

function isAddressType(type) {
  const norm = String(type || '').toUpperCase();
  return norm === 'ADDRESS' || norm === 'STREET_ADDRESS';
}

function isLocationType(type) {
  return String(type || '').toUpperCase() === 'LOCATION';
}

function isInsideBrackets(text, start, end) {
  const openIdx = text.lastIndexOf('[', start);
  if (openIdx === -1) return false;
  const closeIdx = text.indexOf(']', openIdx);
  if (closeIdx === -1 || closeIdx < end - 1) return false;
  return PLACEHOLDER_VALUE_RE.test(text.slice(openIdx, closeIdx + 1));
}

export function replaceWithPlaceholders(text, findings = []) {
  if (typeof text !== 'string' || !text.length) {
    return { text: typeof text === 'string' ? text : '', items: [] };
  }
  if (!Array.isArray(findings) || findings.length === 0) {
    return { text, items: [] };
  }

  // 1. Validate bounds and exclude existing placeholders to prevent nested brackets like [[EMAIL]].
  const valid = [];
  for (const f of findings) {
    const start = Number(f?.start);
    const end = Number(f?.end);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > text.length) {
      continue;
    }
    const slice = text.slice(start, end);
    if (PLACEHOLDER_VALUE_RE.test(slice) || isInsideBrackets(text, start, end)) {
      continue;
    }
    valid.push({
      ...f,
      start,
      end,
      value: slice,
    });
  }

  if (valid.length === 0) {
    return { text, items: [] };
  }

  // 2. Sort and resolve overlapping spans, keeping the longer span.
  valid.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const nonOverlapping = [];
  for (const curr of valid) {
    if (nonOverlapping.length === 0) {
      nonOverlapping.push({ ...curr });
      continue;
    }
    const prev = nonOverlapping[nonOverlapping.length - 1];
    if (curr.start < prev.end) {
      if (curr.end - curr.start > prev.end - prev.start) {
        nonOverlapping[nonOverlapping.length - 1] = { ...curr };
      }
      continue;
    }
    nonOverlapping.push({ ...curr });
  }

  // 3. Merge adjacent address pieces separated only by commas or spaces into a single [ADDRESS].
  const merged = [];
  for (const curr of nonOverlapping) {
    if (merged.length > 0) {
      const prev = merged[merged.length - 1];
      const between = text.slice(prev.end, curr.start);
      const canMergeAddress =
        ADDRESS_MERGE_SEP_RE.test(between) &&
        ((isAddressType(prev.type) && (isAddressType(curr.type) || isLocationType(curr.type))) ||
          (isLocationType(prev.type) && isAddressType(curr.type)));
      if (canMergeAddress) {
        prev.end = curr.end;
        prev.type = 'ADDRESS';
        prev.value = text.slice(prev.start, prev.end);
        continue;
      }
    }
    merged.push({ ...curr });
  }

  // 4. Compute forward-order metadata (`at` in final string) and replace from END to START.
  let shift = 0;
  const items = merged.map((span) => {
    const replacement = toPlaceholderLabel(span.type);
    const at = span.start + shift;
    shift += replacement.length - (span.end - span.start);
    return { ...span, replacement, at };
  });

  let out = text;
  for (let i = items.length - 1; i >= 0; i--) {
    const span = items[i];
    out = out.slice(0, span.start) + span.replacement + out.slice(span.end);
  }

  return { text: out, items };
}

async function fetchModelFindingsWithStatus(text) {
  const endpoint = process.env.MODEL_URL || `${getBackendBaseUrl()}/api/detect`;
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, model: 'hybrid' }),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) return { entities: [], ok: false, error: `Backend returned HTTP ${res.status}` };
    const { entities = [] } = await res.json();
    const mapped = entities
      .map((e) => {
        const rawType = e.label || e.type;
        return { ...e, type: MODEL_TYPES[rawType] || rawType };
      })
      .filter((e) => {
        if (!(TYPES[e.type] || LABEL_MAP[e.type]) || e.start < 0 || e.end > text.length) return false;
        if (e.type === 'PHONE' && String(e.text || text.slice(e.start, e.end)).replace(/\D/g, '').length < 7) return false;
        return true;
      });
    return { entities: mapped, ok: true, error: null };
  } catch (err) {
    return { entities: [], ok: false, error: err?.message || 'Backend unreachable' };
  }
}

async function modelFindings(text) {
  const res = await fetchModelFindingsWithStatus(text);
  return res.entities;
}

async function fetchStructuredModelMap(uniqueTexts) {
  const map = new Map();
  let allOk = true;
  let lastError = null;
  const BATCH_SIZE = 8;
  for (let i = 0; i < uniqueTexts.length; i += BATCH_SIZE) {
    const batch = uniqueTexts.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(batch.map((t) => fetchModelFindingsWithStatus(t)));
    batch.forEach((txt, idx) => {
      const r = results[idx];
      if (!r.ok) {
        allOk = false;
        lastError = r.error;
      }
      map.set(txt, r.entities);
    });
  }
  return { map, ok: allOk, error: lastError };
}

export async function verifyRedactedOutput(
  redactedText,
  { name = 'document.txt', checkBackend = true, initialBackendOk = true } = {},
) {
  try {
    const structuredTexts = collectStructuredTexts(redactedText, name);
    let extra = [];
    let extraMap = null;
    let backendVerified = true;
    let backendError = null;

    if (checkBackend) {
      if (structuredTexts !== null) {
        const res = await fetchStructuredModelMap(structuredTexts);
        extraMap = res.map;
        backendVerified = res.ok;
        backendError = res.error;
      } else {
        const res = await fetchModelFindingsWithStatus(redactedText);
        extra = res.entities;
        backendVerified = res.ok;
        backendError = res.error;
      }
    } else {
      backendVerified = false;
    }

    const structuredLeftovers = verifyStructuredRedacted(redactedText, {
      name,
      detectFn: detect,
      extraMap,
    });
    const remainingFindings =
      structuredLeftovers !== null
        ? structuredLeftovers
        : detect(redactedText, { isCsv: false, extra }).filter((f) => !PLACEHOLDER_VALUE_RE.test(f.value));

    const remaining = remainingFindings.length;
    const fullyVerified = initialBackendOk && backendVerified;
    const status =
      remaining > 0
        ? 'PII_REMAINING'
        : fullyVerified
          ? 'VERIFIED_CLEAN'
          : 'INCOMPLETE_BACKEND_UNAVAILABLE';

    return {
      remaining,
      remainingFindings,
      backendVerified,
      backendError,
      status,
    };
  } catch (err) {
    return {
      remaining: 1,
      remainingFindings: [],
      backendVerified: false,
      backendError: err?.message || 'Verification failed',
      status: 'VERIFICATION_ERROR',
    };
  }
}

// Detect -> score -> redact -> verify. Changes db, does not save it.
export function process_(db, { name, text, source, extra = [], extraMap = null, sample = false, time }) {
  const structured = processStructuredDocument({
    text,
    name,
    extraMap,
    detectFn: detect,
    replaceFn: replaceWithPlaceholders,
  });

  let redacted;
  let items;
  let remainingFindings;

  if (structured) {
    redacted = structured.redacted;
    items = structured.items;
    remainingFindings = verifyStructuredRedacted(redacted, { name, detectFn: detect, extraMap: null }) || [];
  } else {
    const findings = detect(text, { isCsv: false, extra });
    const res = replaceWithPlaceholders(text, findings);
    redacted = res.text;
    items = res.items;
    remainingFindings = detect(redacted, { isCsv: false }).filter((f) => !PLACEHOLDER_VALUE_RE.test(f.value));
  }

  const types = [...new Set(items.map((f) => f.type))];
  const { score, risk, why } = scoreDocument(types, LIVE_CUE.test(text));
  const remaining = remainingFindings.length;

  const has = (t) => types.includes(t);
  const review = remaining > 0 || (has('LOCATION') && (has('PERSON') || types.length === 1));
  const action = !items.length && remaining === 0
    ? 'Left as is'
    : risk === 'CRITICAL'
      ? 'Redacted, quarantined'
      : review
        ? 'Redacted, in review'
        : 'Redacted';

  const doc = {
    id: newId(),
    name,
    source,
    sample,
    createdAt: time || new Date().toISOString(),
    score,
    risk,
    why,
    action,
    review,
    remaining,
    types,
    redacted,
    findings: items.map((f) => ({
      type: f.type,
      method: f.method,
      replacement: f.replacement,
      at: f.at,
      hash: hashValue(f.value),
    })),
  };
  db.documents.push(doc);

  log(db, 'scan', 'Scan completed', `${name}: ${items.length} PII items found (score ${score})`, 'DONE', doc.createdAt);
  if (risk === 'CRITICAL') log(db, 'alert', 'Critical document quarantined', `${name}: redacted`, 'CRITICAL', doc.createdAt);
  else if (risk === 'HIGH') log(db, 'alert', 'Risk raised to HIGH', `${name}: ${why.toLowerCase()} (score ${score})`, 'HIGH', doc.createdAt);

  return { doc, findings: items };
}

export async function redactDocumentText(text, { name = 'document.txt' } = {}) {
  const structuredTexts = collectStructuredTexts(text, name);
  let extra = [];
  let extraMap = null;
  let initialBackendOk = true;

  if (structuredTexts !== null) {
    const res = await fetchStructuredModelMap(structuredTexts);
    extraMap = res.map;
    initialBackendOk = res.ok;
  } else {
    const res = await fetchModelFindingsWithStatus(text);
    extra = res.entities;
    initialBackendOk = res.ok;
  }

  const structured = processStructuredDocument({
    text,
    name,
    extraMap,
    detectFn: detect,
    replaceFn: replaceWithPlaceholders,
  });

  let redacted;
  let items;
  if (structured) {
    redacted = structured.redacted;
    items = structured.items;
  } else {
    const findings = detect(text, { isCsv: false, extra });
    const res = replaceWithPlaceholders(text, findings);
    redacted = res.text;
    items = res.items;
  }

  const types = [...new Set(items.map((f) => f.type))];
  const { score, risk } = scoreDocument(types, LIVE_CUE.test(text));
  const verification = await verifyRedactedOutput(redacted, {
    name,
    checkBackend: true,
    initialBackendOk,
  });
  return {
    redacted,
    items,
    score,
    risk,
    findingsCount: items.length,
    remaining: verification.remaining,
    verification,
  };
}

export async function scan(input) {
  const name = input.name || 'document.txt';
  const structuredTexts = collectStructuredTexts(input.text, name);
  let extra = [];
  let extraMap = null;
  let initialBackendOk = true;

  if (structuredTexts !== null) {
    const res = await fetchStructuredModelMap(structuredTexts);
    extraMap = res.map;
    initialBackendOk = res.ok;
  } else {
    const res = await fetchModelFindingsWithStatus(input.text);
    extra = res.entities;
    initialBackendOk = res.ok;
  }

  const db = load(); // read after the await so no other write is lost
  const result = process_(db, { ...input, extra, extraMap });
  const verification = await verifyRedactedOutput(result.doc.redacted, {
    name,
    checkBackend: true,
    initialBackendOk,
  });
  result.doc.remaining = verification.remaining;
  result.doc.verification = verification.status;
  if (verification.remaining > 0) {
    result.doc.review = true;
    if (result.doc.action === 'Redacted' || result.doc.action === 'Left as is') {
      result.doc.action = 'Redacted, in review';
    }
  }
  write(db);
  return { ...result, verification };
}

export function addSamples(db) {
  SAMPLES.forEach(([name, source, text], i) => {
    const time = new Date(Date.now() - (SAMPLES.length - i) * 3 * 60000).toISOString();
    process_(db, { name, source, text, sample: true, time });
  });
}

// First run starts with sample documents so the dashboard is not empty.
export function load() {
  if (exists()) return read();
  const db = read();
  addSamples(db);
  write(db);
  return db;
}
