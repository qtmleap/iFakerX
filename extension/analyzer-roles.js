const ROLE_TEXT = {
  family: ['姓', '氏', '苗字', '名字', '姓(漢字)', 'lastname', 'familyname', 'surname'],
  given: ['名', '名(漢字)', 'firstname', 'givenname', 'forename'],
  fullName: ['氏名', 'お名前', '氏名(漢字)', 'お名前(漢字)', 'fullname'],
  familyKana: ['セイ', 'せい', 'ミョウジ', 'みょうじ', '姓(カナ)', '姓(フリガナ)', '姓(ふりがな)', '姓カナ', '姓フリガナ',
    'フリガナ(姓)', 'ふりがな(姓)', 'フリガナ(セイ)', 'ふりがな(せい)', 'カナ(セイ)', '姓(セイ)', '姓(せい)', 'セイ(カナ)', 'せい(ふりがな)', 'lastnamekana', 'familynamekana', 'lastnamefurigana'],
  givenKana: ['メイ', 'めい', '名(カナ)', '名(フリガナ)', '名(ふりがな)', '名カナ', '名フリガナ',
    'フリガナ(名)', 'ふりがな(名)', 'フリガナ(メイ)', 'ふりがな(めい)', 'カナ(メイ)', '名(メイ)', '名(めい)', 'メイ(カナ)', 'めい(ふりがな)', 'firstnamekana', 'givennamekana', 'firstnamefurigana'],
  fullKana: ['フリガナ', 'ふりがな', 'カナ', '氏名(フリガナ)', '氏名(ふりがな)', '氏名(カナ)', 'お名前(フリガナ)',
    'お名前(ふりがな)', 'お名前(カナ)', 'フリガナ(カナ)', 'ふりがな(ふりがな)', 'fullnamekana', 'furigana', 'kana'],
  username: ['ユーザー名', 'ユーザ名', 'ユーザーid', 'ユーザid', 'ログインid', 'username', 'userid', 'loginid'],
  postal: ['郵便番号', '〒'],
  prefecture: ['都道府県'],
  city: ['市区町村'],
  town: ['町名', '町域', '大字'],
  tel: ['電話番号', 'お電話番号', '携帯電話番号', '携帯番号', '携帯電話', 'tel'],
  unsupported: ['住所', '住所1', '住所2', 'ご住所', 'ご住所1', 'ご住所2'],
};
const ATTR_ROLE = {
  family_name: 'family', last_name: 'family', lastname: 'family',
  given_name: 'given', first_name: 'given', firstname: 'given',
  family_kana: 'familyKana', given_kana: 'givenKana', username: 'username', user_name: 'username',
};
const AUTOCOMPLETE_ROLE = {
  'family-name': 'family', 'given-name': 'given', name: 'fullName', username: 'username',
  'postal-code': 'postal', 'address-level1': 'prefecture', 'address-level2': 'city', 'address-line1': 'town', tel: 'tel',
  'street-address': 'unsupported', 'address-line2': 'unsupported', 'address-line3': 'unsupported',
  'address-level3': 'unsupported', 'address-level4': 'unsupported', 'tel-national': 'unsupported',
  'tel-area-code': 'unsupported', 'tel-local': 'unsupported', 'tel-local-prefix': 'unsupported',
  'tel-local-suffix': 'unsupported', 'tel-country-code': 'unsupported', 'tel-extension': 'unsupported',
};
const AC_MODIFIERS = ['shipping', 'billing', 'home', 'work', 'mobile', 'fax', 'pager', 'webauthn'];
const SCOPE_MODIFIERS = ['shipping', 'billing'];
export const ROLE_ORDER = ['family', 'given', 'fullName', 'familyKana', 'givenKana', 'fullKana', 'username', 'birthday', 'tel',
  'town', 'city', 'prefecture', 'postal', 'newPassword', 'confirmPassword'];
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
  return String(text || '').normalize('NFKC').toLowerCase()
    .replace(/[(\[【]([^()[\]【】]*)[)\]】]/g, (whole, note) => {
      const match = FORMAT_NOTE.exec(note.replace(/[*※\s]/g, ''));
      return match ? SCRIPTS[match[1]] || '' : whole;
    })
    .replace(/[(\[【]?\s*(必須|任意|required|optional)\s*[)\]】]?/g, '')
    .replace(/[*＊※:：\s]/g, '');
}
const TEXT_INDEX = new Map();
for (const role of Object.keys(ROLE_TEXT)) for (const text of ROLE_TEXT[role]) TEXT_INDEX.set(textKey(text), role);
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

