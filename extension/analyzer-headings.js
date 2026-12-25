export const HEADINGS = 'h1, h2, h3, h4, h5, h6, [role="heading"]';
export const NAV_FOOTER = 'nav, footer, [role="navigation"], [role="contentinfo"]';
export const MAIN_LANDMARK = 'main, [role="main"], section, article, dialog, [role="dialog"]';
export const CONTROLS = 'input:not([type=hidden]), select, textarea';
const SECTION = 'section, article';
const ASIDE = 'aside, [role="complementary"], [role="banner"]';
const LINKS = 'a, [role="link"]';
const CALLS = `${LINKS}, button, [role="button"]`;

// What a title or a call to register opens with. Signing up for a newsletter creates no account.
const REGISTRATION = new RegExp('^(?:(?:(?:新規|無料)*(?:会員|メンバー|ユーザー?|アカウント)[のを]?(?:新規|無料)?|(?:新規|無料)+)登録|(?:新規|無料)*アカウント[のを]?(?:新規|無料)?作成|' +
  '(?:(?:account|member|user) )?(?:sign[ -]?up|registration)\\b|register\\b|create (?:(?:an?|your|my|new|free) )*account\\b)' +
  '(?! (?:for|to) .*\\b(?:newsletters?|mailing lists?|updates|offers|deals)\\b)');
// Titles that do not keep the fields for the registrant: they name whose data they register.
const REGISTERS_OTHER = /^(?:\w+ )?regist(?:er|ration)\b[^(\-–—]*\b(?:shipping|billing|delivery|recipient|address|guardian|parent|child|spouse|emergency)/;
// A step number or marker before a caption is not part of its subject.
const CAPTION_PREFIX = /^(?:(?:step|ステップ|手順) ?\d+(?: ?(?:of|\/) ?\d+)?(?: ?[:.)、\-–—])? ?|\(?\d+[.):、] ?|[*※・]+ ?)/;
// A caption that only counts steps or pages says nothing about the form.
const STEP_CAPTION = /^[([]?(?:(?:step|page|ステップ|ページ|手順) ?\d+(?: ?(?:of|\/) ?\d+)?|第? ?\d+ ?(?:of|\/) ?\d+ ?(?:ステップ|ページ)?|第? ?\d+ ?(?:ステップ|ページ)目?)[)\]]?$/;
// Other calls to register, and what the same words may link to instead: a sign-in service, or a text about the registration.
const CALL = /^(?:(?:今すぐ|まずは)?(?:無料で?|新規)*登録(?:$|は|する|して)|今すぐ.*登録|会員になる|(?:join|get started|become a member)\b)/;
const NO_CALL = /\b(?:with|using|via|terms|policy|guide|help)\b|[^料]で(?:新規|会員)*登録|規約|流れ|方法|について|ガイド|ヘルプ/;

