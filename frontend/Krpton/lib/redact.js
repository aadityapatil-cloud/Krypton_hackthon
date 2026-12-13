import { replaceWithPlaceholders } from './pipeline.js';

export function redact(text, findings) {
  return replaceWithPlaceholders(text, findings);
}
