export const POINTS = [
  ['Aadhaar / PAN / Card', ['AADHAAR', 'PAN', 'CARD'], 40],
  ['Bank account', ['BANK'], 30],
  ['Address', ['ADDRESS'], 15],
  ['Phone', ['PHONE'], 10],
  ['Email', ['EMAIL'], 10],
  ['Name', ['PERSON'], 5],
  ['Location', ['LOCATION'], 5],
  ['Username / Personal URL', ['USERNAME', 'URL'], 5],
];

export function riskOf(score) {
  return score >= 80 ? 'CRITICAL' : score >= 50 ? 'HIGH' : score >= 20 ? 'MEDIUM' : 'LOW';
}

// Each PII type counts once per document (Aadhaar and PAN count separately).
export function scoreDocument(types, liveCue = false) {
  const has = (t) => types.includes(t);
  let score = POINTS.reduce((s, [, list, p]) => s + list.filter(has).length * p, 0);
  const name = has('PERSON');
  const contact = has('PHONE') || has('EMAIL');
  const gov = has('AADHAAR') || has('PAN') || has('CARD');
  const live = name && has('LOCATION') && liveCue;

  if (name && has('LOCATION')) score += live ? 55 : 45;
  if (name && contact) score += 25;
  if (name && has('ADDRESS')) score += 25;

  let why = 'Personal data found';
  if (!types.length) why = 'No PII found';
  else if (gov) why = score <= 80 ? 'Government ID or card sets minimum score of 80' : 'Government ID or card present';
  else if (live) why = 'Identity + live location (stalking risk)';
  else if (name && has('LOCATION')) why = 'Identity + location';
  else if (name && has('ADDRESS')) why = 'Identity + home address';
  else if (name && contact) why = 'Identity + contact together';
  else if (types.every((t) => t === 'PHONE' || t === 'EMAIL')) why = 'Contact details only';
  else if (types.every((t) => t === 'LOCATION')) why = 'One place name, no identity';

  if (gov) score = Math.max(score, 80);
  score = Math.min(score, 100);
  return { score, risk: riskOf(score), why };
}
