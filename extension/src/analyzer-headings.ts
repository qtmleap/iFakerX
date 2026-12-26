import { allTexts, callTexts, hiddenReason, ineligibleReason, isConcealed, isUnseen, labelledNames, labelledNodes, lockReason, normalized, shownTexts, visibleText } from './analyzer-dom.ts';
import { ANYTIME, CALL, CAPTION_PREFIX, CHANGES, CLAUSE, DEMANDS, ELSEWHERE, HERE, LATER, NECESSITY, NECESSITY_NOTE, NOTE, NO_ACCOUNT, NO_CALL, NO_CHANGE, NOW, OWN_OR_OFFERED, PART_CAPTION,
  PERMITS, RECOVERS, REGISTERS_OTHER, REGISTRATION, SERVES, STEP_CAPTION } from './analyzer-heading-patterns.ts';
import type { FormCache, FormControl, HeadingOutline, MemoKind, MemoStore, PageRecord, PageText } from './analyzer-types.ts';
export { CHANGE, CHANGES, JP_CHANGE, NECESSITY, NOTE, PART_CAPTION, PLACE, RESTORE } from './analyzer-heading-patterns.ts';

export const HEADINGS = 'h1, h2, h3, h4, h5, h6, [role="heading"]';
export const NAV_FOOTER = 'nav, footer, [role="navigation"], [role="contentinfo"]';
const MAIN = 'main, [role="main"]';
export const MAIN_LANDMARK = `${MAIN}, section, article, dialog, [role="dialog"]`;
export const CONTROLS = 'input:not([type=hidden]), select, textarea';
const SECTION = 'section, article';
const ASIDE = 'aside, [role="complementary"], [role="banner"]';
const LINKS = 'a, [role="link"]';
const CALLS = `${LINKS}, button, [role="button"], input[type="button"], input[type="submit"]`;

// Japanese words of a name in several parts, without the spaces between them.
export const joined = (text: PageText): string => normalized(text).replace(/([ぁ-ヿ一-鿿]) (?=[ぁ-ヿ一-鿿])/g, '$1');
const isIdle = (text: string): boolean => SERVES.test(text) || (!/忘れ(?!な|ず)|\bforgot/.test(text) && (ELSEWHERE.test(text) || ((LATER.test(text) || ANYTIME.test(text)) && (!RECOVERS.test(text) || PERMITS.test(text)))));
// No caption is longer than this, and to look for its ends would take long.
const CAPTION_LENGTH = 512;
export function isIdleNote(note: string): boolean {
  if (note.length > CAPTION_LENGTH) return false;
  const rest = note.replace(NO_CHANGE, '');
  if (!CHANGES.test(rest)) { if (rest !== note) return true; }
  else if (NOW.test(rest) || (HERE.test(rest) && (RECOVERS.test(rest) || !LATER.test(rest))) ||
    rest.split(CLAUSE).some((part) => (RECOVERS.test(part) || DEMANDS.test(part) || (CHANGES.test(part) && HERE.test(part))) && !isIdle(part))) return false;
  return isIdle(rest);
}
export const captionSubject = (text: PageText): string => normalized(text).replace(CAPTION_PREFIX, '').replace(/[」』》〕]/g, '');
export const registrationText = (text: string): boolean => REGISTRATION.test(text) && !NO_ACCOUNT.test(text) && !REGISTERS_OTHER.test(text.replace(OWN_OR_OFFERED, ''));
export const isRegistrationAction = (text: string): boolean => registrationText(text) || /(?:^|\s|&)sign[ -]?up$|^登録(?:する)?$/.test(text);
export function isRegistrationCaption(text: PageText): boolean {
  const subject = captionSubject(text);
  return registrationText(subject) || /^create (?:an? |your )?profile/.test(subject);
}
// What a heading says as a caption: its text, or the names of it when that has no words.
const hasWords = (text: string): boolean => /[\p{L}\d]/u.test(text);
const captionsOf = (heading: Element): string[] => (hasWords(heading.textContent!) ? [heading.textContent!] : callTexts(heading)).map(joined);
export const isStepCaption = (heading: Element): boolean => captionsOf(heading).some((text) => STEP_CAPTION.test(text));

