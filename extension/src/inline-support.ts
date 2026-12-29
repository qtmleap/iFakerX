import { normalizePasswordPolicy } from './generator-core.ts';
import { localized, type LocalizedText } from './page-notice.ts';
import type { AddressRole, FieldRole, FillResult, NameRole } from './analyzer-types.ts';
import type { InlinePolicy } from './page-types.ts';

export const INLINE_ADDRESS_ROLES: readonly FieldRole[] = ['postal', 'prefecture', 'city', 'town'];
export const INLINE_NAME_ROLES: readonly FieldRole[] = ['family', 'given', 'fullName', 'familyKana', 'givenKana', 'fullKana', 'username'];
export const INLINE_VALUE_KEYS = { postal: 'postalCode', prefecture: 'prefecture', city: 'city', town: 'town' } as const satisfies Record<AddressRole, string>;
export const INLINE_CANDIDATE_KEYS = ['family', 'given', 'fullName', 'familyKana', 'givenKana', 'fullKana', 'username', 'password', 'birthday'] as const satisfies readonly (NameRole | 'password' | 'birthday')[];

// The page script cannot load the catalogs, so this is the wording of confirm_fill and inline_notice_* in _locales.
const CONFIRM_MESSAGES: LocalizedText = { en: 'iFakerX: Fill the empty fields of this form with dummy data?', ja: 'iFakerX：このフォームの空欄にダミーデータを入力しますか？' };
const NOTICE_MESSAGES = {
  partial: { en: 'iFakerX: Some fields could not be filled. Check the form before you continue.', ja: 'iFakerX：入力できなかった項目があります。続ける前にフォームを確認してください。' },
  unfilled: { en: 'iFakerX: Nothing was filled because the page changed or does not accept the data. Reload the page to try again.',
    ja: 'iFakerX：ページが変化したか、データを受け付けないため、何も入力しませんでした。再試行するにはページを再読み込みしてください。' },
} as const satisfies Record<string, LocalizedText>;
export type FillNotice = keyof typeof NOTICE_MESSAGES;

export const confirmMessageFor = (language: string | undefined): string => localized(CONFIRM_MESSAGES, language);
export const noticeMessageFor = (notice: FillNotice, language: string | undefined): string => localized(NOTICE_MESSAGES[notice], language);

/** What to tell about a fill, or null when every planned field was written. Fields the settings leave out are never listed as skipped. */
export function noticeForFill(result: FillResult): FillNotice | null {
  if (result.ok && result.skipped.length === 0) return null;
  return result.filled?.length ? 'partial' : 'unfilled';
}

export function inlinePolicyKey(value: unknown): string {
  if (!value || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(inlinePolicyKey).join(',')}]`;
  return JSON.stringify(Object.keys(value).sort().map((key) => [key, inlinePolicyKey((value as Record<string, unknown>)[key])]));
}

// What the signup analysis reads besides the form itself: its headings, labels, title, and what may cover or hide it.
const FORM_EVIDENCE = 'form,input,select,textarea,label,h1,h2,h3,[role=heading],title,dialog,style';
const VISIBILITY_ATTRIBUTES = ['class', 'style', 'hidden', 'inert', 'aria-hidden', 'disabled'];
const holdsEvidence = (node: Node) => node.nodeType === 1 && ((node as Element).matches(FORM_EVIDENCE) || !!(node as Element).querySelector(FORM_EVIDENCE));

// Whether a mutation can turn a page without a usable form into one with it. Without any form nothing else matters.
export function mayRevealForm(document: Document, { type, target, attributeName, addedNodes, removedNodes }: MutationRecord): boolean {
  if (!document.querySelector('form')) return false;
  const element = target.nodeType === 1 ? target as Element : target.parentElement;
  if (element?.closest(FORM_EVIDENCE)) return true;
  if (type === 'attributes') return VISIBILITY_ATTRIBUTES.includes(attributeName!) && !!element!.querySelector('form');
  return type === 'childList' && [...addedNodes, ...removedNodes].some(holdsEvidence);
}

// The root elements carry the state of the whole page, so their first change is worth one more look.
export function changesPageState(document: Document, { type, target }: MutationRecord): boolean {
  return type === 'attributes' && (target === document.documentElement || target === document.body);
}

export function validPasswordPolicy(value: unknown): boolean {
  if (value === undefined) return true;
  try { normalizePasswordPolicy(value); return true; } catch { return false; }
}

// Whether a policy allows the page that it was read for to be filled, and is itself consistent.
export function validInlinePolicy(value: InlinePolicy | null, origin: string | null): value is InlinePolicy {
  return !!value && value.origin === origin && value.enabled === true &&
    (value.excluded === undefined || value.excluded === false) &&
    ['manual', 'focus', 'load'].includes(value.trigger) && ['confirm', 'auto'].includes(value.mode) &&
    typeof value.autoApproved === 'boolean' && typeof value.fillPassword === 'boolean' &&
    typeof value.fillTel === 'boolean' && (value.mode !== 'auto' || value.autoApproved === true) &&
    (value.trigger !== 'manual' || value.mode === 'confirm') &&
    validPasswordPolicy(value.passwordPolicy) &&
    (value.nameStyle === undefined || ['any', 'male', 'female', 'neutral'].includes(value.nameStyle));
}

export function visibleControl(document: Document, control: Element | null, inViewport = false): boolean {
  // Other elements have none of the properties of an input, which then are undefined.
  const element = control as HTMLInputElement | null;
  const window = document.defaultView!;
  if (!element || !element.isConnected || element.ownerDocument !== document || element.disabled || element.readOnly ||
    element.closest('[hidden],[inert],fieldset[disabled]') || element.type === 'hidden') return false;
  for (let ancestor: Element | null = element; ancestor; ancestor = ancestor.parentElement) {
    const style = window.getComputedStyle(ancestor);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
  }
  const bounds = element.getBoundingClientRect();
  if (bounds.width <= 0 || bounds.height <= 0) return false;
  if (!inViewport) return true;
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft || 0;
  const top = viewport?.offsetTop || 0;
  return bounds.right > left && bounds.bottom > top && bounds.left < left + (viewport?.width || window.innerWidth) &&
    bounds.top < top + (viewport?.height || window.innerHeight);
}

export function nextFocusable(document: Document, previous: EventTarget | null, backwards: boolean): HTMLElement | null {
  const elements = [...document.querySelectorAll<HTMLElement>('input,select,textarea,button,a[href],area[href],[tabindex],[contenteditable="true"]')]
    .filter((element) => element.tabIndex >= 0 && visibleControl(document, element) && !element.closest('dialog[open]'));
  const ordered = elements.map((element, index) => ({ element, index, priority: element.tabIndex > 0 ? element.tabIndex : Infinity }))
    .sort((left, right) => left.priority - right.priority || left.index - right.index).map((entry) => entry.element);
  const previousIndex = ordered.indexOf(previous as HTMLElement);
  return previousIndex >= 0 ? ordered[previousIndex + (backwards ? -1 : 1)] || null : null;
}
