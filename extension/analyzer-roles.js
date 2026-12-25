import { NECESSITY, PLACE, blockBeside, callTexts, captionSubject, formHeadings, hasFields, headingRank, hiddenReason, ineligibleReason, isBrand, isData, isField, isPartCaption, isRegistrationCaption,
  isStepCaption, joined, labelledNames, legends, normalized, precedes, readPage, takesData } from './analyzer-headings.js';
export { formHeadings, headingRank, hiddenReason, ineligibleReason };

const ROLE_TEXT = {
  family: '姓 氏 苗字 名字 姓(漢字) lastname familyname surname'.split(' '),
  given: '名 名(漢字) firstname givenname forename'.split(' '),
  fullName: '氏名 名前 お名前 氏名(漢字) お名前(漢字) fullname'.split(' '),
  familyKana: ('セイ せい ミョウジ みょうじ 姓(カナ) 姓(フリガナ) 姓(ふりがな) 姓カナ 姓フリガナ フリガナ(姓) ふりがな(姓) フリガナ(セイ) ふりがな(せい) カナ(セイ) 姓(セイ) 姓(せい) ' +
    'セイ(カナ) せい(ふりがな) lastnamekana familynamekana lastnamefurigana').split(' '),
  givenKana: ('メイ めい 名(カナ) 名(フリガナ) 名(ふりがな) 名カナ 名フリガナ フリガナ(名) ふりがな(名) フリガナ(メイ) ふりがな(めい) カナ(メイ) 名(メイ) 名(めい) メイ(カナ) ' +
    'めい(ふりがな) firstnamekana givennamekana firstnamefurigana').split(' '),
  fullKana: ('フリガナ ふりがな カナ 氏名(フリガナ) 氏名(ふりがな) 氏名(カナ) お名前(フリガナ) お名前(ふりがな) お名前(カナ) フリガナ(カナ) ふりがな(ふりがな) fullnamekana ' +
    'furigana kana').split(' '),
  username: 'ユーザー名 ユーザ名 ユーザーid ユーザid ログインid username userid loginid'.split(' '),
  postal: ['郵便番号', '〒'], prefecture: ['都道府県'], city: ['市区町村'], town: '町名 町域 大字'.split(' '),
  tel: '電話番号 お電話番号 携帯電話番号 携帯番号 携帯電話 tel'.split(' '),
  unsupported: '住所 住所1 住所2 ご住所 ご住所1 ご住所2'.split(' '),
};
const ATTR_ROLE = {
  family_name: 'family', last_name: 'family', lastname: 'family',
  given_name: 'given', first_name: 'given', firstname: 'given',
  family_kana: 'familyKana', given_kana: 'givenKana', username: 'username', user_name: 'username',
};
const AUTOCOMPLETE_ROLE = {
  'family-name': 'family', 'given-name': 'given', name: 'fullName', username: 'username',
  'postal-code': 'postal', 'address-level1': 'prefecture', 'address-level2': 'city', 'address-line1': 'town', tel: 'tel',
};
for (const field of ('street-address address-line2 address-line3 address-level3 address-level4 tel-national ' +
  'tel-area-code tel-local tel-local-prefix tel-local-suffix tel-country-code tel-extension').split(' ')) AUTOCOMPLETE_ROLE[field] = 'unsupported';
const AC_MODIFIERS = 'shipping billing home work mobile fax pager webauthn'.split(' ');
// Shipping and billing.
const SCOPE_MODIFIERS = AC_MODIFIERS.slice(0, 2);
export const isScoped = (el) => (el.getAttribute('autocomplete') || '').toLowerCase().split(/\s+/).some((token) => SCOPE_MODIFIERS.includes(token));
export const ROLE_ORDER = ('family given fullName familyKana givenKana fullKana username birthday tel town city prefecture ' +
  'postal newPassword confirmPassword').split(' ');