// What holds for all forms during one look at the page: where its headings, forms and controls stand.
export const readPage = (doc: Document): PageRecord => ({ order: new Map([...doc.querySelectorAll(`${HEADINGS}, form, ${CONTROLS}`)].map((node, index) => [node, index])) });
export function precedes(node: Node, other: Node, cache?: FormCache): boolean {
  const order = cache?.page?.order;
  return order?.has(node) && order.has(other) ? order.get(node)! < order.get(other)! : !!(node.compareDocumentPosition(other) & 4);
}

// Results for one form, or for the page, kept by what they say about a node.
export function memo<T>(cache: MemoStore, kind: MemoKind, node: unknown, compute: () => T): T {
  const results = cache[kind] ??= new Map();
  if (!results.has(node)) results.set(node, compute());
  return results.get(node) as T;
}

const headingsIn = (node: ParentNode): HTMLElement[] => [...node.querySelectorAll<HTMLElement>(HEADINGS)];
const headingsFrom = (node: Element): HTMLElement[] => node.matches(HEADINGS) ? [node as HTMLElement, ...headingsIn(node)] : headingsIn(node);
const visible = (heading: Element): boolean => !hiddenReason(heading);
export const isSearch = (control: FormControl): boolean => control.type === 'search' || /^(?:q|s|query|search|keywords?)$/i.test(control.name) || !!control.closest('search, [role="search"]') ||
  [control.getAttribute('aria-label'), control.getAttribute('placeholder'), ...labelledNames(control), ...[...control.labels || []].map((label) => label.textContent)]
    .some((text) => /^(?:search\b|(?:サイト内)?検索)/.test(normalized(text))) ||
  /(?:^|\/)search(?:[/.?]|$)/i.test(control.form?.getAttribute('action')!);
// Controls that take data. A button or a hidden control makes no part of the page a form.
export const isField = (node: Element): boolean => node.matches(CONTROLS) && !/^(?:submit|button|reset|image)$/.test((node as FormControl).type) && visible(node);
export const fieldsIn = (node: ParentNode): FormControl[] => [...node.querySelectorAll<FormControl>(CONTROLS)].filter(isField);

export const headingRank = (heading: Element): number => Number(/^\s*(\d+)\s*$/.exec(heading.getAttribute('aria-level')!)?.[1]) ||
  Number(/^h([1-6])$/.exec(heading.localName)?.[1] || 2);

// The name or logo of a site, which often tells what it sells: a top heading outside the form that is a link to a page or has no words of its own.
// It must state an owner. One without words over the data of the form in its section titles that instead, unless it is a link or a registration
// heading follows, and one that names the form is no logo. A link beside what the heading shows, such as one for help, makes none.
const PAGE_LINK = 'a[href]:not([href^="#"])';
export function isBrand(heading: HTMLElement, form: HTMLFormElement, cache: FormCache): boolean {
  if (headingRank(heading) !== 1 || form.contains(heading) || labelledNodes(form).includes(heading)) return false;
  const words = hasWords(heading.textContent!), links = [...heading.querySelectorAll(PAGE_LINK)], section = heading.closest(SECTION);
  const graphics = (node: Element): number => node.querySelectorAll('img, svg').length, shown = graphics(heading);
  // A graphic beside the link that is marked as a decoration says nothing.
  const isDecorated = (link: Element): boolean => [...heading.querySelectorAll('img, svg')].every((node) => link.contains(node) || node.matches('[alt=""]') || node.closest('[aria-hidden="true"]')) &&
    callTexts(heading).every((text) => callTexts(link).includes(text));
  const isFullLink = (link: Element): boolean => (words ? normalized(link.textContent) === normalized(heading.textContent) : shown > 0) &&
    (graphics(link) === shown || (words && isDecorated(link)));
  return !!heading.closest(PAGE_LINK) || links.some(isFullLink) || (!words && !links.length &&
    (!([...form.elements] as FormControl[]).some((control) => section?.contains(control) && isDataField(control)) || titlesIn(form, section, cache).some((other) => precedes(heading, other))));
}

