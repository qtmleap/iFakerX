export const HEADINGS = 'h1, h2, h3, h4, h5, h6, [role="heading"]';
export const NAV_FOOTER = 'nav, footer, [role="navigation"], [role="contentinfo"]';
const MAIN = 'main, [role="main"]';
export const MAIN_LANDMARK = `${MAIN}, section, article, dialog, [role="dialog"]`;
export const CONTROLS = 'input:not([type=hidden]), select, textarea';
const SECTION = 'section, article';
const ASIDE = 'aside, [role="complementary"], [role="banner"]';
const LINKS = 'a, [role="link"]';
const CALLS = `${LINKS}, button, [role="button"], input[type="button"], input[type="submit"]`;

// What follows a Japanese registration when the text is about it, changes it, or is for those who have it.
const JP_ABOUT = '(?:(?:情報|内容)?の?ご?(?:変更|編集|更新|設定|解除|削除|案内|流れ|方法(?!の選択|を選)|手順|規約|メリット|特典|条件|ガイド|ヘルプ|注意|完了|退会)|[がはを]?お?済|について|とは)';
// What a title or a call to register opens with. Signing up for a newsletter creates no account.
const REGISTRATION = new RegExp(`^(?:(?:(?:(?:新規|無料)*(?:会員|メンバー|ユーザー?|アカウント)[のを]?(?:新規|無料)?|(?:新規|無料)+)登録|(?:新規|無料)*アカウント[のを]?(?:新規|無料)?作成)(?!${JP_ABOUT})|` +
  '(?:(?:account|member|user) )?(?:sign[ -]?up|registration)\\b|register\\b|create (?:(?:an?|your|my|new|free) )*account\\b)' +
  '(?!(?: (?:now|today|here|online|free))* (?:for|to) .*\\b(?:newsletters?|mailing lists?|updates|offers|deals)\\b)');
// A text about the registration, or a registration of something other than an account.
const NO_ACCOUNT = new RegExp('^(?:(?:account|member|user) )?(?:sign[ -]?up|register|registration) (?:(?:guide(?:lines?)?|terms|polic(?:y|ies)|rules|faqs?|help|instructions|requirements|benefits|fees?)|' +
  '(?:(?:now|today|here|online|for|an?|the|this|our|your|my|new|free|upcoming|next) )*(?:(?!(?:with|and|or|by|in|to)\\b)\\w+ )?(?:newsletters?|webinars?|events?|conferences?|workshops?|seminars?|sessions?|class(?:es)?|courses?|tournaments?|competitions?|contests?|giveaways?|' +
  'products?|devices?|appliances?|warrant(?:y|ies)|domains?|vehicles?|purchases?|pets?|interest))\\b');
// The name of a place for children, whose possessive is nobody's, unless it is that of the user's children or what follows is data about them.
export const PLACE = "(?<!\\b(?:your|my) )children['’]s (?:hospital|museum|clinic|cent(?:er|re)|theat(?:er|re)|library|place(?! of)|foundation|charity)s?\\b" +
  '(?! (?:\\w[\\w-]* )?(?:(?:record|number|id|portal id|(?:user)?name|account|profile|detail|phone|contact|e-?mail|date[ -]of[ -]birth|birth ?date|birthday(?! part)|(?:log|sign)[ -]?in|password|credential|nickname|dob|pin)s?|(?:address|info)\\w*)\\b)';
// Titles that do not keep the fields for the registrant: they name whose data they register.
const REGISTERS_OTHER = new RegExp('^(?:(?:\\w+ )?regist(?:er|ration)\\b[^(\\-–—]*\\b|(?:(?:\\w+ )?sign[ -]?up(?: for)?|create (?:(?:an?|your|my|new|free) )*account for) (?:(?:an?|the|your|my|new|another) )*)' +
  `(?:shipping|billing|delivery|recipient|address|guardian|parent|(?!${PLACE})child(?:ren)?\\b|spouse|emergency)(?! portal)`);
