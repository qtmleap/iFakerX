export const HEADINGS = 'h1, h2, h3, h4, h5, h6, [role="heading"]';
export const NAV_FOOTER = 'nav, footer, [role="navigation"], [role="contentinfo"]';
export const MAIN_LANDMARK = 'main, [role="main"], section, article, dialog, [role="dialog"]';
export const CONTROLS = 'input:not([type=hidden]), select, textarea';
const SECTION = 'section, article';

const REGISTRATION_TITLE = /^(?:新規)?会員登録|^(?:(?:account|member|user) )?(?:sign[ -]?up|create (?:an? |your )?(?:account|profile)|(?:registration|register\b)(?![^(\-–—]*\b(?:shipping|billing|delivery|recipient|address|guardian|parent|child|spouse|emergency)))/;
// A step number or marker before a caption is not part of its subject.
const CAPTION_PREFIX = /^(?:step\s*\d+[:.)]?\s*|\(?\d+[.):]\s*|[*※・]+\s*)/;
// A caption that only counts steps or pages says nothing about the form.
const STEP_CAPTION = /^[([]?(?:(?:step|page|ステップ|ページ|手順) ?\d+(?: ?(?:of|\/) ?\d+)?|第? ?\d+ ?(?:of|\/) ?\d+ ?(?:ステップ|ページ)?|第? ?\d+ ?(?:ステップ|ページ)目?)[)\]]?$/;