function topHeadings(headings: HTMLElement[]): HTMLElement[] {
  const ranks = headings.map(headingRank);
  const top = ranks.reduce((least, rank) => Math.min(least, rank), Infinity);
  return headings.filter((heading, index) => ranks[index] === top);
}

// The eligible forms in a node. They are the same for every form, so each node is asked once while the page is read.
const formsIn = (node: Element, cache: FormCache): HTMLFormElement[] => memo(cache.page ?? cache, 'forms', node, () => [...node.querySelectorAll('form')].filter((form) => !ineligibleReason(form)));
// The form and each ancestor below the body that holds no other eligible form, innermost first.
function formContainers(form: HTMLFormElement, cache: FormCache): HTMLElement[] {
  const containers: HTMLElement[] = [form];
  for (let node = form.parentElement; node && !node.matches('body, html') && formsIn(node, cache).every((other) => other === form); node = node.parentElement) containers.push(node);
  return containers;
}

// The outermost element around the node that matches and does not hold the form.
function beside(node: Element, selector: string, form: Element): Element | null {
  let found: Element | null = null;
  for (let at: Element | null | undefined = node.closest(selector); at && !at.contains(form); at = at.parentElement?.closest(selector)) found = at;
  return found;
}

// The outermost block around the node that does not hold the form, or null for a node directly in an ancestor of the form.
export function blockBeside(node: Element, form: Element): HTMLElement | null {
  let block = node.parentElement!;
  if (block.contains(form)) return null;
  while (!block.parentElement!.contains(form)) block = block.parentElement!;
  return block;
}

export const isAside = (heading: Element, form: Element): boolean => !!beside(heading, ASIDE, form);
export const isLinked = (heading: Element): boolean => !!heading.closest(LINKS) || !!heading.querySelector(LINKS);
// Only a heading of the upper ranks titles a registration, while any may speak against one.
export const isTitle = (heading: Element): boolean => headingRank(heading) <= 3;
export const registers = (heading: Element): boolean => isTitle(heading) && registrationText(captionSubject(visibleText(heading))) && !heading.closest(NAV_FOOTER) && !isLinked(heading);

export const hasFields = (node: ParentNode, cache: FormCache): boolean => memo(cache, 'fields', node, () => fieldsIn(node).length > 0);
// A form that only searches, chooses or switches something, such as a language, or repeats what it knows, takes no data that a heading could be about.
export const isData = (control: FormControl): boolean => control.localName !== 'select' && !/^(?:checkbox|radio|range|color)$/.test(control.type) && !lockReason(control) && !isSearch(control);
export const isDataField = (control: FormControl): boolean => isField(control) && isData(control);
export const takesData = (node: ParentNode, cache: FormCache): boolean => memo(cache, 'data', node, () => fieldsIn(node).some(isData));
const firstField = (form: HTMLFormElement, cache: FormCache): FormControl | undefined => memo(cache, 'first', form, () => fieldsIn(form)[0]);
// True for a heading before the form, or in it before its first field.
export function opens(heading: Element, form: HTMLFormElement, cache: FormCache): boolean {
  const start = form.contains(heading) ? firstField(form, cache) : form;
  return !start || precedes(heading, start, cache);
}

// True for a link within the page to the form, a part of it or a block around it. A block with the link itself is only the page.
function leadsTo(form: HTMLFormElement, call: Element): boolean {
  const id = /^#(.+)/.exec(call.closest('[href]')?.getAttribute('href')!)?.[1];
  const target = id && form.ownerDocument.getElementById(id);
  return !!target && (form.contains(target) || (target.contains(form) && !target.contains(call)));
}

// A link or button that leads to a registration elsewhere. Tabs, switches, links to the form and the page's own menu do not.
function offersRegistration(node: Element, form: HTMLFormElement, cache: FormCache): boolean {
  return memo(cache, 'offers', node, () => [node, ...node.querySelectorAll(CALLS)].some((call) => {
    if (!call.matches(CALLS) || ((call as FormControl).form && (call as FormControl).type !== 'button')) return false;
    return callTexts(call).map((text) => text.replace(/^.*\?|^[^\p{L}\d]+/u, '').trim()).some((text) => (registrationText(text) || CALL.test(text)) && !NO_CALL.test(text)) &&
      !call.closest(`${NAV_FOOTER}, [role="tab"], [aria-current]:not([aria-current="false" i]):not([aria-current=""]), [aria-selected="true" i], [aria-pressed="true" i]`) && !leadsTo(form, call) && !ineligibleReason(call);
  }));
}