export const KANA_ROLES = ['familyKana', 'givenKana', 'fullKana'];
export const ADDRESS_ROLES = ['postal', 'prefecture', 'city', 'town'];
export const ADDRESS_VALUE_KEYS = { postal: 'postalCode', prefecture: 'prefecture', city: 'city', town: 'town' };

// Only annotations made up entirely of these format words are dropped; the script they ask for (カナ, ふりがな, 漢字) stays.
const NEED = '(?:必須|任意)';
const HYPHEN = 'ハイフン(?:なし|無し|不要)';
const FORMAT_NOTE = new RegExp(`^(?:${NEED}[・、,/]?)?(?:全角(カタカナ|カナ|フリガナ|ひらがな|ふりがな|かな|漢字)?|半角(?:英数字?|英字|数字)?(?:[・、,/]?${HYPHEN})?|${HYPHEN})` +
  `(?:で)?(?:入力|のみ)?(?:[・、,/]?${NEED})?$`);
const SCRIPTS = { カタカナ: '(カナ)', カナ: '(カナ)', フリガナ: '(カナ)', ひらがな: '(ふりがな)', ふりがな: '(ふりがな)', かな: '(ふりがな)', 漢字: '(漢字)' };
export function textKey(text) {
  return String(text || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '')
    .replace(/[(\[【]([^()[\]【】]*)[)\]】]/g, (whole, note) => {
      const match = FORMAT_NOTE.exec(note.replace(/[*※]/g, ''));
      return match ? SCRIPTS[match[1]] || '' : whole;
    })
    .replace(NECESSITY, '')
    .replace(/[*＊※:：]/g, '');
}
const TEXT_INDEX = new Map(Object.entries(ROLE_TEXT).flatMap(([role, texts]) => texts.map((text) => [textKey(text), role])));
const HALF_WIDTH_ROLES = ['username', 'postal', 'tel'];

// A label asking for a width that our value for the role does not have is not recognized.
function labelRole(text) {
  const role = TEXT_INDEX.get(textKey(text));
  if (!role || role === 'unsupported') return role;
  return String(text).normalize('NFKC').includes(HALF_WIDTH_ROLES.includes(role) ? '全角' : '半角') ? undefined : role;
}

export function autocompleteTokens(el) {
  const autocomplete = el.getAttribute('autocomplete');
  if (autocomplete === null) return null;
  return autocomplete.toLowerCase().split(/\s+/).filter((token) => token && !token.startsWith('section-') && !AC_MODIFIERS.includes(token));
}

function autocompleteRole(el) {
  const tokens = autocompleteTokens(el);
  if (!tokens || !tokens.length) return undefined;
  const field = tokens[tokens.length - 1];
  if (field === 'on' || field === 'off') return undefined;
  return AUTOCOMPLETE_ROLE[field] || null;
}

// A registration title never makes these the registrant's own.
const PARTY_NOUN = "(?:address(?:es)?|details|info(?:rmation)?|contact|name|first|last|e-?mail|phone|post(?:al| ?code)|country|zip|city)";
const JP_DESTINATION = '(?:緊急(?:時の?|の)?ご?連絡|配送|届け?|送[付り]|請求|勤務)先|受取人';
const JP_DATA = '(?:配送|請求)(?:情報|住所)';
const JP_KIN = '保護者|親権者|両親|家族|配偶者|子(?:供|ども|様|さ[まん])';
const JP_FOR = '様?(?:の方|用)?';
const JP_PARALLEL = '(?:配送情報|配送住所|請求情報|請求住所|電話番号|お?名前|氏名|メールアドレス)';
// Data that the title says is not needed is not asked for. A waiver of only a part of it (建物名のみ不要) still asks for the rest.
const JP_WAIVED = `(?!(?:情報|id|名)?(?:・${JP_PARALLEL})?(?:の?ご?(?:入力|登録|作成))?[はの]?不要)`;
const JP_ALWAYS = new RegExp(`${JP_DESTINATION}|${JP_DATA}${JP_WAIVED}|(?:${JP_KIN})様?の?(?:ご?(?:連絡先|住所|(?:基本|個人|会員|登録|ユーザー?|アカウント|ログイン)?情報)|アカウント(?![もは])|(?:ログイン|ユーザー?)?(?:id|名(?![義札入簿]))|プロフィール|生年月日|パスワード|お?(?:氏名|名前|電話(?:番号)?)|メール(?:アドレス)?)${JP_WAIVED}|` +
  `(?:[([【/:]|[-–—])[おご]?(?:${JP_KIN})${JP_FOR}(?=[)\\]】]|$)`);