export const normalized = (text) => String(text || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
export const captionSubject = (text) => normalized(text).replace(CAPTION_PREFIX, '');
export const isRegistrationCaption = (text) => REGISTRATION_TITLE.test(captionSubject(text));
export function registrationText(text) {
  return /^(?:(?:新規)?(?:会員|メンバー|ユーザー|ユーザ|アカウント)(?:の)?登録|新規登録|sign[ -]?up\b|create (?:an? )?account\b|register(?: an? account)?\b)/.test(text);
}
export const isStepCaption = (heading) => STEP_CAPTION.test(normalized(heading.textContent));
export const precedes = (node, other) => !!(node.compareDocumentPosition(other) & 4);

export function memo(cache, key, compute) {
  if (!cache.has(key)) cache.set(key, compute());
  return cache.get(key);
}

export function hiddenReason(el) {
  const win = el.ownerDocument.defaultView;
  if (el.type === 'hidden' || el.closest('[hidden]')) return 'hidden';
  for (let node = el; node; node = node.parentElement) if (win.getComputedStyle(node).display === 'none') return 'hidden';
  const visibility = win.getComputedStyle(el).visibility;
  if (visibility === 'hidden' || visibility === 'collapse') return 'hidden';
  return null;
}

export function ineligibleReason(el) {
  return hiddenReason(el) || (el.disabled || el.closest('fieldset[disabled]') ? 'disabled' : null) ||
    (el.readOnly ? 'readonly' : null) || (el.closest('[inert]') ? 'inert' : null);
}

const headingsIn = (node) => [...node.querySelectorAll(HEADINGS)];
const visible = (heading) => !hiddenReason(heading);

export const headingRank = (heading) => Number(/^\s*(\d+)\s*$/.exec(heading.getAttribute('aria-level'))?.[1]) ||
  Number(/^h([1-6])$/.exec(heading.localName)?.[1] || 2);

function topHeadings(headings) {
  const ranks = headings.map(headingRank);
  const top = ranks.reduce((least, rank) => Math.min(least, rank), Infinity);
  return headings.filter((heading, index) => ranks[index] === top);
}

// The form and each ancestor below the body that holds no other eligible form, innermost first.
function formContainers(form) {
  const containers = [form];
  for (let node = form.parentElement; node && !node.matches('body, html') &&
    [...node.querySelectorAll('form')].every((other) => other === form || ineligibleReason(other)); node = node.parentElement) containers.push(node);
  return containers;
}

// The outermost element around the node that matches and does not hold the form.
function beside(node, selector, form) {
  let found = null;
  for (let at = node.closest(selector); at && !at.contains(form); at = at.parentElement?.closest(selector)) found = at;
  return found;
}

// The outermost block around the heading that does not hold the form, or null for a heading directly in an ancestor of the form.
export function blockBeside(heading, form) {
  let block = heading.parentElement;
  if (block.contains(form)) return null;
  while (!block.parentElement.contains(form)) block = block.parentElement;
  return block;
}

// The headings that a section around the form, or without one the form itself, has apart from those of nested sections.
const ownHeadings = (form, own) => headingsIn(own || form)
  .filter((heading) => form.contains(heading) || heading.closest(SECTION) === own);

// A section beside the form speaks for itself when it has fields. Otherwise it may speak against the form or own it, unless the form's section
// is titled as a registration. For the form it only speaks as a page hero: one top heading, no links, and no other title at the form.
function isSectionApart(section, form, veto, cache) {
  if (section.querySelector(`form, ${CONTROLS}`)) return true;
  let own = form.closest(SECTION);
  if (!veto) {
    if (section.querySelector('a, [role="link"]') || (own && memo(cache, own, () => ownHeadings(form, own).some(visible)))) return true;
    const top = topHeadings(headingsIn(section).filter(visible));
    return top.length !== 1 || headingRank(top[0]) !== 1;
  }
  do {
    const around = own;
    if (memo(cache, around || form, () => ownHeadings(form, around).some((heading) =>
      (isRegistrationCaption(heading.textContent) || registrationText(captionSubject(heading.textContent))) && visible(heading)))) return true;
    own = own?.parentElement?.closest(SECTION);
  } while (own && !own.contains(section));
  return false;
}

// Navigation, footers, site headers, other forms, and asides or unrelated sections beside the form do not describe it.
function apartFrom(node, form, veto = false, cache = new Map()) {
  if (node.closest(NAV_FOOTER) || node.closest('form') || beside(node, 'aside, [role="complementary"], [role="banner"]', form)) return true;
  const header = beside(node, 'header', form);
  if (header && !header.closest(MAIN_LANDMARK) &&
    (header.parentElement !== form.parentElement || header.parentElement.localName === 'body' || header.querySelector('nav, [role="navigation"]'))) return true;
  const section = beside(node, SECTION, form);
  return !!section && memo(cache, section, () => isSectionApart(section, form, veto, cache));
}

// Directly in the body, a heading that shares its block with another eligible form, or comes before one, belongs to that form.
function titlesAnotherForm(heading, form, others, cache) {
  const block = blockBeside(heading, form) || heading;
  return memo(cache, block, () => others.some((other) => block.contains(other) || (precedes(block, other) && precedes(other, form))));
}

// The headings in the form, directly in its ancestors, or in a title block beside that path: one with a single top heading besides step captions.
// `includeAllBlocks` adds those of the other blocks, and `veto` those of sections and body blocks that can speak against the form but not for it.
export function formHeadings(form, includeAllBlocks = false, veto = includeAllBlocks) {
  const sections = new Map(), titleBlocks = new Map(), bodyBlocks = new Map();
  const outer = formContainers(form).pop();
  const { body } = form.ownerDocument;
  const root = veto && body && outer.parentElement === body ? body : outer;
  const others = root === outer ? [] : [...root.querySelectorAll('form')].filter((other) => other !== form && !ineligibleReason(other));
  const isTitleBlock = (block) => {
    const top = topHeadings(headingsIn(block).filter((other) => !apartFrom(other, form, veto, sections) && visible(other)));
    return top.length === 1 || top.filter((heading) => !isStepCaption(heading)).length === 1;
  };
  return headingsIn(root).filter((heading) => {
    if (form.contains(heading)) return true;
    if (apartFrom(heading, form, veto, sections)) return false;
    if (others.length && !outer.contains(heading) && titlesAnotherForm(heading, form, others, bodyBlocks)) return false;
    const block = includeAllBlocks ? null : blockBeside(heading, form);
    return !block || memo(titleBlocks, block, () => isTitleBlock(block));
  });
}