// The image buttons a form owns, which it does not list itself. The page is read for them once.
export const imagesOf = (form: HTMLFormElement, page: PageRecord): FormControl[] => memo(page, 'images', form.ownerDocument, () => {
  const images = new Map<HTMLFormElement | null, FormControl[]>();
  for (const image of form.ownerDocument.querySelectorAll<FormControl>('input[type=image]')) memo<FormControl[]>({ images }, 'images', image.form, () => []).push(image);
  return images;
}).get(form) ?? [];

// A form that only searches the site is none of those that the page may be about.
export function applicableForm(form: HTMLFormElement): boolean {
  return !ineligibleReason(form) && ([...form.elements] as FormControl[]).some((control) =>
    ['text', 'email', 'password', 'tel'].includes(control.type) && !isSearch(control) && !ineligibleReason(control));
}
// True for a group with no other form than this.
export const holdsOnly = (group: Element, form: HTMLFormElement, page: PageRecord): boolean => memo(page, 'grouped', group, () => [...group.querySelectorAll('form')].filter(applicableForm)).every((other) => other === form);
// What the legends of the groups around the form say, and of those around a control of it elsewhere, unless such a group has another form.
// `all` adds the groups in the form. Without it, a group elsewhere only speaks for the form when it holds no fields, which it would speak for alone.
export function legends(form: HTMLFormElement, page: PageRecord, all?: boolean): string[] {
  const groups = new Set<HTMLFieldSetElement>(all ? form.querySelectorAll('fieldset') : []);
  for (const start of [form, ...[...form.elements, ...imagesOf(form, page)].filter((control) => !form.contains(control) && !ineligibleReason(control))]) {
    for (let group: HTMLFieldSetElement | null | undefined = start.closest('fieldset'); group && !groups.has(group); group = group.parentElement?.closest('fieldset')) {
      if (holdsOnly(group, form, page)) groups.add(group);
    }
  }
  return ([...groups].filter((group) => all || group.contains(form) || !hasFields(group, page)).map((group) => group.querySelector(':scope > legend'))
    .filter((legend) => legend && !ineligibleReason(legend)) as Element[]).flatMap(allTexts);
}

// A form that sets a password and submits it as a registration needs none elsewhere.
const isRegistrationForm = (form: HTMLFormElement, cache: FormCache): boolean => memo(cache, 'registration', form, () => fieldsIn(form).some((control) => control.type === 'password') &&
  ([...form.elements, ...imagesOf(form, cache.page ?? cache)] as FormControl[]).some((control) => /^(?:submit|image)$/.test(control.type) && shownTexts(control).some(isRegistrationAction) && !isUnseen(control) && precedes(firstField(form, cache)!, control, cache)));

// A heading advertises a registration instead of titling one when its block, or what follows up to the next heading of its rank or the first field
// of the form, offers it. One that nobody sees titles nothing either.
export function advertises(heading: HTMLElement, form: HTMLFormElement, cache: FormCache): boolean {
  if (isConcealed(heading)) return true;
  if (isRegistrationForm(form, cache)) return false;
  let part: Element | null = heading;
  if (!form.contains(heading)) part = blockBeside(heading, form) || heading;
  else while (part!.parentElement !== form && !hasFields(part!.parentElement!, cache)) part = part!.parentElement;
  const isPart = (node: Element): boolean => !(form.contains(node) && memo(cache, 'field', node, () => isField(node))) &&
    memo(cache, 'rank', node, () => Math.min(...headingsFrom(node).filter(visible).map(headingRank))) > headingRank(heading);
  do {
    if (offersRegistration(part!, form, cache)) return true;
    part = part!.nextElementSibling;
    // Of a block with the form or its first field, only what comes before that follows the heading.
    while (part && (part.contains(form) || (form.contains(part) && hasFields(part, cache)))) part = part.firstElementChild;
  } while (part && isPart(part));
  return false;
}

