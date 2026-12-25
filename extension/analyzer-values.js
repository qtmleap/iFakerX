import { ADDRESS_ROLES, ADDRESS_VALUE_KEYS, KANA_ROLES, describe } from './analyzer-roles.js';
import { datePartValues, findDateOption, fitsRange, isEmptyDateSelect, optionFor, validBirthday } from './analyzer-split.js';
import { isPhoneCandidate } from './phone.js';
import { fitsDeclaredPasswordRules } from './password-form.js';

const POSTAL_CODE = /^[0-9]{7}$/;
const PATTERN_INPUT_LIMIT = 256;
const PATTERN_DEPTH_LIMIT = 6;
const PATTERN_QUANTIFIER_LIMIT = 24;
const PATTERN_BACKTRACK_LIMIT = 300_000;
const GROUP_OPENING = /\((?:\?(?:[:=!]|<[A-Za-z_$][\w$]*>))?/y;
const QUANTIFIER = /(?:([*+?])|\{(\d{1,6})(?:(,)(\d{0,6}))?\})\??/y;
// Escapes longer than two characters must stay one atom, or their tail would pass for literals.
const LONG_ESCAPE = /\\(?:(?:[pP]|u)\{[^{}]*\}|u[\dA-Fa-f]{4}|x[\dA-Fa-f]{2}|c[A-Za-z])/y;
// Character sets are ASCII bit masks. null means unknown, which is never treated as disjoint from anything.
const codeRange = (from, to) => ((1n << BigInt(to - from + 1)) - 1n) << BigInt(from);
const DIGIT_SET = codeRange(48, 57);
const WORD_SET = DIGIT_SET | codeRange(65, 90) | codeRange(95, 95) | codeRange(97, 122);

export function hintConstraint(text, role) {
  const compact = text.replace(/\s/g, '');
  if (role === 'username' && /^アルファベット、数字、_\(アンダースコア\)のみ使用可。?$/.test(compact)) return { kind: 'username' };
  if (role === 'username' && /^半角英数字?(?:のみ|だけ)(?:(?:使|利)用(?:可能?|できます)|で?入力(?:して(?:くだ|下)さい)?)?。?$/.test(compact)) return { kind: 'username', plain: true };
  if (role === 'newPassword') {
    const match = /^半角英数(\d+)文字以上、(\d+)文字以内\(記号、機種依存文字をのぞく\)$/.exec(compact);
    if (match) return { kind: 'password', minimum: Number(match[1]), maximum: Number(match[2]) };
  }
  return null;
}

export function fitsHint(entry, value) {
  if (!entry.hintConstraint) return true;
  if (entry.hintConstraint.kind === 'username') return (entry.hintConstraint.plain ? /^[A-Za-z0-9]+$/ : /^[A-Za-z0-9_]+$/).test(value);
  return /^[A-Za-z0-9]+$/.test(value) && value.length >= entry.hintConstraint.minimum && value.length <= entry.hintConstraint.maximum;
}

export function controlFits(el, role) {
  if (el.localName === 'select') return role === 'prefecture' && !el.multiple;
  if (el.localName !== 'input') return false;
  if (role === 'birthday' && el.type === 'date') return true;
  if (role === 'postal' || role === 'tel' || role === 'birthday') return el.type === 'text' || el.type === 'tel';
  return el.type === 'text';
}

const PLACEHOLDER_OPTION = /^(?:都道府県名?)?を?(?:(?:ご?選択|お選び)(?:して)?(?:(?:くだ|下)さい)?)?$/;

export function isEmptyControl(el, part) {
  // A half-typed date or number reads as an empty value.
  if (el.localName !== 'select') return el.value === '' && !el.validity?.badInput;
  if (part) return isEmptyDateSelect(el, part);
  const selected = el.options[el.selectedIndex];
  if (!selected) return false;
  const value = selected.getAttribute('value');
  if (value === '') return true;
  if (el.selectedIndex !== 0) return false;
  const text = normalizeOptionText(selected.text.slice(0, 80)).replace(/^[-ー―─–—=▼▽(【\[]+|[-ー―─–—=▼▽)】\].。…]+$/g, '');
  // Lists numbered from zero may start with a real prefecture.
  return PLACEHOLDER_OPTION.test(text) || (value === '0' && !/[都道府県]$/.test(text));
}

const normalizeOptionText = (text) => String(text).normalize('NFKC').replace(/\s+/g, '');

export function findPrefectureOption(select, prefecture) {
  const target = normalizeOptionText(prefecture);
  const matches = [...select.options].filter((option) => !option.disabled && !option.closest('optgroup[disabled]') &&
    (normalizeOptionText(option.text) === target || normalizeOptionText(option.value) === target));
  return matches.length === 1 ? matches[0] : null;
}

function matchAt(expression, source, index) {
  expression.lastIndex = index;
  return expression.exec(source);
}

function scanCharacterClass(pattern, start) {
  let depth = 0;
  let strings = 0;
  let setNotation = false;
  for (let index = start; index < pattern.length; index++) {
    const character = pattern[index];
    if (character === '\\') {
      if (pattern.startsWith('q{', index + 1)) { setNotation = true; strings = Math.max(strings, 1); }
      index++;
    } else if (character === '[') {
      if (++depth > 1) setNotation = true;
    } else if (character === ']') {
      if (--depth === 0) return { end: index + 1, setNotation, strings };
    } else if (character === '|' && strings) strings++;
    else if ((character === '&' || character === '-') && pattern[index + 1] === character) setNotation = true;
  }
  return null;
}

// The code of a token that stands for exactly one ASCII character, otherwise -1.
function tokenCode(token) {
  if (token.length === 1) return token.charCodeAt(0) < 128 ? token.charCodeAt(0) : -1;
  return /^\\[!-/:-@[-`{-~]$/.test(token) ? token.charCodeAt(1) : -1;
}

const escapeSet = (token) => token === '\\d' ? DIGIT_SET : token === '\\w' ? WORD_SET : null;

function atomSet(token) {
  const code = '^$.'.includes(token) ? -1 : tokenCode(token);
  return code < 0 ? escapeSet(token) : codeRange(code, code);
}

function classSet(body) {
  if (body.startsWith('^')) return null;
  const tokens = body.match(/\\[\s\S]|[\s\S]/g) ?? [];
  let set = 0n;
  for (let index = 0; index < tokens.length; index++) {
    const shorthand = escapeSet(tokens[index]);
    if (shorthand !== null) { set |= shorthand; continue; }
    const ranged = tokens[index + 1] === '-' && index + 2 < tokens.length;
    const from = tokenCode(tokens[index]);
    const to = ranged ? tokenCode(tokens[index + 2]) : from;
    if (from < 0 || to < from) return null;
    set |= codeRange(from, to);
    if (ranged) index += 2;
  }
  return set;
}

const disjoint = (first, second) => first !== null && second !== null && (first & second) === 0n;

const newSequence = () => ({ paths: 1, work: 0, atom: null, run: null, shape: [] });
const newGroup = (lookahead) => ({ lookahead, sequence: newSequence(), paths: 0, work: 0, repeats: false, alternation: false });
const simpleAtom = (set = null) => ({ group: false, paths: 1, work: 0, repeats: false, alternation: false, delimited: false, set });

// A variable run of one character set can only be followed by a mandatory, disjoint atom at its greedy end, so its
// other lengths are tried and dropped instead of multiplying the paths.
function settleRun(sequence, follower, minimum) {
  const { run } = sequence;
  if (!run) return;
  if (minimum >= 1 && disjoint(run.set, follower)) sequence.work += sequence.paths * run.counts;
  else sequence.paths *= run.counts;
  sequence.run = null;
}

function commitAtom(group, length, minimum = 1, maximum = 1, bare = true) {
  const { sequence } = group;
  const { atom } = sequence;
  if (!atom) return;
  settleRun(sequence, atom.set, minimum);
  const iterations = Math.min(maximum, Math.max(minimum, length));
  const counts = Math.max(1, Math.min(maximum, length) - Math.min(minimum, length) + 1);
  if (atom.set !== null) {
    if (counts > 1) sequence.run = { set: atom.set, counts };
  } else if (atom.delimited && maximum > 1) {
    // Every delimiter starts an iteration, so each end position is reached in only one way.
    sequence.work += sequence.paths * (length + 1);
    sequence.paths *= length + 1;
  } else {
    const paths = counts * atom.paths ** iterations;
    sequence.work += sequence.paths * paths * atom.work * Math.max(1, iterations);
    sequence.paths *= paths;
  }
  sequence.shape.push({ set: atom.set, bare });
  sequence.atom = null;
  group.repeats ||= atom.repeats || maximum > 1;
  group.alternation ||= atom.alternation;
}

function finishBranch(group, length) {
  commitAtom(group, length);
  settleRun(group.sequence, null, 0);
  group.paths += group.sequence.paths;
  group.work += group.sequence.work;
  group.sequence = newSequence();
}

// `(\.[a-z]+)`: one fixed delimiter, then one atom that can never consume it.
function isDelimited({ lookahead, alternation }, { shape }) {
  return !lookahead && !alternation && shape.length === 2 && shape[0].bare && disjoint(shape[0].set, shape[1].set);
}

// One linear pass over an untrusted pattern. Returns null when it could backtrack excessively on a value of the given
// length: besides rejecting known shapes, it bounds the number of match paths, which also covers `.*.*.*` and `(?:.?){24}`.
function inspectPattern(pattern, length) {
  const groups = [newGroup(false)];
  let quantifiers = 0;
  let setNotation = false;
  let index = 0;
  while (index < pattern.length) {
    const group = groups.at(-1);
    const character = pattern[index];
    if ('*+?{'.includes(character)) {
      const { atom } = group.sequence;
      const match = matchAt(QUANTIFIER, pattern, index);
      if (!atom || !match || ++quantifiers > PATTERN_QUANTIFIER_LIMIT) return null;
      const [text, symbol, lower, comma, upper] = match;
      const minimum = symbol ? Number(symbol === '+') : Number(lower);
      const maximum = symbol ? (symbol === '?' ? 1 : Infinity) : !comma ? minimum : upper === '' ? Infinity : Number(upper);
      const ambiguous = !atom.delimited && (atom.repeats || atom.alternation);
      if (atom.group && ((maximum > 1 && ambiguous) || minimum > PATTERN_INPUT_LIMIT)) return null;
      commitAtom(group, length, minimum, maximum, false);
      index += text.length;
      continue;
    }
    commitAtom(group, length);
    if (character === '\\') {
      if (/^\\(?:[1-9]|k<)/.test(pattern.slice(index, index + 3))) return null;
      const token = matchAt(LONG_ESCAPE, pattern, index)?.[0] ?? pattern.slice(index, index + 2);
      group.sequence.atom = simpleAtom(atomSet(token));
      index += token.length;
    } else if (character === '[') {
      const scanned = scanCharacterClass(pattern, index);
      if (!scanned) return null;
      setNotation ||= scanned.setNotation;
      group.sequence.atom = scanned.strings ? { ...simpleAtom(), group: true, paths: scanned.strings, alternation: true } :
        simpleAtom(scanned.setNotation ? null : classSet(pattern.slice(index + 1, scanned.end - 1)));
      index = scanned.end;
    } else if (character === '(') {
      const opening = matchAt(GROUP_OPENING, pattern, index)[0];
      if ((opening === '(' && pattern[index + 1] === '?') || groups.length > PATTERN_DEPTH_LIMIT) return null;
      groups.push(newGroup(opening === '(?=' || opening === '(?!'));
      index += opening.length;
    } else if (character === ')') {
      if (groups.length === 1) return null;
      const { sequence } = group;
      finishBranch(group, length);
      groups.pop();
      const { lookahead, paths, work, repeats, alternation } = group;
      groups.at(-1).sequence.atom = { group: true, paths: lookahead ? 1 : paths, work: lookahead ? work + paths : work, repeats, alternation,
        delimited: isDelimited(group, sequence), set: null };
      index++;
    } else {
      if (character === '|') { finishBranch(group, length); group.alternation = true; }
      else group.sequence.atom = simpleAtom(atomSet(character));
      index++;
    }
  }
  if (groups.length !== 1) return null;
  finishBranch(groups[0], length);
  return groups[0].paths + groups[0].work <= PATTERN_BACKTRACK_LIMIT ? { setNotation } : null;
}

let flagSupport = { constructor: null, sets: false };

function supportsSetsFlag(constructor) {
  if (flagSupport.constructor !== constructor) {
    let sets = true;
    try { new constructor('', 'v'); } catch { sets = false; }
    flagSupport = { constructor, sets };
  }
  return flagSupport.sets;
}

export function matchesHtmlPattern(pattern, value) {
  if (pattern === null || pattern === '') return true;
  if (typeof pattern !== 'string' || pattern.length > PATTERN_INPUT_LIMIT) return false;
  if (typeof value !== 'string' || value.length > PATTERN_INPUT_LIMIT) return false;
  const inspected = inspectPattern(pattern, value.length);
  if (!inspected) return false;
  const Expression = globalThis.RegExp;
  const sets = supportsSetsFlag(Expression);
  // iOS 16.4-16.7 has no `v` flag; set notation would silently mean something else under `u`.
  if (!sets && inspected.setNotation) return false;
  try { return new Expression(`^(?:${pattern})$`, sets ? 'v' : 'u').test(value); }
  catch { return false; }
}

export function fitsConstraints(el, value) {
  if (el.type === 'date' || el.type === 'number') return fitsRange(el, value);
  if (el.type === 'password' && !fitsDeclaredPasswordRules(el, value)) return false;
  if (el.maxLength >= 0 && value.length > el.maxLength) return false;
  if (el.minLength > 0 && value.length < el.minLength) return false;
  return matchesHtmlPattern(el.getAttribute('pattern'), value);
}

const compatibleValue = (el, candidates) => candidates.find((candidate) => fitsConstraints(el, candidate)) ?? null;

function toHiragana(text) {
  return text.replace(/[ァ-ヶ]/g, (character) => String.fromCharCode(character.charCodeAt(0) - 0x60));
}

function planAddress(entries, values) {
  const plan = new Map();
  for (const entry of entries) {
    const value = values[ADDRESS_VALUE_KEYS[entry.role]];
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

function planBirthday(entries, birthday) {
  if (typeof birthday !== 'string' || birthday === '') return { plan: new Map() };
  if (!validBirthday(birthday)) return { reason: 'incompatible' };
  const plan = new Map();
  for (const entry of entries) {
    const { el, part } = entry;
    if (el.localName === 'select') {
      const number = Number(datePartValues(el, part, birthday)[0]);
      if (!findDateOption(el, part, number)) return { reason: 'no-option' };
      plan.set(entry, { number });
      continue;
    }
    const value = compatibleValue(el, part ? datePartValues(el, part, birthday) : [el.type === 'date' ? birthday.replaceAll('/', '-') : birthday]);
    if (value === null) return { reason: 'incompatible' };
    plan.set(entry, { value });
  }
  return { plan };
}

function planPhone(entries, { tel }, { fillTel }) {
  if (fillTel !== true) return { plan: new Map() };
  if (!isPhoneCandidate(tel)) return { reason: 'phone-unavailable' };
  const hyphenated = tel.replace(/^(...)(....)(....)$/, '$1-$2-$3');
  const items = entries.map(({ el, part }) => [part ? [hyphenated.split('-')[['area', 'exchange', 'line'].indexOf(part)]] : [tel, hyphenated], el]);
  const values = items.map(([candidates, el]) => compatibleValue(el, candidates));
  return values.includes(null) ? { reason: 'incompatible' } : { plan: new Map(entries.map((entry, index) => [entry, { value: values[index], whole: tel }])) };
}

function usernameCandidates(value, maxLength) {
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

function candidateValuesFor(entry, value) {
  if (entry.role === 'username') return usernameCandidates(value, entry.el.maxLength);
  if ((entry.role === 'fullName' || entry.role === 'fullKana') && value.includes(' ')) {
    return [value, value.replaceAll(' ', ''), value.replaceAll(' ', '\u3000')];
  }
  return [value];
}

export function buildPlan(entries, values, options, skipped) {
  const plan = new Map();
  const passwordEntries = entries.filter(entry => entry.role === 'newPassword' || entry.role === 'confirmPassword');
  const incompatiblePassword = options.fillPassword && passwordEntries.some(entry => typeof values.password !== 'string' || values.password === '' ||
    !fitsConstraints(entry.el, values.password) || !fitsHint(entry, values.password));
  // Each of these is filled completely or not at all.
  for (const [roles, planGroup] of [[ADDRESS_ROLES, (group) => planAddress(group, values)], [['birthday'], (group) => planBirthday(group, values.birthday)],
    [['tel'], (group) => planPhone(group, values, options)]]) {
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
    let value = isPassword ? values.password : values[entry.role];
    if (typeof value !== 'string' || value === '') continue;
    if (KANA_ROLES.includes(entry.role) && entry.kana === 'hira') value = toHiragana(value);
    // A generated username may be respelled to fit the hint. One given by the caller is kept or refused as it is.
    const adapts = entry.role === 'username' && (entry.hintConstraint?.plain || options.generatedUsername === true);
    const compatible = adapts || fitsHint(entry, value) ?
      candidateValuesFor(entry, value).find((candidate) => fitsConstraints(entry.el, candidate) && fitsHint(entry, candidate)) : undefined;
    if (compatible === undefined) skipped.push({ reason: 'incompatible', ...describe(entry.el) }); else plan.set(entry, { value: compatible });
  }
  return plan;
}

// A control the page replaced or moved to another form holds nothing, whatever it still reads.
// Input masks of a page may add hyphens to a telephone number or a postal code.
export function holdsValue({ el, role, part }, item, form) {
  if (!el.isConnected || el.form !== form) return false;
  const option = optionFor({ el, part }, item);
  if (option) return el.options[el.selectedIndex] === option;
  return el.value === item.value || (['tel', 'postal'].includes(role) && el.value.replace(/[-\s]/g, '') === item.value.replaceAll('-', ''));
}