// Whose data a field asks for. These only count as a scope: a registration title may mention them for other reasons.
const OTHER_PARTY = new RegExp(`${JP_DESTINATION}|${JP_DATA}|${JP_KIN}`);
const PARTY = '(?:shipping|billing|delivery|recipient)';
const RELATIVE = '(?:(?:legal )?guardian|parent|child(?:ren)?|spouse)';
const ANYONE = `(?:${PARTY}|${RELATIVE})`;
const DETERMINERS = '(?:(?:an?|the|your|my|new|another) )*';
const WARD = '(?:child(?:ren)?|guardian|spouse)';
const OWNED = `\\b${ANYONE}(?:['’]?s)? ${PARTY_NOUN}\\b|\\b${WARD}(?:['’]?s)? (?:profile|account|birth(?:day|date)?(?! cent)|date[ -]of[ -]birth|(?:full|legal|user) ?name|(?:user ?)?id|(?:log|sign)[ -]?in|password)\\b|\\bemergency[- ]contacts?\\b`;
// Stated ownership, which a registration title does not override: any possessive, or a party that ends it after a delimiter.
const OWNED_PHRASE = new RegExp(`${OWNED}|\\b${ANYONE}['’]s\\b|[-–—:(/] ?${ANYONE}s?(?: ?(?:and|or|&|/) ?${ANYONE}s?)?[ *]*(?:[()]|$)`);
// A possessive with what belongs to its owner, which speaks of someone else wherever a registration names it.
const OWNED_DATA = new RegExp(`\\b${ANYONE}(?:['’]s|s['’]) (?:[\\w-]+ )?(?:${PARTY_NOUN}|(?:account|profile|date|birth(?:day)?|(?:log|sign)[ -]?in|user ?name|password)s?)\\b`);
const REGISTERING = /\b(?:regist(?:er|ration)|sign[ -]?up|enroll?(?:ment)?|create (?:[\w-]+ ){0,3}(?:account|profile))\b/;
// The name of a place for children, with or without a brand or a city before it, is no owner.
const PLACES = new RegExp(PLACE, 'g');
// A registration title may offer or waive these without asking for them, or say that a parent registers: `Register (Parent)`.
const PROMO = new RegExp(`\\b(?:free|no|without|save) (?:shipping|billing|delivery)(?: (?:info|information|details|address(?:es)?))?\\b|(?:\\(|\\bregister ?[-–—]) ?parents?\\b\\)?$`, 'g');
// In order: the caption's subject, what it registers, a trailing shipping/billing, a possessive or noun phrase, an owner named after of/for or a delimiter.
const PARTY_PHRASE = new RegExp(`^(?:(?:your|the) )?${ANYONE}\\b|^register ${DETERMINERS}${ANYONE}\\b|\\b${PARTY}[^a-z]*$|` +
  `${OWNED}|(?:\\b(?:of|for)\\b|[(\\[【/:]|[-–—])\\s*(?:(?:your|the|an?)\\s+)?${RELATIVE}(?:['’]?s)?\\b`);
const PARTY_ATTRIBUTE = new RegExp(`(?:^|[^a-z0-9])(?:${PARTY}|guardian|parent|spouse|emergency|(?:ship|bill|child)(?:[^a-z0-9]|to))`);

