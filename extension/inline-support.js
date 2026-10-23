import { normalizePasswordPolicy } from './generator-core.js';

export const INLINE_ADDRESS_ROLES = ['postal', 'prefecture', 'city', 'town'];
export const INLINE_VALUE_KEYS = { postal: 'postalCode', prefecture: 'prefecture', city: 'city', town: 'town' };
export const INLINE_CANDIDATE_KEYS = ['family', 'given', 'fullName', 'familyKana', 'givenKana', 'fullKana', 'username', 'password', 'birthday'];

export function inlineDescription(element) {
  const labels = [...(element.labels || [])].map((label) => label.textContent);
  const aria = element.getAttribute('aria-label');
  if (aria) labels.push(aria);
  const labelledBy = element.getAttribute('aria-labelledby');
  if (labelledBy) for (const identifier of labelledBy.split(/\s+/)) {
    const label = element.ownerDocument.getElementById(identifier);
    if (label) labels.push(label.textContent);
  }
  const placeholder = element.getAttribute('placeholder');
  if (placeholder) labels.push(placeholder);
  const identifier = element.id ? `#${element.id}` : '';
  const name = element.getAttribute('name') ? `[name=${element.getAttribute('name')}]` : '';
  return { target: `${element.localName}${identifier}${name}`.slice(0, 80),
    label: (labels.map((value) => String(value).trim()).find(Boolean) || '').slice(0, 40) };
}

export function inlinePolicyKey(value) {
  if (!value || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(inlinePolicyKey).join(',')}]`;
  return JSON.stringify(Object.keys(value).sort().map((key) => [key, inlinePolicyKey(value[key])]));
}

export function validPasswordPolicy(value) {
  if (value === undefined) return true;
  try { normalizePasswordPolicy(value); return true; } catch { return false; }
}
