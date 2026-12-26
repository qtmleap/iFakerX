import { hintConstraint, matchesHtmlPattern } from './analyzer-patterns.ts';
import { ADDRESS_ROLES, ADDRESS_VALUE_KEYS, KANA_ROLES, describe } from './analyzer-roles.ts';
import { datePartValues, findDateOption, fitsRange, isEmptyDateSelect, optionFor, validBirthday } from './analyzer-split.ts';
import { isPhoneCandidate } from './phone.ts';
import { fitsDeclaredPasswordRules } from './password-form.ts';
import type { AddressRole, AnalyzedField, DatePart, FieldRole, FillOptions, FillPlan, FillValues, FormControl, GroupPlan, NameRole, PageText, PlanItem, SkippedField, SplitPart, UsernameHint } from './analyzer-types.ts';
export { hintConstraint, matchesHtmlPattern };

const POSTAL_CODE = /^[0-9]{7}$/;

export function fitsHint(entry: Pick<AnalyzedField, 'hintConstraint'>, value: string): boolean {
  if (!entry.hintConstraint) return true;
  if (entry.hintConstraint.kind === 'username') return (entry.hintConstraint.plain ? /^[A-Za-z0-9]+$/ : /^[A-Za-z0-9_]+$/).test(value);
  return /^[A-Za-z0-9]+$/.test(value) && value.length >= entry.hintConstraint.minimum && value.length <= entry.hintConstraint.maximum;
}

export function controlFits(el: FormControl, role: string): boolean {
  if (el.localName === 'select') return role === 'prefecture' && !el.multiple;
  if (el.localName !== 'input') return false;
  if (role === 'birthday' && el.type === 'date') return true;
  if (role === 'postal' || role === 'tel' || role === 'birthday') return el.type === 'text' || el.type === 'tel';
  return el.type === 'text';
}

const PLACEHOLDER_OPTION = /^(?:都道府県名?)?を?(?:(?:ご?選択|お選び)(?:して)?(?:(?:くだ|下)さい)?)?$/;

export function isEmptyControl(el: FormControl, part?: SplitPart): boolean {
  // A half-typed date or number reads as an empty value.
  if (el.localName !== 'select') return el.value === '' && !el.validity?.badInput;
  if (part) return isEmptyDateSelect(el, part as DatePart);
  const selected = el.options[el.selectedIndex];
  if (!selected) return false;
  const value = selected.getAttribute('value');
  if (value === '') return true;
  if (el.selectedIndex !== 0) return false;
  const text = normalizeOptionText(selected.text.slice(0, 80)).replace(/^[-ー―─–—=▼▽(【\[]+|[-ー―─–—=▼▽)】\].。…]+$/g, '');
  // Lists numbered from zero may start with a real prefecture.
  return PLACEHOLDER_OPTION.test(text) || (value === '0' && !/[都道府県]$/.test(text));
}

const normalizeOptionText = (text: PageText): string => String(text).normalize('NFKC').replace(/\s+/g, '');

export function findPrefectureOption(select: FormControl, prefecture: PageText): HTMLOptionElement | null {
  const target = normalizeOptionText(prefecture);
  const matches = [...select.options].filter((option) => !option.disabled && !option.closest('optgroup[disabled]') &&
    (normalizeOptionText(option.text) === target || normalizeOptionText(option.value) === target));
  return matches.length === 1 ? matches[0] : null;
}

export function fitsConstraints(el: FormControl, value: string): boolean {
  if (el.type === 'date' || el.type === 'number') return fitsRange(el, value);
  if (el.type === 'password' && !fitsDeclaredPasswordRules(el, value)) return false;
  if (el.maxLength >= 0 && value.length > el.maxLength) return false;
  if (el.minLength > 0 && value.length < el.minLength) return false;
  return matchesHtmlPattern(el.getAttribute('pattern'), value);
}

const compatibleValue = (el: FormControl, candidates: string[]): string | null => candidates.find((candidate) => fitsConstraints(el, candidate)) ?? null;

function toHiragana(text: string): string {
  return text.replace(/[ァ-ヶ]/g, (character) => String.fromCharCode(character.charCodeAt(0) - 0x60));
}

function planAddress(entries: AnalyzedField[], values: FillValues): GroupPlan {
  const plan: FillPlan = new Map();
  for (const entry of entries) {
    const value = values[ADDRESS_VALUE_KEYS[entry.role as AddressRole]];
    if (typeof value !== 'string' || value === '') return { reason: 'no-value' };
    if (entry.role === 'prefecture' && entry.el.localName === 'select') {
      const option = findPrefectureOption(entry.el, value);
      if (!option) return { reason: 'no-option' };
      plan.set(entry, { option });
    } else if (entry.role === 'postal') {
      if (!POSTAL_CODE.test(value)) return { reason: 'incompatible' };
      const [head, tail] = [value.slice(0, 3), value.slice(3)];
      const compatible = compatibleValue(entry.el, entry.part ? [entry.part === 'head' ? head : tail] : [value, `${head}-${tail}`]);
      if (compatible === null) return { reason: 'incompatible' };
      plan.set(entry, { value: compatible });
    } else {
      if (!fitsConstraints(entry.el, value)) return { reason: 'incompatible' };
      plan.set(entry, { value });
    }
  }
  return { plan };
}