export const withoutNecessity = (text: string): string => text.length > CAPTION_LENGTH ? text : text.replace(NECESSITY, '').replace(/^[-–—:/|・ *※]+|[-–—:/|・ *※]+$/g, '');
export const isPartCaption = (heading: Element): boolean => captionsOf(heading).some((text) => PART_CAPTION.test(captionSubject(withoutNecessity(` ${captionSubject(text)}`
  .replace(NOTE, (note, inner?: string, behind?: string) => NECESSITY_NOTE.test((inner ?? behind)!) || isIdleNote((inner ?? behind)!) ? '' : note)))));

// The headings that still title the form: a later one of the same or a higher rank starts a part that an earlier one does not cover, unless
// it only counts the steps, or is a part caption of its rank in the form, its section, or the block of the earlier one.
export function lastingTitles(headings: HTMLElement[], form: HTMLFormElement): Set<HTMLElement> {
  const lasting = new Set<HTMLElement>(), farthest = new Map<number, HTMLElement>();
  const own = form.closest(SECTION) || form;
  let least = Infinity;
  for (const heading of headings.reverse()) {
    const rank = headingRank(heading), caption = farthest.get(rank);
    if (least > rank && (!caption || heading.parentElement!.contains(caption))) lasting.add(heading);
    if (isStepCaption(heading)) continue;
    const isPart = isPartCaption(heading);
    if (isPart && !caption && !own.contains(heading)) farthest.set(rank, heading);
    least = Math.min(least, isPart ? rank + 0.5 : rank);
  }
  return lasting;
}

// The headings before the fields that title a section around the form, or without one the form itself, as a registration and that no later one replaces.
const titlesIn = (form: HTMLFormElement, own: Element | null, cache: FormCache): HTMLElement[] => memo(cache, 'titled', own || form, () => [...lastingTitles(headingsIn(own || form).filter((heading) =>
  (form.contains(heading) || (heading.closest(SECTION)!.contains(form) && !heading.closest('form'))) && !heading.closest(NAV_FOOTER) && !ineligibleReason(heading) && !isAside(heading, form) &&
  opens(heading, form, cache) && !(registers(heading) && advertises(heading, form, cache))), form)].filter(registers));

// True for a heading between the section and the form that names something besides a step.
function isInterrupted(section: Element, form: HTMLFormElement): boolean {
  for (let node = section; !node.contains(form); node = node.parentElement!) {
    for (let next = node.nextElementSibling; next && !next.contains(form); next = next.nextElementSibling) {
      if (headingsFrom(next).some((heading) => !isStepCaption(heading) && !heading.closest(`${NAV_FOOTER}, form`) && !isAside(heading, form) && visible(heading))) return true;
    }
  }
  return false;
}

// A section beside the form speaks for itself when it has a form or fields. When its fields are those of the form alone, it speaks for that one.
// Without any it may speak against the form or own it, unless a section around the form is titled as a registration. For the form it only speaks
// as a page hero: one top heading with nothing but steps below it, no links, and no other heading before or at the form.
function isSectionApart(section: Element, form: HTMLFormElement, veto: boolean, cache: FormCache): boolean {
  if (veto && takesData(section, cache)) {
    const owners = fieldsIn(section).filter(isData).map((control) => control.form);
    return !owners.includes(form) || owners.some((owner) => owner && owner !== form);
  }
  if (!veto) {
    if (hasFields(section, cache) || formsIn(section, cache).length) return true;
    const headings = headingsIn(section).filter(visible);
    const [top, ...others] = topHeadings(headings);
    return !top || others.length > 0 || headingRank(top) !== 1 || headings.some((heading) => heading !== top && !isStepCaption(heading)) ||
      [...section.querySelectorAll(LINKS)].some(visible) ||
      headingsIn(blockBeside(form, section) || form).some((heading) => !isStepCaption(heading) && visible(heading)) ||
      isInterrupted(section, form);
  }
  if (titlesIn(form, null, cache).length) return true;
  for (let own: Element | null | undefined = form.closest(SECTION); own && !own.contains(section); own = own.parentElement?.closest(SECTION)) {
    if (titlesIn(form, own, cache).length) return true;
  }
  return false;
}

