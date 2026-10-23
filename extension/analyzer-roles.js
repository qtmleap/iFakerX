const ROLE_TEXT = {
  family: ['姓', '氏', '苗字', '名字', '姓(漢字)', 'lastname', 'familyname', 'surname'],
  given: ['名', '名(漢字)', 'firstname', 'givenname', 'forename'],
  fullName: ['氏名', 'お名前', '氏名(漢字)', 'お名前(漢字)', 'fullname'],
  familyKana: ['セイ', 'せい', 'ミョウジ', 'みょうじ', '姓(カナ)', '姓(フリガナ)', '姓(ふりがな)', '姓カナ', '姓フリガナ',
    'フリガナ(姓)', 'ふりがな(姓)', 'lastnamekana', 'familynamekana', 'lastnamefurigana'],
  givenKana: ['メイ', 'めい', '名(カナ)', '名(フリガナ)', '名(ふりがな)', '名カナ', '名フリガナ',
    'フリガナ(名)', 'ふりがな(名)', 'firstnamekana', 'givennamekana', 'firstnamefurigana'],
  fullKana: ['フリガナ', 'ふりがな', 'カナ', '氏名(フリガナ)', '氏名(ふりがな)', '氏名(カナ)', 'お名前(フリガナ)',
    'お名前(ふりがな)', 'お名前(カナ)', 'fullnamekana', 'furigana', 'kana'],
  username: ['ユーザー名', 'ユーザ名', 'ユーザーid', 'ユーザid', 'ログインid', 'username', 'userid', 'loginid'],
  postal: ['郵便番号', '〒'],
  prefecture: ['都道府県'],
  city: ['市区町村'],
  town: ['町名', '町域', '大字'],
  tel: ['電話番号', 'tel'],
  unsupported: ['住所', '住所1', '住所2'],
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

export function textKey(text) {
  return String(text || '').normalize('NFKC').toLowerCase()
    .replace(/[(\[]?\s*(必須|任意|required|optional)\s*[)\]]?/g, '')
    .replace(/[*＊※:：\s]/g, '');
}
const TEXT_INDEX = new Map();
for (const role of Object.keys(ROLE_TEXT)) for (const text of ROLE_TEXT[role]) TEXT_INDEX.set(textKey(text), role);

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

export function labelTexts(el, includePlaceholder = true) {
  const doc = el.ownerDocument;
  const out = [];
  if (el.labels) for (const label of el.labels) out.push(label.textContent);
  const aria = el.getAttribute('aria-label');
  if (aria) out.push(aria);
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) for (const id of labelledBy.split(/\s+/)) { const node = doc.getElementById(id); if (node) out.push(node.textContent); }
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
  if (meanings.some(value => !birthdayWords.includes(value)) ||
    [el.name, el.id].some(value => ATTR_ROLE[value?.toLowerCase()]) ||
    identifiers.some(value => /delivery|shipping|reservation|appointment/.test(value)) ||
    (field && !['bday', 'on', 'off'].includes(field)) ||
    !labels.some(value => value.includes('yyyy/mm/dd'))) return { role: null };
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
    const labelRole = TEXT_INDEX.get(textKey(text));
    if (labelRole) {
      roles.add(labelRole);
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

export function describe(el) {
  const id = el.id ? `#${el.id}` : '';
  const name = el.getAttribute('name') ? `[name=${el.getAttribute('name')}]` : '';
  const labels = labelTexts(el).map((text) => String(text).trim()).filter(Boolean);
  return { target: `${el.localName}${id}${name}`.slice(0, 80), label: (labels[0] || '').slice(0, 40) };
}