// A caption of nothing but relatives, a recipient, shipping or billing, which no description of an offer is.
const KIN = `(?:(?:legal)?guardian|parent|child(?:ren)?|spouse|recipient|shipping|billing|delivery)s?(?:['’]s?)?|[おご]?(?:${JP_KIN})${JP_FOR}`;
const PARTY_ALONE = new RegExp(`^(?:your|the)?(?:${KIN})(?:(?:and|or|または|もしくは|及び|[/&・,、とか])(?:${KIN}))*$`);
const isAlone = (text) => PARTY_ALONE.test(textKey(captionSubject(text)));
// In a panel of several offers these name a benefit, not an owner.
const isOffer = (text) => /^(?:(?:shipping|billing|delivery)(?:and|or|[/&・,、])?)+$/.test(textKey(captionSubject(text)));

function namesOtherParty(text) {
  const subject = captionSubject(text).replace(PLACES, '');
  return OTHER_PARTY.test(subject.replace(/ /g, '')) || PARTY_PHRASE.test(subject);
}
// A registration of someone else, in a heading, a page title or a submit button.
// A parent may register for themselves, so only what a registration is of or for counts, or the party that ends its caption.
const REGISTERS_PARTY = new RegExp(`^(?:register|enroll?|sign[ -]?up) ${DETERMINERS}(?!parent account)(?:${ANYONE}|emergency contact)\\b(?! portal)|` +
  `^${WARD} registration\\b|^create ${DETERMINERS}${WARD}(?:['’]?s)? account\\b|` +
  `^(?:regist(?:er|ration)|enroll?|sign[ -]?up|create ${DETERMINERS}(?:free )?account) (?:of|for) (?:(?:the )?${WARD}\\b(?!['’])|(?:(?:an?|your|my|new|another) )+${WARD}\\b)(?! (?:portal|care))|` +
  `^[おご]?(?:${JP_KIN}|${JP_DESTINATION})${JP_FOR}(?:情報)?[のを]?(?:(?:新規|会員)*登録|(?:新規|無料)*アカウント[のを]?(?:新規)?(?:登録|作成))(?!は?不要)`);
const ownsFields = (text) => {
  const phrase = joined(text).replace(PLACES, ''), subject = captionSubject(phrase);
  return REGISTERS_PARTY.test(subject) || isAlone(subject) || JP_ALWAYS.test(phrase.replace(/ /g, '')) || OWNED_PHRASE.test(isRegistrationCaption(phrase) ? phrase.replace(PROMO, '') : phrase);
};
const SITE_NAME = new RegExp(` ?\\| ?| [-–—] (?=[^|–—:-]*(?<!\\b${ANYONE})['’]s (?!${PARTY_NOUN}\\b))`);
// A title from each of its parts on, for the name of a site before it. Only the start of a title is read, as each part repeats the rest.
const TITLE_LENGTH = 512;
export const tails = (text, delimiter) => text.slice(0, TITLE_LENGTH).split(delimiter).map((_, index, parts) => captionSubject(parts.slice(index).join(' - ')));
// The name of the site beside it says nothing, before or behind it.
export function registersOther(text) {
  const title = joined(text).slice(0, TITLE_LENGTH).replace(PLACES, '');
  return (REGISTERING.test(title) && OWNED_DATA.test(title)) || title.split(SITE_NAME).flatMap((part) => tails(part, / ?: ?| [-–—/] /))
    .some((part) => REGISTERS_PARTY.test(part) || (isRegistrationCaption(part) && ownsFields(part)));
}
const statesOtherOwner = (text) => registersOther(text) || ownsFields(text);
const titlesOtherParty = (text) => statesOtherOwner(text) || (!isRegistrationCaption(text) && namesOtherParty(text));
const attributeOfOtherParty = (node) => ['name', 'id'].some((name) =>
  PARTY_ATTRIBUTE.test((node.getAttribute(name) || '').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()));

