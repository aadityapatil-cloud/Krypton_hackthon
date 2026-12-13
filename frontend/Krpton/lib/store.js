// Small JSON file store with a hash-chained audit log. Raw PII values are
// never written: only redacted text and keyed hashes. Single server only.
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const FILE = path.join(process.cwd(), 'data', 'db.json');
const SECRET = process.env.PII_HASH_SECRET || 'dev-only-secret';

export const RETENTION_DAYS = Number(process.env.RETENTION_DAYS || 90);
export const exists = () => existsSync(FILE);
export const newId = () => randomUUID().slice(0, 8);
const empty = () => ({ documents: [], audit: [], settings: { mode: 'token' } });

export function read() {
  return exists() ? JSON.parse(readFileSync(FILE, 'utf8')) : empty();
}

export function write(db) {
  mkdirSync(path.dirname(FILE), { recursive: true });
  writeFileSync(FILE + '.tmp', JSON.stringify(db));
  renameSync(FILE + '.tmp', FILE);
}

export function hashValue(value) {
  let v = String(value).trim().toLowerCase().replace(/\s+/g, ' ');
  if (/^\+?[\d\s-]+$/.test(v)) {
    v = v.replace(/\D/g, '');
    if (v.length === 12 && v.startsWith('91')) v = v.slice(2);
  }
  return createHmac('sha256', SECRET).update(v).digest('hex');
}

const digest = ({ hash, ...entry }) => createHash('sha256').update(JSON.stringify(entry)).digest('hex');

export function log(db, category, title, detail, status, time = new Date().toISOString()) {
  const entry = { time, category, title, detail, status, prev: db.audit.at(-1)?.hash || 'start' };
  entry.hash = digest(entry);
  db.audit.push(entry);
}

export function chainValid(audit) {
  return audit.every((e, i) => e.hash === digest(e) && e.prev === (i ? audit[i - 1].hash : 'start'));
}
