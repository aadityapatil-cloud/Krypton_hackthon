import { NON_NAME_WORDS, PLACEHOLDER_SPAN_RE, getCsvColumnType } from './detect.js';

const NAME_KEY_HINTS = new Set([
  'name', 'full_name', 'fullname', 'first_name', 'last_name', 'student_name',
  'customer', 'customer_name', 'employee', 'employee_name', 'applicant',
  'applicant_name', 'candidate', 'author', 'person', 'contact_person', 'user_name',
]);

const NON_PERSON_EXTRA = new Set([
  'pune', 'mumbai', 'delhi', 'bengaluru', 'bangalore', 'hyderabad', 'chennai',
  'kolkata', 'nagpur', 'nashik', 'ahmedabad', 'jaipur', 'india', 'maharashtra',
  'karnataka', 'street', 'road', 'avenue', 'lane', 'drive', 'boulevard',
  'terrace', 'park', 'nagar', 'colony', 'sector', 'apartment', 'suite',
  'flat', 'house', 'plot', 'unknown', 'none', 'null', 'true', 'false',
  'active', 'inactive', 'pending', 'approved', 'rejected', 'critical', 'high',
  'medium', 'low', 'redacted', 'sample', 'quarterly', 'summary', 'financial',
  'privacy', 'policy', 'compliance', 'audit', 'report', 'version', 'status',
]);

const AADHAAR_TEST_RE = /[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}/;
const PAN_TEST_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/;
const INLINE_NAME_PREP_RE = /\b(?:for|to|from|with|by|attn|attention)\s+([A-Z][a-z'-]{1,20}(?:\s+[A-Z][a-z'-]{1,20}){1,2})\b/g;

/**
 * Parse RFC-4180 CSV text handling quoted values, embedded commas,
 * multiline cells, and escaped double quotes ("").
 */
export function parseCsv(text) {
  if (typeof text !== 'string' || !text.length) return [];
  const src = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  rows.push(row);

  // Drop trailing empty line caused by final newline if multiple rows exist
  while (rows.length > 1 && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === '') {
    rows.pop();
  }
  return rows;
}

/**
 * Serialize 2D CSV rows back to valid RFC-4180 CSV text.
 */
export function serializeCsv(rows) {
  return rows
    .map((row) =>
      row
        .map((val) => {
          const s = String(val ?? '');
          if (/[",\n\r]/.test(s)) {
            return '"' + s.replace(/"/g, '""') + '"';
          }
          return s;
        })
        .join(','),
    )
    .join('\n');
}

function looksLikeHeaderCell(cell) {
  const c = String(cell || '').trim();
  if (!c) return true;
  if (c.includes('@') || c.includes('://')) return false;
  if (AADHAAR_TEST_RE.test(c) || PAN_TEST_RE.test(c)) return false;
  return /^[A-Za-z_][A-Za-z0-9_ \t-]{0,40}$/.test(c);
}

export function isCsvHeaderRow(rows) {
  if (!Array.isArray(rows) || rows.length === 0 || !rows[0]?.length) return false;
  if (rows.length >= 2) {
    const nonEmpty = rows[0].filter((c) => String(c || '').trim().length > 0);
    return nonEmpty.length > 0 && nonEmpty.every(looksLikeHeaderCell);
  }
  return rows[0].every(looksLikeHeaderCell) && rows[0].some((c) => Boolean(getCsvColumnType(c)));
}

export function tryParseJson(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed !== null && typeof parsed === 'object') return parsed;
  } catch {
    return null;
  }
  return null;
}