const OWN_OR_OFFERED = /\be-?mail address|\b(?:free|no|without|save) (?:shipping|billing|delivery)\b/g;
// A step number or marker before a caption is not part of its subject.
const CAPTION_PREFIX = /^(?:(?:step|ステップ|手順) ?\d+(?: ?(?:of|\/) ?\d+)?(?: ?[:.)、\-–—])? ?|\(?\d+[.):、] ?|[*※・■□●○◎◆◇★☆▲△▼▽▶▷「『《〔]+ ?)/;
// A caption that only counts steps or pages says nothing about the form.
const STEP_CAPTION = /^[([]?(?:(?:step|page|ステップ|ページ|手順) ?\d+(?: ?(?:of|\/) ?\d+)?|第? ?\d+ ?(?:of|\/) ?\d+ ?(?:ステップ|ページ)?|第? ?\d+ ?(?:ステップ|ページ)目?)[)\]]?$/;
// Other calls to register, and what the same words may link to instead: a sign-in service, or a text about the registration.
const CALL = new RegExp('^(?:(?:今すぐ|まずは)?(?:無料で?|新規|会員|メンバー|ユーザー?|アカウント)*登録(?:$|は|する|して)|無料でアカウントを?作成|今すぐ.*登録|会員になる|(?:get started|become a member)\\b|' +
  'join\\b(?! (?:(?:our|the|us (?:on|in|at))\\b|.*\\b(?:discord|slack|telegram|newsletter|webinar|waitlist)\\b)))');
const NO_CALL = new RegExp('\\b(?:with|via) (?:(?:your|an?|my) )?(?:google|apple|facebook|meta|github|gitlab|microsoft|twitter|x|line|yahoo|amazon|linkedin|discord|slack|rakuten|sso|saml|passkey|e-?mail|phone)\\b|' +
  '\\b(?:using|terms|policy|guide|help)\\b|[^料分秒]で(?:新規|会員|無料)*登録|規約|流れ|方法|手順|について|とは|済み|ガイド|ヘルプ|メルマガ|の(?:メリット|特典|条件|ご?案内)');

export const normalized = (text) => String(text || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
// Japanese words of a name in several parts, without the spaces between them.
export const joined = (text) => normalized(text).replace(/([ぁ-ヿ一-鿿]) (?=[ぁ-ヿ一-鿿])/g, '$1');
// A note behind the first words of a caption, in brackets or after a mark.
export const NOTE = /(?!^)(?:[([【]([^)\]】]*)[)\]】]?|※(.*))/g;
// What is done to login data or an account that exists. An advice not to forget it is no recovery.
export const JP_CHANGE = '変更|編集|更新|再[設発登作通取]|(?:復旧|回復|復元)(?!用)|リセット|忘れ(?!な|ず)|削除|解除|退会';
export const CHANGE = '(?:reset|chang|updat|edit|recover|forgot|delet)';
export const CHANGES = new RegExp(`${JP_CHANGE}|(?:アカウント|会員|プロフィール)(?:情報)?の?設定|\\b(?:${CHANGE}|restore (?:(?:your|the|my) )?account|` +
  `manage (?:(?:your|the|my) )?(?:(?:user|member|personal|log[ -]?in|sign[ -]?in) )?(?:account|profile|password|credentials|settings|log[ -]?in|sign[ -]?in))|^(?:(?:your|my) )?(?:(?:account|security) )*(?:settings|preferences|security)(?:[.!]|$)`);