export function autocompleteContext(el) {
  const autocomplete = el.getAttribute('autocomplete');
  const tokens = autocomplete === null ? [] : autocomplete.toLowerCase().split(/\s+/).filter(Boolean);
  return {
    sections: tokens.filter((token) => token.startsWith('section-')).join(','),
    scoped: tokens.some((token) => SCOPE_MODIFIERS.includes(token)),
  };
}

// The choices of a select wrapped in its own label are not part of the label.
function labelText(node) {
  if (!node.querySelector('select, datalist')) return node.textContent;
  const copy = node.cloneNode(true);
  for (const choices of copy.querySelectorAll('select, datalist')) choices.remove();
  return copy.textContent;
}

export function labelTexts(el, includePlaceholder = true) {
  const doc = el.ownerDocument;
  const out = [];
  if (el.labels) for (const label of el.labels) out.push(labelText(label));
  const aria = el.getAttribute('aria-label');
  if (aria) out.push(aria);
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) for (const id of labelledBy.split(/\s+/)) { const node = doc.getElementById(id); if (node) out.push(labelText(node)); }
  const placeholder = el.getAttribute('placeholder');
  if (includePlaceholder && placeholder) out.push(placeholder);
  return out;
}

function birthdayRole(el) {
  const labels = labelTexts(el).map(textKey).filter(Boolean);
  const meanings = labels.map(label => label.replace(/\(?yyyy\/mm\/dd\)?/g, '')).filter(Boolean);
  const birthdayWords = ['生年月日', '誕生日', 'birthday', 'birthdate', 'dateofbirth', 'dob'];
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

export function resolveRole(el) {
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

function offScreen(node, style) {
  if (!['absolute', 'fixed', 'relative'].includes(style.position) || !(parseFloat(style.left) <= -999 || parseFloat(style.top) <= -999)) return false;
  // A slider may shift a wide track while its current slide stays on screen. Without layout the declared position decides.
  const { width, height, right, bottom } = node.getBoundingClientRect();
  const { scrollX, scrollY } = node.ownerDocument.defaultView;
  return !(width > 0 && height > 0 && right + scrollX > 0 && bottom + scrollY > 0);
}

function clippedAway(style) {
  const [top, right, bottom, left] = (/^rect\(([^)]*)\)$/.exec(style.clip)?.[1] ?? '').split(/[\s,]+/).map(parseFloat);
  return ['absolute', 'fixed'].includes(style.position) && (bottom <= top || right <= left);
}

// True for a control that is rendered but that nobody can see, as in a bot trap. Everything here relies on declared
// styles, because a zero-size rectangle alone also means that there is no layout yet.
export function isConcealed(el) {
  const win = el.ownerDocument.defaultView;
  const unreachable = el.getAttribute('tabindex') === '-1' || !!el.closest('[aria-hidden="true"]');
  for (let node = el; node; node = node.parentElement) {
    const style = win.getComputedStyle(node);
    if (parseFloat(style.opacity) === 0 || clippedAway(style)) return true;
    if (offScreen(el, style)) return true;
    if (unreachable && (node === el || ['hidden', 'clip'].includes(style.overflow)) &&
      (parseFloat(style.width) <= 1 || parseFloat(style.height) <= 1)) return true;
  }
  return false;
}

// Only for controls that would be read or filled. Headings, buttons and payment fields keep counting against a form
// when they are concealed, so they use ineligibleReason or hiddenReason.
export function controlIneligibleReason(el) {
  return ineligibleReason(el) || (isConcealed(el) ? 'hidden' : null);
}

export function describe(el) {
  const id = el.id ? `#${el.id}` : '';
  const name = el.getAttribute('name') ? `[name=${el.getAttribute('name')}]` : '';
  const labels = labelTexts(el).map((text) => String(text).trim()).filter(Boolean);
  return { target: `${el.localName}${id}${name}`.slice(0, 80), label: (labels[0] || '').slice(0, 40) };
}
