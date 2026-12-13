// Rule-based PII detection. Regex for structured data, simple context rules
// for names, addresses and places. Plug a trained model in with MODEL_URL.

export const TYPES = {
  PERSON: 'Person', PHONE: 'Phone', EMAIL: 'Email', ADDRESS: 'Address',
  LOCATION: 'Location', AADHAAR: 'Aadhaar', PAN: 'PAN', CARD: 'Card',
  BANK: 'Bank account', USERNAME: 'Username', URL: 'Personal URL', ID_NUMBER: 'ID Number',
};

const PLACES = [
  'Koregaon Park', 'Viman Nagar', 'Shivajinagar', 'Hinjewadi', 'Kothrud', 'Baner',
  'Wakad', 'Hadapsar', 'Andheri', 'Bandra', 'Pune', 'Mumbai', 'Delhi', 'Bengaluru',
  'Bangalore', 'Hyderabad', 'Chennai', 'Kolkata', 'Nagpur', 'Nashik', 'Ahmedabad', 'Jaipur',
];

const NAME = '[A-Z][a-z]+(?:[ \\t]+[A-Z][a-z]+){0,2}';
const FULL_NAME = '[A-Z][a-z]+(?:[ \\t]+[A-Z][a-z]+){1,2}';

export const NON_NAME_WORDS = new Set([
  'a', 'an', 'the', 'this', 'that', 'these', 'those', 'my', 'our', 'your', 'his', 'her', 'its', 'their',
  'and', 'or', 'but', 'if', 'so', 'yet', 'for', 'nor', 'of', 'to', 'in', 'on', 'at', 'by', 'with', 'from',
  'into', 'onto', 'upon', 'about', 'above', 'below', 'after', 'before', 'during', 'until', 'while', 'as',
  'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'has', 'have', 'had', 'do', 'does', 'did',
  'will', 'would', 'can', 'could', 'should', 'may', 'might', 'must', 'who', 'whom', 'whose', 'which',
  'today', 'yesterday', 'tomorrow', 'now', 'here', 'there', 'then', 'email', 'phone', 'address', 'username',
  'url', 'name', 'person', 'contact', 'document', 'report', 'file', 'record', 'data', 'user', 'customer',
  'employee', 'applicant', 'student', 'company', 'team', 'group', 'system', 'department', 'ministry',
  'university', 'school', 'college', 'institute', 'organization', 'organisation', 'corporation', 'inc',
  'ltd', 'llc', 'corp', 'privacy', 'policy', 'update', 'financial', 'services', 'united', 'states',
  'health', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  'english', 'spanish', 'french', 'german', 'hindi', 'indian', 'american', 'british', 'online', 'digital',
  'portal', 'server', 'client', 'admin', 'support', 'service', 'account', 'order', 'room', 'number', 'id',
]);

