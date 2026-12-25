import { normalizePasswordPolicy } from './generator-core.js';

export const INLINE_ADDRESS_ROLES = ['postal', 'prefecture', 'city', 'town'];
export const INLINE_NAME_ROLES = ['family', 'given', 'fullName', 'familyKana', 'givenKana', 'fullKana', 'username'];
export const INLINE_VALUE_KEYS = { postal: 'postalCode', prefecture: 'prefecture', city: 'city', town: 'town' };
export const INLINE_CANDIDATE_KEYS = ['family', 'given', 'fullName', 'familyKana', 'givenKana', 'fullKana', 'username', 'password', 'birthday'];

const CONFIRM_MESSAGES = Object.freeze({ en: 'Fill with dummy data?', ja: 'ダミーデータを入力しますか？' });

export function confirmMessageFor(language) {
  const primary = typeof language === 'string' ? language.trim().toLowerCase().split(/[-_]/)[0] : '';
  return Object.hasOwn(CONFIRM_MESSAGES, primary) ? CONFIRM_MESSAGES[primary] : CONFIRM_MESSAGES.en;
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