// Navigation, footers, site headers, other forms, and asides or unrelated sections beside the form do not describe it.
// A header is that of the site directly in the body, with a menu, or beside the main part that holds the form. Any other is that of a card.
function apartFrom(node: Element, form: HTMLFormElement, veto: boolean, cache: FormCache): boolean {
  if (node.closest(NAV_FOOTER) || node.closest('form') || isAside(node, form)) return true;
  const header = beside(node, 'header', form);
  if (header && !header.closest(MAIN_LANDMARK) && (header.parentElement === form.ownerDocument.body ||
    form.closest(MAIN) || header.querySelector('nav, [role="navigation"]'))) return true;
  const section = beside(node, SECTION, form);
  return !!section && memo(cache, veto ? 'vetoApart' : 'apart', section, () => isSectionApart(section, form, veto, cache));
}

// The headings of the root in order, with the forms next to each that lay claim to headings, and for each form the headings since the last such form.
// A form claims headings when it takes data, in it or behind it. One without any control may still be about to get its fields.
function readOutline(root: HTMLElement, page: PageRecord): HeadingOutline {
  const headings: HeadingOutline['headings'] = [], claims: HeadingOutline['claims'] = new Map(), spans: HeadingOutline['spans'] = new Map();
  let start = 0, last: HTMLFormElement | undefined;
  for (const node of root.querySelectorAll<HTMLFormElement>(`${HEADINGS}, form`)) {
    if (node.localName !== 'form') { headings.push(node); claims.set(node, [last]); continue; }
    spans.set(node, [start, headings.length]);
    if (ineligibleReason(node) || (node.elements.length && !takesData(node, page) &&
      !([...node.elements] as FormControl[]).some((control) => !node.contains(control) && isDataField(control)))) continue;
    for (; start < headings.length; start += 1) claims.get(headings[start])!.push(node);
    last = node;
  }
  return { headings, claims, spans };
}

// The headings that may be about the form, in order: those since the form before it, its own, and those before a control of it that stands behind it.
// The others belong to another form, as does a heading that shares its block with one.
function nearHeadings(form: HTMLFormElement, root: HTMLElement, cache: FormCache): HTMLElement[] {
  const page = cache.page ?? cache;
  const { headings, claims, spans } = memo(page, 'outline', root, () => readOutline(root, page));
  const [start, end] = spans.get(form) ?? [0, 0], last = [...form.elements].filter((control) => control.matches(CONTROLS)).pop();
  const near = headings.slice(start, end).concat(memo(cache, 'own', form, () => headingsIn(form)));
  if (last && !form.contains(last)) near.push(...headings.slice(near.length + start).filter((heading) => precedes(heading, last, cache)));
  return near.filter((heading) => {
    const block = blockBeside(heading, form);
    return !block || !claims.get(heading)!.some((other) => other && block.contains(other));
  });
}

// The headings in the form, directly in its ancestors, or in a title block beside that path: one with a single top heading besides step captions.
// `includeAllBlocks` adds those of the other blocks, and `veto` those of sections and of the whole page that can speak against the form but not for it.
export function formHeadings(form: HTMLFormElement, includeAllBlocks = false, veto = includeAllBlocks, cache: FormCache = {}): HTMLElement[] {
  const root = (veto && form.ownerDocument.body) || formContainers(form, cache).pop()!;
  const isTitleBlock = (block: Element): boolean => {
    const top = topHeadings(headingsIn(block).filter((other) => !apartFrom(other, form, veto, cache) && visible(other)));
    return top.length === 1 || top.filter((heading) => !isStepCaption(heading)).length === 1;
  };
  return nearHeadings(form, root, cache).filter((heading) => {
    if (form.contains(heading)) return true;
    if (apartFrom(heading, form, veto, cache)) return false;
    const block = includeAllBlocks ? null : blockBeside(heading, form);
    return !block || memo(cache, veto ? 'vetoTitle' : 'title', block, () => isTitleBlock(block));
  });
}