function trimContextName(value) {
  const words = String(value || '').trim().split(/[ \t]+/);
  const kept = [];
  for (const w of words) {
    if (NON_NAME_WORDS.has(w.replace(/[.,;:!?"']+$/g, '').toLowerCase())) break;
    kept.push(w);
  }
  return kept.length >= 2 ? kept.join(' ') : '';
}

// Order matters: an earlier match wins when two overlap.
const HIGH_PRIORITY_ID_RULES = [
  ['PAN', /\b[A-Z]{5}\d{4}[A-Z]\b/g],
  ['CARD', /(?<![+\d])\d(?:[ -]?\d){12,18}(?!\d)/g, luhn],
  ['BANK', /(?:account|a\/c|acct)\s*(?:no\.?|number)?\s*(?:is|[:=])?\s*(\d{9,18})\b/gi],
  ['AADHAAR', /(?<![+\d])[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}(?!\d)/g],
];

const RULES = [
  ['EMAIL', /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g],
  ['URL', /(?:https?:\/\/)?(?:www\.)?(?:linkedin\.com\/in|github\.com|instagram\.com|twitter\.com|x\.com|facebook\.com)\/[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*/gi],
  ['URL', /\b(?:https?:\/\/|www\.)[^\s<>"',;]+/gi, null, (v) => v.replace(/[.,;:!?)]+$/, '')],
  ['PHONE', /(?<![\w+])(?:\+91[ -]?|0)?[6-9]\d{4}[ -]?\d{5}(?!\d)|(?<![\w+])\+\d{1,3}(?:[ -]?\d{2,5}){2,4}(?!\d)/g],
  ['USERNAME', /(?:user ?name|user ?id|login|handle)\s*(?:is|[:=])\s*@?([A-Za-z0-9_]+(?:[.-][A-Za-z0-9_]+)*)/gi],
  ['USERNAME', /(?<![\w@./*])@[A-Za-z][A-Za-z0-9_]{2,}/g],
  ['ADDRESS', /(?:[Aa]ddress\s*[:=-]\s*|[Ll]ives? at |[Rr]esiding at )([^\n.;|]{8,90})/g],
  ['ADDRESS', /\b(?:[Ff]lat|[Hh]ouse|[Pp]lot)\s*(?:[Nn]o\.?)?\s*\d+[^\n.;|]{5,80}/g],
  ['PERSON', /\b(?:my\s+name\s+is|contact\s+person\s*[:=-]|(?:full\s+)?name\s*[:=-]|belongs\s+to|submitted\s+by|prepared\s+by|approved\s+by|signed\s+by)[ \t]+([A-Za-z][A-Za-z'-]{1,20}(?:[ \t]+[A-Za-z][A-Za-z'-]{1,20}){1,2})/gi, null, trimContextName],
  ['PERSON', /(?<![A-Za-z])((?:[A-Z][a-z]{1,20}|[A-Z]{2,20})(?:[ \t]+(?:[A-Z][a-z]{1,20}|[A-Z]{2,20})){1,2})(?=[ \t]+(?:joined|submitted|approved|signed|authored|uploaded|emailed|called|registered|applied|confirmed|contacted)\b)/g, null, trimContextName],
  ['PERSON', new RegExp(`(?:[Mm]y name is|[Nn]ame\\s*[:=-]|Mr\\.?|Mrs\\.?|Ms\\.?|Dr\\.?)[ \\t]+(${NAME})`, 'g')],
  ['PERSON', new RegExp(`(?:I am|I'm|[Cc]ustomer|[Cc]aller|[Aa]gent|[Ff]rom)[ \\t]+(${FULL_NAME})`, 'g')],
  ['LOCATION', new RegExp(`\\b(?:${PLACES.join('|')})\\b`, 'g')],
];

const CSV_COLUMNS = [
  [/aadhaar|aadhar/i, 'AADHAAR'], [/^pan/i, 'PAN'], [/e-?mail/i, 'EMAIL'],
  [/phone|mobile|contact_?no/i, 'PHONE'], [/address/i, 'ADDRESS'],
  [/user_?name|user_?id|handle/i, 'USERNAME'], [/account/i, 'BANK'], [/card/i, 'CARD'],
  [/^(?:url|website|site|portfolio|link|profile_?url|personal_?url)$/i, 'URL'],
  [/^(?:id|id_?num|id_?number|national_?id|ssn|passport)$/i, 'ID_NUMBER'],
  [/^(full|first|last|customer|student|applicant|employee|person)?[_ ]?name$/i, 'PERSON'],
];

export function getCsvColumnType(headerValue) {
  const h = String(headerValue || '').trim();
  if (!h) return null;
  return CSV_COLUMNS.find(([re]) => re.test(h))?.[1] || null;
}

export const LIVE_CUE = /\b(right now|currently (?:at|near|in)|on my way|reaching|I am at|I'm at|waiting at)\b/i;

function luhn(value) {
  const digits = value.replace(/\D/g, '').split('').reverse().map(Number);
  const sum = digits.reduce((s, d, i) => s + (i % 2 ? (d * 2 > 9 ? d * 2 - 9 : d * 2) : d), 0);
  return sum % 10 === 0;
}

// Returns every cell with its position in the original text.
function csvCells(text) {
  const rows = [[]];
  let start = 0, quoted = false;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    if (i === text.length || (!quoted && (c === ',' || c === '\n'))) {
      let a = start, b = i;
      while (a < b && /[\s"]/.test(text[a])) a++;
      while (b > a && /[\s"]/.test(text[b - 1])) b--;
      rows.at(-1).push({ start: a, end: b, value: text.slice(a, b) });
      if (c === '\n') rows.push([]);
      start = i + 1;
    }
  }
  return rows;
}

export const PLACEHOLDER_SPAN_RE = /^\s*\[[A-Z0-9_]+\]\s*$/;

function isInsidePlaceholder(text, start, end) {
  const openIdx = text.lastIndexOf('[', start);
  if (openIdx === -1) return false;
  const closeIdx = text.indexOf(']', openIdx);
  if (closeIdx === -1 || closeIdx < end - 1) return false;
  return PLACEHOLDER_SPAN_RE.test(text.slice(openIdx, closeIdx + 1));
}

function applyRuleList(text, rules, add) {
  for (const [type, regex, valid, transform] of rules) {
    for (const m of text.matchAll(regex)) {
      const rawCapture = m[1] ?? m[0];
      let value = rawCapture;
      if (transform) {
        value = transform(rawCapture);
        if (!value) continue;
      }
      if (valid && !valid(value)) continue;
      const captureOffset = m[0].lastIndexOf(rawCapture);
      const start = m.index + captureOffset + rawCapture.indexOf(value);
      add(type, start, start + value.trimEnd().length, 'Rule');
    }
  }
}

export function detect(text, { isCsv = false, extra = [] } = {}) {
  const found = [];
  const add = (type, start, end, method) => {
    if (end <= start) return;
    const slice = text.slice(start, end);
    if (PLACEHOLDER_SPAN_RE.test(slice) || isInsidePlaceholder(text, start, end)) return;
    if (found.some((f) => start < f.end && end > f.start)) return;
    found.push({ type, start, end, value: slice, method });
  };

  if (isCsv) {
    const [header = [], ...rows] = csvCells(text);
    header.forEach((h, col) => {
      const type = getCsvColumnType(h.value);
      if (type) rows.forEach((r) => r[col] && add(type, r[col].start, r[col].end, 'CSV column'));
    });
  }
  // High-specificity financial/government ID rules take priority over generic ML PHONE spans
  applyRuleList(text, HIGH_PRIORITY_ID_RULES, add);
  extra.forEach((e) => add(e.type, e.start, e.end, 'Model'));
  applyRuleList(text, RULES, add);

  // A name found once is redacted everywhere it appears.
  for (const person of found.filter((f) => f.type === 'PERSON')) {
    for (let i = text.indexOf(person.value); i !== -1; i = text.indexOf(person.value, i + 1)) {
      add('PERSON', i, i + person.value.length, 'Repeat');
    }
  }
  return found.sort((a, b) => a.start - b.start);
}
