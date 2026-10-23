import { ADDRESS_ROLES, ADDRESS_VALUE_KEYS, KANA_ROLES, describe } from './analyzer-roles.js';
import { isPhoneCandidate } from './phone.js';
import { fitsDeclaredPasswordRules } from './password-form.js';

const POSTAL_CODE = /^[0-9]{7}$/;

export function hintConstraint(text, role) {
  const compact = text.replace(/\s/g, '');
  if (role === 'username' && /^アルファベット、数字、_\(アンダースコア\)のみ使用可。?$/.test(compact)) return { kind: 'username' };
  if (role === 'newPassword') {
    const match = /^半角英数(\d+)文字以上、(\d+)文字以内\(記号、機種依存文字をのぞく\)$/.exec(compact);
    if (match) return { kind: 'password', minimum: Number(match[1]), maximum: Number(match[2]) };
  }
  return null;
}

export function fitsHint(entry, value) {
  if (!entry.hintConstraint) return true;
  if (entry.hintConstraint.kind === 'username') return /^[A-Za-z0-9_]+$/.test(value);
  return /^[A-Za-z0-9]+$/.test(value) && value.length >= entry.hintConstraint.minimum && value.length <= entry.hintConstraint.maximum;
}

export function controlFits(el, role) {
  if (el.localName === 'select') return role === 'prefecture' && !el.multiple;
  if (el.localName !== 'input') return false;
  if (role === 'postal' || role === 'tel' || role === 'birthday') return el.type === 'text' || el.type === 'tel';
  return el.type === 'text';
}

export function isEmptyControl(el) {
  if (el.localName !== 'select') return el.value === '';
  const selected = el.options[el.selectedIndex];
  return !!selected && selected.getAttribute('value') === '';
}

function normalizeOptionText(text) {
  return String(text).normalize('NFKC').replace(/\s+/g, '');
}

export function findPrefectureOption(select, prefecture) {
  const target = normalizeOptionText(prefecture);
  const matches = [...select.options].filter((option) => !option.disabled && !option.closest('optgroup[disabled]') &&
    (normalizeOptionText(option.text) === target || normalizeOptionText(option.value) === target));
  return matches.length === 1 ? matches[0] : null;
}

export function fitsConstraints(el, value) {
  if (el.type === 'password' && !fitsDeclaredPasswordRules(el, value)) return false;
  if (el.maxLength >= 0 && value.length > el.maxLength) return false;
  if (el.minLength > 0 && value.length < el.minLength) return false;
  const pattern = el.getAttribute('pattern');
  if (!pattern) return true;
  try {
    return new RegExp(`^(?:${pattern})$`, 'v').test(value);
  } catch {
    return false;
  }
}

function compatibleValue(el, candidates) {
  return candidates.find((candidate) => fitsConstraints(el, candidate)) ?? null;
}

function toHiragana(text) {
  return text.replace(/[ァ-ヶ]/g, (character) => String.fromCharCode(character.charCodeAt(0) - 0x60));
}

function planAddress(entries, values) {
  const plan = new Map();
  for (const entry of entries) {
    const value = values[ADDRESS_VALUE_KEYS[entry.role]];
    if (typeof value !== 'string' || value === '') return { reason: 'no-value' };
    if (entry.role === 'prefecture') {
      const option = findPrefectureOption(entry.el, value);
      if (!option) return { reason: 'no-option' };
      plan.set(entry, { option });
    } else if (entry.role === 'postal') {
      if (!POSTAL_CODE.test(value)) return { reason: 'incompatible' };
      const compatible = compatibleValue(entry.el, [value, `${value.slice(0, 3)}-${value.slice(3)}`]);
      if (compatible === null) return { reason: 'incompatible' };
      plan.set(entry, { value: compatible });
    } else {
      if (!fitsConstraints(entry.el, value)) return { reason: 'incompatible' };
      plan.set(entry, { value });
    }
  }
  return { plan };
}

function validBirthday(value) {
  const match = /^(19[7-9][0-9]|2000)\/(0[1-9]|1[0-2])\/(0[1-9]|[12][0-9]|3[01])$/.exec(value);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const calendar = new Date(Date.UTC(year, month - 1, day));
  return calendar.getUTCFullYear() === year && calendar.getUTCMonth() + 1 === month && calendar.getUTCDate() === day;
}

export function buildPlan(entries, values, options, skipped) {
  const plan = new Map();
  const passwordEntries = entries.filter(entry => entry.role === 'newPassword' || entry.role === 'confirmPassword');
  const incompatiblePassword = options.fillPassword && passwordEntries.some(entry => typeof values.password !== 'string' || values.password === '' ||
    !fitsConstraints(entry.el, values.password) || !fitsHint(entry, values.password));
  const addressEntries = entries.filter((entry) => ADDRESS_ROLES.includes(entry.role));
  if (addressEntries.length) {
    const outcome = planAddress(addressEntries, values);
    if (outcome.plan) outcome.plan.forEach((item, entry) => plan.set(entry, item));
    else addressEntries.forEach((entry) => skipped.push({ reason: outcome.reason, ...describe(entry.el) }));
  }
  for (const entry of entries) {
    if (ADDRESS_ROLES.includes(entry.role)) continue;
    const isPassword = entry.role === 'newPassword' || entry.role === 'confirmPassword';
    if (isPassword && !options.fillPassword) continue;
    if (isPassword && incompatiblePassword) {
      skipped.push({ reason: 'incompatible', ...describe(entry.el) });
      continue;
    }
    if (entry.role === 'tel') {
      if (options.fillTel !== true) continue;
      if (!isPhoneCandidate(values.tel)) {
        skipped.push({ reason: 'phone-unavailable', ...describe(entry.el) });
        continue;
      }
      const compatible = compatibleValue(entry.el, [values.tel, values.tel.replace(/^(...)(....)(....)$/, '$1-$2-$3')]);
      if (compatible === null) skipped.push({ reason: 'incompatible', ...describe(entry.el) });
      else plan.set(entry, { value: compatible });
      continue;
    }
    let value = isPassword ? values.password : values[entry.role];
    if (typeof value !== 'string' || value === '') continue;
    if (entry.role === 'birthday' && (!validBirthday(value) || !fitsConstraints(entry.el, value))) {
      skipped.push({ reason: 'incompatible', ...describe(entry.el) });
      continue;
    }
    if (KANA_ROLES.includes(entry.role) && entry.kana === 'hira') value = toHiragana(value);
    if (!fitsHint(entry, value)) { skipped.push({ reason: 'incompatible', ...describe(entry.el) }); continue; }
    plan.set(entry, { value });
  }
  return plan;
}

export function holdsValue(entry, item) {
  return item.option ? entry.el.options[entry.el.selectedIndex] === item.option : entry.el.value === item.value;
}