function planBirthday(entries: AnalyzedField[], birthday: PageText): GroupPlan {
  if (typeof birthday !== 'string' || birthday === '') return { plan: new Map() };
  if (!validBirthday(birthday)) return { reason: 'incompatible' };
  const plan: FillPlan = new Map();
  for (const entry of entries) {
    const { el, part } = entry;
    if (el.localName === 'select') {
      const number = Number(datePartValues(el, part as DatePart, birthday)[0]);
      if (!findDateOption(el, part as DatePart, number)) return { reason: 'no-option' };
      plan.set(entry, { number });
      continue;
    }
    const value = compatibleValue(el, part ? datePartValues(el, part as DatePart, birthday) : [el.type === 'date' ? birthday.replaceAll('/', '-') : birthday]);
    if (value === null) return { reason: 'incompatible' };
    plan.set(entry, { value });
  }
  return { plan };
}

function planPhone(entries: AnalyzedField[], { tel }: FillValues, { fillTel }: FillOptions): GroupPlan {
  if (fillTel !== true) return { plan: new Map() };
  if (!isPhoneCandidate(tel)) return { reason: 'phone-unavailable' };
  const hyphenated = tel!.replace(/^(...)(....)(....)$/, '$1-$2-$3');
  const items = entries.map(({ el, part }): [string[], FormControl] => [part ? [hyphenated.split('-')[['area', 'exchange', 'line'].indexOf(part)]] : [tel!, hyphenated], el]);
  const values = items.map(([candidates, el]) => compatibleValue(el, candidates));
  return values.includes(null) ? { reason: 'incompatible' } : { plan: new Map(entries.map((entry, index) => [entry, { value: values[index]!, whole: tel! }])) };
}

function usernameCandidates(value: string, maxLength: number): string[] {
  const match = /^([a-z]+)([-_])([a-z0-9]{4,})$/.exec(value);
  if (!match) return [value];
  const [, base, separator, suffix] = match;
  const separators = [...new Set([separator, '', '_'])];
  const candidates = separators.map((join) => base + join + suffix);
  if (maxLength < 4 || value.length <= maxLength) return candidates;
  // Shorten the name before the random suffix so the username stays hard to collide with.
  for (const join of separators) {
    const room = maxLength - suffix.length - join.length;
    if (room >= 1) candidates.push(base.slice(0, room) + join + suffix);
  }
  if (maxLength <= suffix.length) {
    const named = base.slice(0, 1) + suffix.slice(0, maxLength - 1);
    const random = suffix.slice(0, maxLength);
    // At four characters all of them stay random; above that the leading letter costs nothing below the floor.
    candidates.push(...(maxLength === 4 ? [random, named] : [named, random]));
  }
  return candidates;
}

function candidateValuesFor(entry: AnalyzedField, value: string): string[] {
  if (entry.role === 'username') return usernameCandidates(value, entry.el.maxLength);
  if ((entry.role === 'fullName' || entry.role === 'fullKana') && value.includes(' ')) {
    return [value, value.replaceAll(' ', ''), value.replaceAll(' ', '\u3000')];
  }
  return [value];
}

export function buildPlan(entries: AnalyzedField[], values: FillValues, options: FillOptions, skipped: SkippedField[]): FillPlan {
  const plan: FillPlan = new Map();
  const passwordEntries = entries.filter(entry => entry.role === 'newPassword' || entry.role === 'confirmPassword');
  const incompatiblePassword = options.fillPassword && passwordEntries.some(entry => typeof values.password !== 'string' || values.password === '' ||
    !fitsConstraints(entry.el, values.password) || !fitsHint(entry, values.password));
  // Each of these is filled completely or not at all.
  for (const [roles, planGroup] of ([[ADDRESS_ROLES, (group) => planAddress(group, values)], [['birthday'], (group) => planBirthday(group, values.birthday)],
    [['tel'], (group) => planPhone(group, values, options)]] as [readonly FieldRole[], (group: AnalyzedField[]) => GroupPlan][])) {
    const group = entries.filter((entry) => roles.includes(entry.role));
    const outcome = planGroup(group);
    if (outcome.plan) outcome.plan.forEach((item, entry) => plan.set(entry, item));
    else group.forEach((entry) => skipped.push({ reason: outcome.reason, ...describe(entry.el) }));
  }
  for (const entry of entries) {
    if (ADDRESS_ROLES.includes(entry.role) || ['birthday', 'tel'].includes(entry.role)) continue;
    const isPassword = entry.role === 'newPassword' || entry.role === 'confirmPassword';
    if (isPassword && !options.fillPassword) continue;
    if (isPassword && incompatiblePassword) {
      skipped.push({ reason: 'incompatible', ...describe(entry.el) });
      continue;
    }
    let value = isPassword ? values.password : values[entry.role as NameRole];
    if (typeof value !== 'string' || value === '') continue;
    if (KANA_ROLES.includes(entry.role) && entry.kana === 'hira') value = toHiragana(value);
    // A generated username may be respelled to fit the hint. One given by the caller is kept or refused as it is.
    const adapts = entry.role === 'username' && ((entry.hintConstraint as UsernameHint | null | undefined)?.plain || options.generatedUsername === true);
    const compatible = adapts || fitsHint(entry, value) ?
      candidateValuesFor(entry, value).find((candidate) => fitsConstraints(entry.el, candidate) && fitsHint(entry, candidate)) : undefined;
    if (compatible === undefined) skipped.push({ reason: 'incompatible', ...describe(entry.el) }); else plan.set(entry, { value: compatible });
  }
  return plan;
}

// A control the page replaced or moved to another form holds nothing, whatever it still reads.
// Input masks of a page may add hyphens to a telephone number or a postal code.
export function holdsValue({ el, role, part }: AnalyzedField, item: PlanItem, form: HTMLFormElement): boolean {
  if (!el.isConnected || el.form !== form) return false;
  const option = optionFor({ el, part }, item);
  if (option) return el.options[el.selectedIndex] === option;
  return el.value === item.value || (['tel', 'postal'].includes(role) && el.value.replace(/[-\s]/g, '') === item.value!.replaceAll('-', ''));
}