// The headings that may cover fields of the form, last first, each with the block that holds its fields, or none when no heading is foreign.
// One of several top headings in a block may only advertise, so it must name whose data it is. One that does looks past controls that take no data
// for its fields, unless it says nothing else over a choice. A caption of a step or a part ends nothing but earlier fields.
function headingParts(form) {
  const cache = { page: readPage(form.ownerDocument) };
  const headings = formHeadings(form, true, true, cache);
  const grouped = legends(form, cache.page).some(titlesOtherParty);
  if (grouped || !headings.some((heading) => callTexts(heading).some(titlesOtherParty))) return { cache, grouped, parts: [] };
  const titles = new Set(formHeadings(form, false, true, cache));
  const fields = [...form.elements].filter((control) => isField(control) && isData(control));
  const isPanel = (heading) => !form.contains(heading) && callTexts(heading).every(isOffer) && headings.some((other) => blockBeside(heading, form)?.contains(other) &&
    headingRank(other) === headingRank(heading) && !callTexts(other).some((text) => isOffer(text) || isRegistrationCaption(text)) && !isStepCaption(other) && !isPartCaption(other));
  const parts = headings.map((heading, index) => {
    const texts = callTexts(heading), owner = texts.some(statesOtherOwner);
    const holds = (node) => takesData(node, cache) || (form.contains(node) && hasFields(node, cache) && (!owner || (texts.some(isAlone) && !!node.querySelector('select, [type=radio]'))));
    let block = ineligibleReason(heading) ? null : heading.parentElement;
    while (block && !holds(block)) block = block.parentElement;
    return block && { heading, block, rank: headingRank(heading), foreign: !isPanel(heading) && (owner || (titles.has(heading) && !isBrand(heading, form) && texts.some(titlesOtherParty))),
      ends: !(isStepCaption(heading) || isPartCaption(heading)) || (index > 0 && fields.some((control) => precedes(headings[index - 1], control, cache) && precedes(control, heading, cache))) };
  });
  return { cache, parts: parts.filter(Boolean).reverse() };
}

// A heading covers what follows it, up to the end of the block that holds its fields or the next heading of its rank.
// `scan` keeps the headings of each form while the page is read once, so it must not outlive a write.
function underForeignHeading(el, scan = new Map()) {
  const { form } = el;
  if (!form) return false;
  if (!scan.has(form)) scan.set(form, headingParts(form));
  const { cache, grouped, parts } = scan.get(form);
  if (grouped) return true;
  let least = Infinity;
  for (const { heading, block, rank, foreign, ends } of parts) {
    if (rank >= least || !precedes(heading, el, cache) || !block.contains(el)) continue;
    if (foreign) return true;
    if (ends) least = rank;
  }
  return false;
}

// True when a control, a group around it or the heading over it asks for the data of a recipient, payer or relative.
function belongsToOtherParty(el, scan) {
  if (attributeOfOtherParty(el) || labelTexts(el).some(namesOtherParty)) return true;
  if (el.form && (attributeOfOtherParty(el.form) || labelTexts(el.form, false).some(titlesOtherParty))) return true;
  for (let node = el.parentElement; node && node !== el.form; node = node.parentElement) {
    const caption = node.localName === 'tr' ? node.querySelector(':scope > th') :
      node.localName === 'dd' ? node.previousElementSibling : node.querySelector(':scope > legend');
    if ([...labelTexts(node, false), ...(caption ? callTexts(caption) : [])].some(titlesOtherParty)) return true;
    if (node.localName === 'fieldset' && attributeOfOtherParty(node)) return true;
  }
  return underForeignHeading(el, scan);
}

// `scoped` is stated by the tokens alone, `foreign` by the page around the control.
export function autocompleteContext(el, scan) {
  const tokens = (el.getAttribute('autocomplete') || '').toLowerCase().split(/\s+/).filter(Boolean);
  const sections = tokens.filter((token) => token.startsWith('section-')).join(',');
  return { sections, scoped: isScoped(el), foreign: belongsToOtherParty(el, scan) };
}