export function isStandalonePersonName(value, keyHint = '') {
  const trimmed = String(value || '').trim();
  if (!trimmed || PLACEHOLDER_SPAN_RE.test(trimmed)) return false;
  if (/[\d@:/\\{}[\]]/.test(trimmed)) return false;
  const words = trimmed.split(/\s+/);
  const keyLower = String(keyHint || '').trim().toLowerCase();

  if (NAME_KEY_HINTS.has(keyLower)) {
    if (words.length >= 1 && words.length <= 4 && words.every((w) => /^[A-Za-z][A-Za-z'-]{1,24}$/.test(w))) {
      if (!words.some((w) => NON_NAME_WORDS.has(w.toLowerCase()) || NON_PERSON_EXTRA.has(w.toLowerCase()))) {
        return true;
      }
    }
  }

  if (words.length < 2 || words.length > 3) return false;
  for (const w of words) {
    if (!/^(?:[A-Z][a-z'-]{1,24}|[A-Z]{2,20})$/.test(w)) return false;
    const low = w.toLowerCase();
    if (NON_NAME_WORDS.has(low) || NON_PERSON_EXTRA.has(low)) return false;
  }
  return true;
}

export function collectStructuredTexts(text, name = '') {
  const isCsv = /\.csv$/i.test(name);
  const unique = new Set();

  if (isCsv) {
    const rows = parseCsv(text);
    const startRow = isCsvHeaderRow(rows) ? 1 : 0;
    for (let r = startRow; r < rows.length; r++) {
      for (const cell of rows[r]) {
        const s = String(cell || '');
        if (s.trim() && !PLACEHOLDER_SPAN_RE.test(s)) unique.add(s);
      }
    }
    return [...unique];
  }

  const parsed = tryParseJson(text);
  if (parsed !== null) {
    const walk = (node) => {
      if (Array.isArray(node)) {
        for (const item of node) walk(item);
      } else if (node !== null && typeof node === 'object') {
        for (const val of Object.values(node)) walk(val);
      } else if (typeof node === 'string' && node.trim() && !PLACEHOLDER_SPAN_RE.test(node)) {
        unique.add(node);
      }
    };
    walk(parsed);
    return [...unique];
  }

  return null;
}

function detectCellOrValue(value, { detectFn, extraMap, keyHint = '', colType = null }) {
  const str = String(value ?? '');
  if (!str.trim() || PLACEHOLDER_SPAN_RE.test(str)) return [];

  const extra = extraMap?.get(str) || [];
  let findings = detectFn(str, { isCsv: false, extra });

  // Standalone person name fallback (works regardless of JSON key name or CSV column)
  if (findings.length === 0 && isStandalonePersonName(str, keyHint)) {
    const start = str.length - str.trimStart().length;
    const end = str.trimEnd().length;
    if (end > start) {
      findings = [{ type: 'PERSON', start, end, value: str.slice(start, end), method: 'Context' }];
    }
  }

  // Inline prepositional person-name cue (e.g. "for Priya Nair") guarded by stopword lists
  for (const m of str.matchAll(INLINE_NAME_PREP_RE)) {
    const candidate = m[1];
    const words = candidate.split(/\s+/);
    if (words.every((w) => !NON_NAME_WORDS.has(w.toLowerCase()) && !NON_PERSON_EXTRA.has(w.toLowerCase()))) {
      const s = m.index + m[0].lastIndexOf(candidate);
      const e = s + candidate.length;
      if (!findings.some((f) => s < f.end && e > f.start)) {
        findings = [...findings, { type: 'PERSON', start: s, end: e, value: candidate, method: 'Context' }];
      }
    }
  }

  // CSV column-type fallback if content rules didn't already classify the whole cell
  if (colType) {
    const start = str.length - str.trimStart().length;
    const end = str.trimEnd().length;
    if (end > start) {
      const covered = findings.some((f) => f.start <= start && f.end >= end);
      if (!covered && (findings.length === 0 || colType === 'ADDRESS')) {
        findings = [{ type: colType, start, end, value: str.slice(start, end), method: 'CSV column' }];
      }
    }
  }

  return findings;
}

export function processStructuredDocument({ text, name = '', extraMap = null, detectFn, replaceFn }) {
  const isCsv = /\.csv$/i.test(name);
  if (isCsv) {
    const rows = parseCsv(text);
    if (!rows.length) return null;

    const hasHeader = isCsvHeaderRow(rows);
    const headers = hasHeader ? rows[0] : [];
    const startRow = hasHeader ? 1 : 0;

    const redactedRows = hasHeader ? [rows[0].slice()] : [];
    const items = [];

    for (let r = startRow; r < rows.length; r++) {
      const row = rows[r];
      const newRow = [];
      for (let c = 0; c < row.length; c++) {
        const cell = row[c];
        const colHeader = headers[c] || '';
        const colType = colHeader ? getCsvColumnType(colHeader) : null;
        const cellFindings = detectCellOrValue(cell, {
          detectFn,
          extraMap,
          keyHint: colHeader,
          colType,
        });
        const { text: redactedCell, items: cellItems } = replaceFn(cell, cellFindings);
        for (const item of cellItems) items.push(item);
        newRow.push(redactedCell);
      }
      redactedRows.push(newRow);
    }

    return {
      kind: 'csv',
      redacted: serializeCsv(redactedRows),
      items,
    };
  }

  const parsed = tryParseJson(text);
  if (parsed !== null) {
    const items = [];
    const walk = (node, keyHint = '') => {
      if (Array.isArray(node)) {
        return node.map((item) => walk(item, keyHint));
      }
      if (node !== null && typeof node === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(node)) {
          // Preserve JSON keys verbatim; recursively inspect all values
          out[k] = walk(v, k);
        }
        return out;
      }
      if (typeof node === 'string') {
        const valFindings = detectCellOrValue(node, {
          detectFn,
          extraMap,
          keyHint,
          colType: null,
        });
        const { text: redactedVal, items: valItems } = replaceFn(node, valFindings);
        for (const item of valItems) items.push(item);
        return redactedVal;
      }
      return node;
    };

    const redactedTree = walk(parsed, '');
    return {
      kind: 'json',
      redacted: JSON.stringify(redactedTree, null, 2),
      items,
    };
  }

  return null;
}

export function verifyStructuredRedacted(redactedText, { name = '', detectFn, extraMap = null }) {
  const isCsv = /\.csv$/i.test(name);
  if (isCsv) {
    const rows = parseCsv(redactedText);
    const startRow = isCsvHeaderRow(rows) ? 1 : 0;
    const leftovers = [];
    for (let r = startRow; r < rows.length; r++) {
      for (let c = 0; c < rows[r].length; c++) {
        const cell = rows[r][c];
        // Content-only verification (do not use column-header fallback on already-redacted cells)
        const found = detectCellOrValue(cell, { detectFn, extraMap, keyHint: '', colType: null });
        for (const f of found) {
          if (!PLACEHOLDER_SPAN_RE.test(f.value)) leftovers.push(f);
        }
      }
    }
    return leftovers;
  }

  const parsed = tryParseJson(redactedText);
  if (parsed !== null) {
    const leftovers = [];
    const walk = (node, keyHint = '') => {
      if (Array.isArray(node)) {
        for (const item of node) walk(item, keyHint);
      } else if (node !== null && typeof node === 'object') {
        for (const [k, v] of Object.entries(node)) walk(v, k);
      } else if (typeof node === 'string') {
        const found = detectCellOrValue(node, { detectFn, extraMap, keyHint, colType: null });
        for (const f of found) {
          if (!PLACEHOLDER_SPAN_RE.test(f.value)) leftovers.push(f);
        }
      }
    };
    walk(parsed, '');
    return leftovers;
  }

  return null;
}