// A note that something cannot be changed, or that news are sent, offers no change.
const NO_CHANGE = /(?:変更|編集|更新)(?:は?不可|.{0,5}(?:でき|出来)ません)|\bcan(?:not| not|['’]t) be (?:changed|edited|updated|modified)\b|\b(?:for|send|get|receive|e-?mail|order|news)(?: (?!password|log|sign)\w+){0,2} updates\b(?! (?:to|of)\b)/g;
// One about what the data serves, about later or about a change elsewhere asks for nothing, unless it offers a change on this page. Who forgot
// something is here to recover it.
const SERVES = /[にで](?:使用|使い|利用|必要)[^のな]*$|定期的に|^used\b/;
const LATER = /(?:後|あと)(?:から|で)|登録後(?!の[^はがも可]*$)|\blater\b|\bafter (?:sign|regist)/;
const ANYTIME = /いつでも|\balways\b|any ?time/;
const ELSEWHERE = /マイページ(?:から|で|に)|(?:合わ?せ|連絡|知らせ)(?:$|[、。]|くだ|下さ|から|へ|フォーム|窓口)|\b(?:in|from|via) (?:(?:your|the|my) )?(?:\w+ )?(?:account|profile|settings|dashboard)\b|\bcontact (?:us|support)\b/;
const NOW = /今すぐ|この(?:ページ|画面|フォーム)|\b(?:now|this (?:page|form|screen))\b/;
const HERE = /こちら|ここ|下記|以下(?:の|から)|\b(?:here|below)\b/;
const RECOVERS = /再[設発]|復旧|(?:回復|復元)(?!用)|リセット|忘れ(?!な|ず)|\b(?:reset|recover|forgot|restore (?:(?:your|the|my) )?account)/;
// A recovery at a later time is an offer for then, and without such words a request.
const PERMITS = /(?:再[設発]|復旧|回復|復元|リセット).*(?:でき|出来|可能)|\b(?:can|able)\b.*\b(?:reset|recover|restore)/;
// Where a note goes on to something else. A condition or topic before a comma belongs to what follows.
const CLAUSE = /[.!?;。]|(?<!は|場合|際|時|後|とき|方)、|(?<!(?:^|[.!?;,] ?)(?:to|if|when)\b[^,.]*), (?=you can|always|later|after)|,? (?:and )?(?:then|always (?:use|choose|keep)|(?<=and )(?:sign|log)[ -]?in)\b/;
// To change something, by a verb or by a clause that names nothing else, which no advice behind it takes back.
const DEMANDS = new RegExp('^ ?(?:please )?(?:change|update|edit|delete|manage) (?:your|the|my|password|account|profile|credentials|user|member|personal|log|sign)|^ ?(?:(?:your|my|account|security|password|profile|log[ -]?in|e-?mail) )+(?:settings|preferences|security|changes?|updates?)$|' +
  '(?:[のを]|^(?:パスワード|アカウント|会員|プロフィール|ログイン|登録|メールアドレス)(?:情報|内容)?)(?:変更|編集|更新|削除)(?:する|し|(?:し|致し|いたし)ます|して(?:ください|下さい)?)?$|^(?:アカウント|会員|プロフィール)(?:情報)?の?設定$');
const isIdle = (text) => SERVES.test(text) || (!/忘れ(?!な|ず)|\bforgot/.test(text) && (ELSEWHERE.test(text) || ((LATER.test(text) || ANYTIME.test(text)) && (!RECOVERS.test(text) || PERMITS.test(text)))));
// No caption is longer than this, and to look for its ends would take long.
const CAPTION_LENGTH = 512;
export function isIdleNote(note) {
  if (note.length > CAPTION_LENGTH) return false;
  const rest = note.replace(NO_CHANGE, '');
  if (!CHANGES.test(rest)) { if (rest !== note) return true; }
  else if (NOW.test(rest) || (HERE.test(rest) && (RECOVERS.test(rest) || !LATER.test(rest))) ||
    rest.split(CLAUSE).some((part) => (RECOVERS.test(part) || DEMANDS.test(part) || (CHANGES.test(part) && HERE.test(part))) && !isIdle(part))) return false;
  return isIdle(rest);
}
export const captionSubject = (text) => normalized(text).replace(CAPTION_PREFIX, '').replace(/[」』》〕]/g, '');
export const registrationText = (text) => REGISTRATION.test(text) && !NO_ACCOUNT.test(text) && !REGISTERS_OTHER.test(text.replace(OWN_OR_OFFERED, ''));
export const isRegistrationAction = (text) => registrationText(text) || /(?:^|\s|&)sign[ -]?up$|^登録(?:する)?$/.test(text);
export function isRegistrationCaption(text) {
  const subject = captionSubject(text);
  return registrationText(subject) || /^create (?:an? |your )?profile/.test(subject);
}
// What a heading says as a caption: its text, or the names of it when that has no words.
const hasWords = (text) => /[\p{L}\d]/u.test(text);
const captionsOf = (heading) => (hasWords(heading.textContent) ? [heading.textContent] : callTexts(heading)).map(joined);
export const isStepCaption = (heading) => captionsOf(heading).some((text) => STEP_CAPTION.test(text));

// What holds for all forms during one look at the page: where its headings, forms and controls stand.
export const readPage = (doc) => ({ order: new Map([...doc.querySelectorAll(`${HEADINGS}, form, ${CONTROLS}`)].map((node, index) => [node, index])) });
export function precedes(node, other, cache) {
  const order = cache?.page?.order;
  return order?.has(node) && order.has(other) ? order.get(node) < order.get(other) : !!(node.compareDocumentPosition(other) & 4);
}

// Results for one form, or for the page, kept by what they say about a node.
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

const lockReason = (el) => el.disabled || el.closest('fieldset[disabled]') ? 'disabled' : el.readOnly ? 'readonly' : el.closest('[inert]') ? 'inert' : null;
export const ineligibleReason = (el) => hiddenReason(el) || lockReason(el);
export const inClosedDetails = (el, node) => node.localName === 'details' && !node.open && node !== el && !node.querySelector(':scope > summary')?.contains(el);
// True for what no visitor sees or can use, such as a benefit or a choice in a closed part of the page.
export function isUnseen(el) {
  for (let node = el; node; node = node.parentElement) if (inClosedDetails(el, node) || parseFloat(el.ownerDocument.defaultView.getComputedStyle(node).opacity) === 0) return true;
  return !!ineligibleReason(el);
}

const headingsIn = (node) => [...node.querySelectorAll(HEADINGS)];
const headingsFrom = (node) => node.matches(HEADINGS) ? [node, ...headingsIn(node)] : headingsIn(node);
const visible = (heading) => !hiddenReason(heading);
export const isSearch = (control) => control.type === 'search' || /^(?:q|s|query|search|keywords?)$/i.test(control.name) || !!control.closest('search, [role="search"]') ||
  [control.getAttribute('aria-label'), control.getAttribute('placeholder'), ...labelledNames(control), ...[...control.labels || []].map((label) => label.textContent)]
    .some((text) => /^(?:search\b|(?:サイト内)?検索)/.test(normalized(text))) ||
  /(?:^|\/)search(?:[/.?]|$)/i.test(control.form?.getAttribute('action'));
// Controls that take data. A button or a hidden control makes no part of the page a form.
export const isField = (node) => node.matches(CONTROLS) && !/^(?:submit|button|reset|image)$/.test(node.type) && visible(node);
export const fieldsIn = (node) => [...node.querySelectorAll(CONTROLS)].filter(isField);

export const headingRank = (heading) => Number(/^\s*(\d+)\s*$/.exec(heading.getAttribute('aria-level'))?.[1]) ||
  Number(/^h([1-6])$/.exec(heading.localName)?.[1] || 2);

// The name or logo of a site, which often tells what it sells: a top heading outside the form that is a link to a page or has no words of its own.
// It must state an owner. One without words over the data of the form in its section titles that instead, unless it is a link or a registration
// heading follows, and one that names the form is no logo. A link beside what the heading shows, such as one for help, makes none.
const PAGE_LINK = 'a[href]:not([href^="#"])';
export function isBrand(heading, form, cache) {
  if (headingRank(heading) !== 1 || form.contains(heading) || labelledNames(form, (node) => node).includes(heading)) return false;
  const words = hasWords(heading.textContent), links = [...heading.querySelectorAll(PAGE_LINK)], section = heading.closest(SECTION);
  const graphics = (node) => node.querySelectorAll('img, svg').length, shown = graphics(heading);
  // A graphic beside the link that is marked as a decoration says nothing.
  const isDecorated = (link) => [...heading.querySelectorAll('img, svg')].every((node) => link.contains(node) || node.matches('[alt=""]') || node.closest('[aria-hidden="true"]')) &&
    callTexts(heading).every((text) => callTexts(link).includes(text));
  const isFullLink = (link) => (words ? normalized(link.textContent) === normalized(heading.textContent) : shown > 0) &&
    (graphics(link) === shown || (words && isDecorated(link)));
  return !!heading.closest(PAGE_LINK) || links.some(isFullLink) || (!words && !links.length &&
    (![...form.elements].some((control) => section?.contains(control) && isDataField(control)) || titlesIn(form, section, cache).some((other) => precedes(heading, other))));
}

function topHeadings(headings) {
  const ranks = headings.map(headingRank);
  const top = ranks.reduce((least, rank) => Math.min(least, rank), Infinity);
  return headings.filter((heading, index) => ranks[index] === top);
}

// The eligible forms in a node. They are the same for every form, so each node is asked once while the page is read.
const formsIn = (node, cache) => memo(cache.page ?? cache, 'forms', node, () => [...node.querySelectorAll('form')].filter((form) => !ineligibleReason(form)));
// The form and each ancestor below the body that holds no other eligible form, innermost first.
function formContainers(form, cache) {
  const containers = [form];
  for (let node = form.parentElement; node && !node.matches('body, html') && formsIn(node, cache).every((other) => other === form); node = node.parentElement) containers.push(node);
  return containers;
}

// The outermost element around the node that matches and does not hold the form.
function beside(node, selector, form) {
  let found = null;
  for (let at = node.closest(selector); at && !at.contains(form); at = at.parentElement?.closest(selector)) found = at;
  return found;
}

// The outermost block around the node that does not hold the form, or null for a node directly in an ancestor of the form.
export function blockBeside(node, form) {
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
// A form that only searches, chooses or switches something, such as a language, or repeats what it knows, takes no data that a heading could be about.
export const isData = (control) => control.localName !== 'select' && !/^(?:checkbox|radio|range|color)$/.test(control.type) && !lockReason(control) && !isSearch(control);
export const isDataField = (control) => isField(control) && isData(control);
export const takesData = (node, cache) => memo(cache, 'data', node, () => fieldsIn(node).some(isData));
const firstField = (form, cache) => memo(cache, 'first', form, () => fieldsIn(form)[0]);
// True for a heading before the form, or in it before its first field.
export function opens(heading, form, cache) {
  const start = form.contains(heading) ? firstField(form, cache) : form;
  return !start || precedes(heading, start, cache);
}

// What the elements named by `aria-labelledby` say, one by one and, when there are several, as the one name they make up.
export function labelledNames(el, read = (node) => node.textContent) {
  const names = (el.getAttribute('aria-labelledby') || '').split(/\s+/).map((id) => el.ownerDocument.getElementById(id)).filter(Boolean).map(read);
  return names.length > 1 ? [...names, names.map((name) => Array.isArray(name) ? name[0] ?? '' : name).join(' ')] : names;
}
// What a link or button is called, to the eye and by its accessible names.
export const callTexts = (call) => [call.localName === 'input' ? call.value : call.textContent, call.getAttribute('aria-label'), call.getAttribute('alt'),
  ...labelledNames(call), ...[...call.querySelectorAll('img')].map((image) => image.alt),
  ...[...call.querySelectorAll('svg[aria-label], [role="img"][aria-label]')].map((image) => image.getAttribute('aria-label'))].map(normalized).filter(Boolean);

// True for a link within the page to the form, a part of it or a block around it. A block with the link itself is only the page.
function leadsTo(form, call) {
  const id = /^#(.+)/.exec(call.closest('[href]')?.getAttribute('href'))?.[1];
  const target = id && form.ownerDocument.getElementById(id);
  return !!target && (form.contains(target) || (target.contains(form) && !target.contains(call)));
}

// A link or button that leads to a registration elsewhere. Tabs, switches, links to the form and the page's own menu do not.
function offersRegistration(node, form, cache) {
  return memo(cache, 'offers', node, () => [node, ...node.querySelectorAll(CALLS)].some((call) => {
    if (!call.matches(CALLS) || (call.form && call.type !== 'button')) return false;
    return callTexts(call).map((text) => text.replace(/^.*\?|^[^\p{L}\d]+/u, '').trim()).some((text) => (registrationText(text) || CALL.test(text)) && !NO_CALL.test(text)) &&
      !call.closest(`${NAV_FOOTER}, [role="tab"], [aria-current]:not([aria-current="false" i]):not([aria-current=""]), [aria-selected="true" i], [aria-pressed="true" i]`) && !leadsTo(form, call) && !ineligibleReason(call);
  }));
}

// The image buttons a form owns, which it does not list itself. The page is read for them once.
export const imagesOf = (form, page) => memo(page, 'images', form.ownerDocument, () => {
  const images = new Map();
  for (const image of form.ownerDocument.querySelectorAll('input[type=image]')) memo({ images }, 'images', image.form, () => []).push(image);
  return images;
}).get(form) ?? [];

// A form that only searches the site is none of those that the page may be about.
export function applicableForm(form) {
  return !ineligibleReason(form) && [...form.elements].some((control) =>
    ['text', 'email', 'password', 'tel'].includes(control.type) && !isSearch(control) && !ineligibleReason(control));
}
// True for a group with no other form than this.
export const holdsOnly = (group, form, page) => memo(page, 'grouped', group, () => [...group.querySelectorAll('form')].filter(applicableForm)).every((other) => other === form);
// What the legends of the groups around the form say, and of those around a control of it elsewhere, unless such a group has another form.
// `all` adds the groups in the form. Without it, a group elsewhere only speaks for the form when it holds no fields, which it would speak for alone.
export function legends(form, page, all) {
  const groups = new Set(all ? form.querySelectorAll('fieldset') : []);
  for (const start of [form, ...[...form.elements, ...imagesOf(form, page)].filter((control) => !form.contains(control) && !ineligibleReason(control))]) {
    for (let group = start.closest('fieldset'); group && !groups.has(group); group = group.parentElement?.closest('fieldset')) {
      if (holdsOnly(group, form, page)) groups.add(group);
    }
  }
  return [...groups].filter((group) => all || group.contains(form) || !hasFields(group, page)).map((group) => group.querySelector(':scope > legend'))
    .filter((legend) => legend && !ineligibleReason(legend)).flatMap(callTexts);
}

// A form that sets a password and submits it as a registration needs none elsewhere.
const isRegistrationForm = (form, cache) => memo(cache, 'registration', form, () => fieldsIn(form).some((control) => control.type === 'password') &&
  [...form.elements, ...imagesOf(form, cache.page ?? cache)].some((control) => /^(?:submit|image)$/.test(control.type) && callTexts(control).some(isRegistrationAction) && !ineligibleReason(control) && precedes(firstField(form, cache), control, cache)));

// A heading advertises a registration instead of titling one when its block, or what follows up to the next heading of its rank or the first field
// of the form, offers it.
export function advertises(heading, form, cache) {
  if (isRegistrationForm(form, cache)) return false;
  let part = heading;
  if (!form.contains(heading)) part = blockBeside(heading, form) || heading;
  else while (part.parentElement !== form && !hasFields(part.parentElement, cache)) part = part.parentElement;
  const isPart = (node) => !(form.contains(node) && memo(cache, 'field', node, () => isField(node))) &&
    memo(cache, 'rank', node, () => Math.min(...headingsFrom(node).filter(visible).map(headingRank))) > headingRank(heading);
  do {
    if (offersRegistration(part, form, cache)) return true;
    part = part.nextElementSibling;
    // Of a block with the form or its first field, only what comes before that follows the heading.
    while (part && (part.contains(form) || (form.contains(part) && hasFields(part, cache)))) part = part.firstElementChild;
  } while (part && isPart(part));
  return false;
}

// A caption of the registrant's own data divides a registration instead of replacing its title.
export const PART_CAPTION = /^(?:(?:your|account|basic|personal|user|member|contact|log[ -]?in|sign[ -]?in) )+(?:details|info(?:rmation)?|credentials|profile|name|address)$|^(?:お客様|会員|基本|個人|ご?登録|ユーザー?|アカウント|ログイン|ご?連絡先)の?(?:情報|プロフィール)(?:の?ご?(?:入力|登録))?$/;

// That its fields are required or optional, or may be changed later, makes a caption no other.
// Only for text whose spaces are collapsed, as it looks for the end of each run of them from every space.
export const NECESSITY = /[(\[【]?\s*(?:(?:入力)?(?:必須|任意)(?:項目|事項)?|required|optional|mandatory)\s*[)\]】]?/g;
export const withoutNecessity = (text) => text.length > CAPTION_LENGTH ? text : text.replace(NECESSITY, '').replace(/^[-–—:/|・ *※]+|[-–—:/|・ *※]+$/g, '');
// A note made up of nothing but these words. Any other, such as whose data it is, makes another caption.
const NECESSITY_NOTE = /^(?=.*(?:必須|任意|required|optional|mandatory))(?:[ *※:=.,。のがはにを]|全て|すべて|全|入力|必須|任意|項目|事項|欄|印|マーク|です|となり|になり|ます|all|these|the|an?|fields?|items?|information|are|is|marked|with|by|indicates?|denotes?|means|asterisks?|required|optional|mandatory)+$/;
export const isPartCaption = (heading) => captionsOf(heading).some((text) => PART_CAPTION.test(captionSubject(withoutNecessity(` ${captionSubject(text)}`
  .replace(NOTE, (note, inner, behind) => NECESSITY_NOTE.test(inner ?? behind) || isIdleNote(inner ?? behind) ? '' : note)))));

// The headings that still title the form: a later one of the same or a higher rank starts a part that an earlier one does not cover, unless
// it only counts the steps, or is a part caption of its rank in the form, its section, or the block of the earlier one.
export function lastingTitles(headings, form) {
  const lasting = new Set(), farthest = new Map();
  const own = form.closest(SECTION) || form;
  let least = Infinity;
  for (const heading of headings.reverse()) {
    const rank = headingRank(heading), caption = farthest.get(rank);
    if (least > rank && (!caption || heading.parentElement.contains(caption))) lasting.add(heading);
    if (isStepCaption(heading)) continue;
    const isPart = isPartCaption(heading);
    if (isPart && !caption && !own.contains(heading)) farthest.set(rank, heading);
    least = Math.min(least, isPart ? rank + 0.5 : rank);
  }
  return lasting;
}

// The headings before the fields that title a section around the form, or without one the form itself, as a registration and that no later one replaces.
const titlesIn = (form, own, cache) => memo(cache, 'titled', own || form, () => [...lastingTitles(headingsIn(own || form).filter((heading) =>
  (form.contains(heading) || (heading.closest(SECTION).contains(form) && !heading.closest('form'))) && !heading.closest(NAV_FOOTER) && !ineligibleReason(heading) && !isAside(heading, form) &&
  opens(heading, form, cache) && !(registers(heading) && advertises(heading, form, cache))), form)].filter(registers));

// True for a heading between the section and the form that names something besides a step.
function isInterrupted(section, form) {
  for (let node = section; !node.contains(form); node = node.parentElement) {
    for (let next = node.nextElementSibling; next && !next.contains(form); next = next.nextElementSibling) {
      if (headingsFrom(next).some((heading) => !isStepCaption(heading) && !heading.closest(`${NAV_FOOTER}, form`) && !isAside(heading, form) && visible(heading))) return true;
    }
  }
  return false;
}

// A section beside the form speaks for itself when it has a form or fields. When its fields are those of the form alone, it speaks for that one.
// Without any it may speak against the form or own it, unless a section around the form is titled as a registration. For the form it only speaks
// as a page hero: one top heading with nothing but steps below it, no links, and no other heading before or at the form.
function isSectionApart(section, form, veto, cache) {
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
  for (let own = form.closest(SECTION); own && !own.contains(section); own = own.parentElement?.closest(SECTION)) {
    if (titlesIn(form, own, cache).length) return true;
  }
  return false;
}

// Navigation, footers, site headers, other forms, and asides or unrelated sections beside the form do not describe it.
// A header is that of the site directly in the body, with a menu, or beside the main part that holds the form. Any other is that of a card.
function apartFrom(node, form, veto, cache) {
  if (node.closest(NAV_FOOTER) || node.closest('form') || isAside(node, form)) return true;
  const header = beside(node, 'header', form);
  if (header && !header.closest(MAIN_LANDMARK) && (header.parentElement === form.ownerDocument.body ||
    form.closest(MAIN) || header.querySelector('nav, [role="navigation"]'))) return true;
  const section = beside(node, SECTION, form);
  return !!section && memo(cache, veto ? 'vetoApart' : 'apart', section, () => isSectionApart(section, form, veto, cache));
}

// The headings of the root in order, with the forms next to each that lay claim to headings, and for each form the headings since the last such form.
// A form claims headings when it takes data, in it or behind it. One without any control may still be about to get its fields.
function readOutline(root, page) {
  const headings = [], claims = new Map(), spans = new Map();
  let start = 0, last;
  for (const node of root.querySelectorAll(`${HEADINGS}, form`)) {
    if (node.localName !== 'form') { headings.push(node); claims.set(node, [last]); continue; }
    spans.set(node, [start, headings.length]);
    if (ineligibleReason(node) || (node.elements.length && !takesData(node, page) &&
      ![...node.elements].some((control) => !node.contains(control) && isDataField(control)))) continue;
    for (; start < headings.length; start += 1) claims.get(headings[start]).push(node);
    last = node;
  }
  return { headings, claims, spans };
}

// The headings that may be about the form, in order: those since the form before it, its own, and those before a control of it that stands behind it.
// The others belong to another form, as does a heading that shares its block with one.
function nearHeadings(form, root, cache) {
  const page = cache.page ?? cache;
  const { headings, claims, spans } = memo(page, 'outline', root, () => readOutline(root, page));
  const [start, end] = spans.get(form) ?? [0, 0], last = [...form.elements].filter((control) => control.matches(CONTROLS)).pop();
  const near = headings.slice(start, end).concat(memo(cache, 'own', form, () => headingsIn(form)));
  if (last && !form.contains(last)) near.push(...headings.slice(near.length + start).filter((heading) => precedes(heading, last, cache)));
  return near.filter((heading) => {
    const block = blockBeside(heading, form);
    return !block || !claims.get(heading).some((other) => other && block.contains(other));
  });
}

// The headings in the form, directly in its ancestors, or in a title block beside that path: one with a single top heading besides step captions.
// `includeAllBlocks` adds those of the other blocks, and `veto` those of sections and of the whole page that can speak against the form but not for it.
export function formHeadings(form, includeAllBlocks = false, veto = includeAllBlocks, cache = {}) {
  const root = (veto && form.ownerDocument.body) || formContainers(form, cache).pop();
  const isTitleBlock = (block) => {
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