// The choices of a select wrapped in its own label are not part of the label.
function labelText(node) {
  if (!node.querySelector('select, datalist')) return node.textContent;
  const copy = node.cloneNode(true);
  for (const choices of copy.querySelectorAll('select, datalist')) choices.remove();
  return copy.textContent;
}

export function labelTexts(el, includePlaceholder = true) {
  const out = [];
  if (el.labels?.forEach) for (const label of el.labels) out.push(labelText(label));
  const aria = el.getAttribute('aria-label');
  if (aria) out.push(aria);
  out.push(...labelledNames(el, labelText));
  const placeholder = el.getAttribute('placeholder');
  if (includePlaceholder && placeholder) out.push(placeholder);
  return out;
}

// Transient validation messages in a label are not its meaning, but a label holding nothing else stays ambiguous, not empty.
function settledLabelText(node) {
  if (!node) return '';
  const copy = node.cloneNode(true);
  for (const message of copy.querySelectorAll('[role="alert"], [role="status"], [aria-live]')) message.remove();
  return copy.textContent.trim() ? copy.textContent : node.textContent;
}

export function settledLabels(el) {
  return [...el.labels || []].map(settledLabelText).concat(el.getAttribute('aria-label') || '',
    (el.getAttribute('aria-labelledby') || '').split(/\s+/).map((id) => settledLabelText(el.ownerDocument.getElementById(id)))
  ).map(normalized).filter(Boolean);
}

// The whole label must ask for an address or its confirmation: further words may ask for a username or a code instead.
const EMAIL_LABEL = new RegExp('^(?:confirm|repeat|re-?enter)?(?:e-?mail(?:address)?|メールアドレス|電子メール)' +
  '(?:[([【・]?(?:confirm(?:ation)?|repeat|again|re-?enter|確認(?:用|のため)?(?:再入力)?|再入力用?)[)\\]】]?)?$');
export const isEmailLabel = (text) => EMAIL_LABEL.test(textKey(text));

const isTextInput = (el) => el.localName === 'input' && el.type === 'text';
// A text control whose label asks for an email address is one, whatever its tokens and name say.
export const isEmailText = (el) => isTextInput(el) && settledLabels(el).some(isEmailLabel);

export const CODE_TEXT = /verification|verify|otp|code|確認(?:コード|番号)|認証(?:コード|番号)|ワンタイムパスワード/;
const USER_NAME = /user ?name|user ?id|ユーザー? ?(?:名|id)/;
// A login ID is another identity too, but `ログインID（メールアドレス）` still asks for the address.
export const USERNAME_TEXT = new RegExp(`${USER_NAME.source}|login ?id|ログイン ?id`);
export const ALTERNATIVE_TEXT = /\bor\b|\/|または|もしくは/;
export const unmarked = (text) => text.replace(/\s+/g, ' ').replace(NECESSITY, ' ').replace(/^[\s*※:・]+/, '');

// A bracketed note after the address's own name explains it, unless the note offers something else.
const PURPOSE_NOTE = /^((?:e-?mail(?: address)?|メールアドレス|電子メール) ?)[(\[【]([^)\]】]*)[)\]】]/;
const withoutPurpose = (text) => unmarked(text).replace(PURPOSE_NOTE,
  (whole, heading, note) => ALTERNATIVE_TEXT.test(note) ? whole : heading);

// Too loose to write an address by, but enough to know that a generated username does not belong there.
function mentionsEmail(el) {
  const texts = labelTexts(el).map((text) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' '));
  return isTextInput(el) && texts.some((text) => /e-?mail|メール/.test(text)) &&
    !texts.some((text) => CODE_TEXT.test(text) || USER_NAME.test(withoutPurpose(text)));
}

