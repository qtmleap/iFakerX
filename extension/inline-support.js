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

// What the signup analysis reads besides the form itself: its headings, labels, title, and what may cover or hide it.
const FORM_EVIDENCE = 'form,input,select,textarea,label,h1,h2,h3,[role=heading],title,dialog,style';
const VISIBILITY_ATTRIBUTES = ['class', 'style', 'hidden', 'inert', 'aria-hidden', 'disabled'];
const holdsEvidence = (node) => node.nodeType === 1 && (node.matches(FORM_EVIDENCE) || !!node.querySelector(FORM_EVIDENCE));

// Whether a mutation can turn a page without a usable form into one with it. Without any form nothing else matters.
export function mayRevealForm(document, { type, target, attributeName, addedNodes, removedNodes }) {
  if (!document.querySelector('form')) return false;
  const element = target.nodeType === 1 ? target : target.parentElement;
  if (element?.closest(FORM_EVIDENCE)) return true;
  if (type === 'attributes') return VISIBILITY_ATTRIBUTES.includes(attributeName) && !!element.querySelector('form');
  return type === 'childList' && [...addedNodes, ...removedNodes].some(holdsEvidence);
}

// The root elements carry the state of the whole page, so their first change is worth one more look.
export function changesPageState(document, { type, target }) {
  return type === 'attributes' && (target === document.documentElement || target === document.body);
}

export function validPasswordPolicy(value) {
  if (value === undefined) return true;
  try { normalizePasswordPolicy(value); return true; } catch { return false; }
}