export const normalized = (text) => String(text || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
export const captionSubject = (text) => normalized(text).replace(CAPTION_PREFIX, '');
export const registrationText = (text) => REGISTRATION.test(text);
export function isRegistrationCaption(text) {
  const subject = captionSubject(text);
  return (registrationText(subject) || /^create (?:an? |your )?profile/.test(subject)) && !REGISTERS_OTHER.test(subject);
}
export const isStepCaption = (heading) => STEP_CAPTION.test(normalized(heading.textContent));
export const precedes = (node, other) => !!(node.compareDocumentPosition(other) & 4);

// Results for one form, kept by what they say about a node.
export function memo(cache, kind, node, compute) {
  const results = cache[kind] ??= new Map();
  if (!results.has(node)) results.set(node, compute());
  return results.get(node);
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
// Controls that take data. A button or a hidden control makes no part of the page a form.
export const fieldsIn = (node) => [...node.querySelectorAll(CONTROLS)].filter((control) => !/^(?:submit|button|reset|image)$/.test(control.type) && visible(control));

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

// The outermost block around the node that does not hold the form, or null for a node directly in an ancestor of the form.
function blockBeside(node, form) {
  let block = node.parentElement;
  if (block.contains(form)) return null;
  while (!block.parentElement.contains(form)) block = block.parentElement;
  return block;
}

export const isAside = (heading, form) => !!beside(heading, ASIDE, form);
export const isLinked = (heading) => !!heading.closest(LINKS) || !!heading.querySelector(LINKS);
// Only a heading of the upper ranks titles a registration, while any may speak against one.
export const isTitle = (heading) => headingRank(heading) <= 3;
export const registers = (heading) => isTitle(heading) && registrationText(captionSubject(heading.textContent)) && !heading.closest(NAV_FOOTER) && !isLinked(heading);

export const hasFields = (node, cache) => memo(cache, 'fields', node, () => fieldsIn(node).length > 0);
const firstField = (form, cache) => memo(cache, 'first', form, () => fieldsIn(form)[0]);
// True for a heading before the form, or in it before its first field.
export function opens(heading, form, cache) {
  const start = form.contains(heading) ? firstField(form, cache) : form;
  return !start || precedes(heading, start);
}

// A link or button that leads to a registration elsewhere. Tabs and the page's own menu do not.
function offersRegistration(node, cache) {
  return memo(cache, 'offers', node, () => [node, ...node.querySelectorAll(CALLS)].some((call) => {
    if (!call.matches(CALLS) || (call.form && call.type !== 'button')) return false;
    const text = normalized(call.textContent).replace(/^.*\?|^[^\p{L}\d]+/u, '').trim();
    return (registrationText(text) || CALL.test(text)) && !NO_CALL.test(text) &&
      !call.closest(`${NAV_FOOTER}, [role="tab"], [aria-current]`) && !ineligibleReason(call);
  }));
}

// A heading advertises a registration instead of titling one when its block, or what follows up to the next heading of its rank, offers it.
export function advertises(heading, form, cache) {
  let part = heading;
  if (!form.contains(heading)) part = blockBeside(heading, form) || heading;
  else while (part.parentElement !== form && !hasFields(part.parentElement, cache)) part = part.parentElement;
  const ends = (node) => node.contains(form) || (form.contains(node) && hasFields(node, cache)) || memo(cache, 'rank', node, () =>
    Math.min(...headingsIn(node).concat(node.matches(HEADINGS) ? node : []).map(headingRank))) <= headingRank(heading);
  do {
    if (offersRegistration(part, cache)) return true;
    part = part.nextElementSibling;
  } while (part && !ends(part));
  return false;
}

// A section around the form, or without one the form itself, is titled as a registration by a heading of its own before the fields.
const isTitled = (form, own, cache) => memo(cache, 'titled', own || form, () => headingsIn(own || form).some((heading) =>
  (form.contains(heading) || heading.closest(SECTION) === own) && registers(heading) && visible(heading) && !isAside(heading, form) &&
  opens(heading, form, cache) && !advertises(heading, form, cache)));

// A section beside the form speaks for itself when it has a form or fields. Otherwise it may speak against the form or own it, unless a section
// around the form is titled as a registration. For the form it only speaks as a page hero: one top heading with nothing but steps below it,
// no links, and no other heading at the form.
function isSectionApart(section, form, veto, cache) {
  if (hasFields(section, cache) || [...section.querySelectorAll('form')].some((other) => !ineligibleReason(other))) return true;
  if (!veto) {
    const headings = headingsIn(section).filter(visible);
    const [top, ...others] = topHeadings(headings);
    return !top || others.length > 0 || headingRank(top) !== 1 || headings.some((heading) => heading !== top && !isStepCaption(heading)) ||
      [...section.querySelectorAll(LINKS)].some(visible) ||
      headingsIn(blockBeside(form, section) || form).some((heading) => !isStepCaption(heading) && visible(heading));
  }
  let own = form.closest(SECTION);
  do {
    if (isTitled(form, own, cache)) return true;
    own = own?.parentElement?.closest(SECTION);
  } while (own && !own.contains(section));
  return false;
}

// Navigation, footers, site headers, other forms, and asides or unrelated sections beside the form do not describe it.
// A header is that of the site directly in the body, with a menu, or beside the landmark that holds the form. Any other is that of a card.
function apartFrom(node, form, veto, cache) {
  if (node.closest(NAV_FOOTER) || node.closest('form') || isAside(node, form)) return true;
  const header = beside(node, 'header', form);
  if (header && !header.closest(MAIN_LANDMARK) && (header.parentElement === form.ownerDocument.body ||
    form.closest(MAIN_LANDMARK) || header.querySelector('nav, [role="navigation"]'))) return true;
  const section = beside(node, SECTION, form);
  return !!section && memo(cache, veto ? 'vetoApart' : 'apart', section, () => isSectionApart(section, form, veto, cache));
}

// Outside the containers of the form alone, a heading that shares its block with another eligible form, or comes before one, belongs to that form.
function titlesAnotherForm(heading, form, others, cache) {
  const block = blockBeside(heading, form) || heading;
  return memo(cache, 'taken', block, () => others.some((other) => block.contains(other) || (precedes(block, other) && precedes(other, form))));
}

// The headings in the form, directly in its ancestors, or in a title block beside that path: one with a single top heading besides step captions.
// `includeAllBlocks` adds those of the other blocks, and `veto` those of sections and of the whole page that can speak against the form but not for it.
export function formHeadings(form, includeAllBlocks = false, veto = includeAllBlocks, cache = {}) {
  const outer = formContainers(form).pop();
  const root = (veto && form.ownerDocument.body) || outer;
  const others = root === outer ? [] : [...root.querySelectorAll('form')].filter((other) => other !== form && !ineligibleReason(other));
  const isTitleBlock = (block) => {
    const top = topHeadings(headingsIn(block).filter((other) => !apartFrom(other, form, veto, cache) && visible(other)));
    return top.length === 1 || top.filter((heading) => !isStepCaption(heading)).length === 1;
  };
  return headingsIn(root).filter((heading) => {
    if (form.contains(heading)) return true;
    if (apartFrom(heading, form, veto, cache)) return false;
    if (others.length && !outer.contains(heading) && titlesAnotherForm(heading, form, others, cache)) return false;
    const block = includeAllBlocks ? null : blockBeside(heading, form);
    return !block || memo(cache, veto ? 'vetoTitle' : 'title', block, () => isTitleBlock(block));
  });
}