function birthdayRole(el) {
  const labels = labelTexts(el).map(textKey).filter(Boolean);
  const meanings = labels.map(label => label.replace(/\(?yyyy\/mm\/dd\)?/g, '')).filter(Boolean);
  const birthdayWords = '生年月日 誕生日 birthday birthdate dateofbirth dob'.split(' ');
  const semanticMeanings = labelTexts(el, false).map(textKey).map(label => label.replace(/\(?yyyy\/mm\/dd\)?/g, '')).filter(Boolean);
  const identifiers = [el.name, el.id].filter(Boolean).map(value => value.toLowerCase().replace(/[_-]/g, ''));
  const tokens = autocompleteTokens(el);
  const field = tokens?.[tokens.length - 1];
  const birthday = field === 'bday' || semanticMeanings.some(value => birthdayWords.includes(value)) || identifiers.some(value => birthdayWords.includes(value));
  if (!birthday) return undefined;
  // A date picker has a fixed value format, so only its meaning must be stated, and a name alone does not state it.
  const formatKnown = el.type === 'date' ? field === 'bday' || semanticMeanings.length > 0 : labels.some(value => value.includes('yyyy/mm/dd'));
  if (meanings.some(value => !birthdayWords.includes(value)) ||
    [el.name, el.id].some(value => ATTR_ROLE[value?.toLowerCase()]) ||
    identifiers.some(value => /delivery|shipping|reservation|appointment/.test(value)) ||
    (field && !['bday', 'on', 'off'].includes(field)) ||
    !formatKnown) return { role: null };
  return { role: 'birthday', source: field === 'bday' ? 'autocomplete' : 'label' };
}

function statedRole(el) {
  const birthday = birthdayRole(el);
  if (birthday !== undefined) return birthday;
  const ac = autocompleteRole(el);
  if (ac !== undefined) {
    const tokens = autocompleteTokens(el);
    return { role: ac, source: 'autocomplete', line1: tokens[tokens.length - 1] === 'address-line1' };
  }
  const roles = new Set();
  let kana = 'kata';
  const texts = labelTexts(el);
  for (const text of texts) {
    const role = labelRole(text);
    if (role) {
      roles.add(role);
      if (/[ぁ-ゖ]/.test(text) && !/[ァ-ヶ]/.test(text)) kana = 'hira';
    }
  }
  const hasExplicitLabel = texts.some((text) => textKey(text) !== '');
  if (!hasExplicitLabel || roles.size > 0) {
    for (const attribute of [el.getAttribute('name'), el.id]) {
      const attributeRole = attribute && ATTR_ROLE[attribute.toLowerCase()];
      if (attributeRole) roles.add(attributeRole);
    }
  }
  if (roles.size > 1) return { role: null, ambiguous: true, candidates: [...roles] };
  if (roles.size === 0) return { role: null };
  return { role: [...roles][0], source: 'label', kana };
}

// `email`: a username control wanting an address, so no name fits. It and `emailLabel` (a strict email label) are signup evidence.
export function resolveRole(el) {
  const resolved = statedRole(el);
  const emailText = isEmailText(el);
  return { ...resolved, emailLabel: emailText || (isTextInput(el) && isEmailLabel(el.getAttribute('placeholder'))),
    ...(resolved.role === 'username' && (emailText || mentionsEmail(el)) ? { email: true } : {}) };
}

const OFF_SCREEN = -500;
const pixels = (value) => /%\s*$/.test(value) ? 0 : parseFloat(value) || 0;

// The declared shift by transforms. Browsers report a matrix here, whatever the page wrote.
function translation(style) {
  const [, kind, list] = /(matrix3d|matrix|translate(?:3d|X|Y)?)\(([^)]*)\)/i.exec(style.transform) ?? [];
  const values = (list ?? '').split(',').map(pixels);
  const [x = 0, y = 0] = kind === 'matrix' ? values.slice(4) : kind === 'matrix3d' ? values.slice(12) :
    /y$/i.test(kind ?? '') ? [0, values[0]] : values;
  const [alongX = 0, alongY = 0] = (style.translate || '').split(' ').map(pixels);
  return [x + alongX, y + alongY];
}

function offScreen(el, style) {
  const positioned = ['absolute', 'fixed', 'relative'].includes(style.position);
  const [x, y] = translation(style);
  const before = [x, y, pixels(style.marginLeft), pixels(style.marginTop), ...(positioned ? [pixels(style.left), pixels(style.top)] : [])];
  const beyond = [-x, ...(positioned ? [pixels(style.right)] : [])];
  if (![...before, ...beyond].some((shift) => shift <= OFF_SCREEN)) return false;
  // A slider may shift a wide track while its current slide stays on screen. Without layout the declared position decides.
  const { width, height, left, right, bottom } = el.getBoundingClientRect();
  const { scrollX, scrollY, innerWidth } = el.ownerDocument.defaultView;
  return !(width > 0 && height > 0 && right + scrollX > 0 && bottom + scrollY > 0 && left < innerWidth);
}

function clippedAway(style) {
  const sides = /^inset\(([^)]*?)(?:\s+round\b[^)]*)?\)/.exec(style.clipPath || style.webkitClipPath || '')?.[1].trim().split(/\s+/);
  if (sides) {
    const [first, second = first, third = first, fourth = second] = sides.map((side) => /%$/.test(side) ? parseFloat(side) : 0);
    if (first + third >= 100 || second + fourth >= 100) return true;
  }
  const [top, right, bottom, left] = (/^rect\(([^)]*)\)$/.exec(style.clip)?.[1] ?? '').split(/[\s,]+/).map(parseFloat);
  return ['absolute', 'fixed'].includes(style.position) && (bottom <= top || right <= left);
}

// True for a container that cuts off its content on an axis where it has no room. The overflow of the page itself does not.
function cutsOff(node, style) {
  if (['body', 'html'].includes(node.localName)) return false;
  return [[style.overflowX, [style.width, style.maxWidth], style.paddingLeft, style.paddingRight],
    [style.overflowY, [style.height, style.maxHeight], style.paddingTop, style.paddingBottom]].some(([overflow, sizes, ...paddings]) =>
    ['hidden', 'clip'].includes(overflow || style.overflow) &&
    sizes.some((size) => !/%$/.test(size) && parseFloat(size) <= 1) && paddings.every((padding) => pixels(padding) <= 1));
}

function inClosedDetails(el, node) {
  return node.localName === 'details' && !node.open && node !== el && !node.querySelector(':scope > summary')?.contains(el);
}

// Rendered but invisible, as in a bot trap. Declared styles decide: a zero-size rectangle may only mean there is no layout yet.
export function isConcealed(el) {
  const win = el.ownerDocument.defaultView;
  const unreachable = el.getAttribute('tabindex') === '-1' || !!el.closest('[aria-hidden="true"]');
  for (let node = el; node; node = node.parentElement) {
    const style = win.getComputedStyle(node);
    if (parseFloat(style.opacity) === 0 || style.contentVisibility === 'hidden' || clippedAway(style) || inClosedDetails(el, node)) return true;
    if (offScreen(el, style)) return true;
    if (node === el ? unreachable && (parseFloat(style.width) <= 1 || parseFloat(style.height) <= 1) : cutsOff(node, style)) return true;
  }
  return false;
}

// Only for controls read or filled: concealed headings, buttons and payment fields still count against a form.
export function controlIneligibleReason(el, concealed = 'hidden') {
  return ineligibleReason(el) || (isConcealed(el) ? concealed : null);
}

export function describe(el) {
  const id = el.id ? `#${el.id}` : '';
  const name = el.getAttribute('name') ? `[name=${el.getAttribute('name')}]` : '';
  const labels = labelTexts(el).map((text) => String(text).trim()).filter(Boolean);
  return { target: `${el.localName}${id}${name}`.slice(0, 80), label: (labels[0] || '').slice(0, 40) };
}
