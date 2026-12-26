import { normalizePasswordPolicy, randomInt, PASSWORD_LENGTH_RANGE } from './generator-core.ts';
import { PASSWORD_CHARACTERS, PRINTABLE_ASCII, characterKind, intersectCharacters, uniqueCharacters } from './password-characters.ts';
import { parsePasswordPattern } from './password-pattern.ts';
import { parsePasswordRules } from './password-rules.ts';
import type { AnalyzedField } from './analyzer-types.ts';
import type { CharacterKind, PasswordConstraints, RandomSource } from './types.ts';

export function passwordConstraintsFor(entries: readonly Pick<AnalyzedField, 'role' | 'el' | 'hintConstraint'>[]): PasswordConstraints | null {
  const result: PasswordConstraints = { minimum: 0, maximum: null, allowed: null, required: [], maxConsecutive: null, unsupported: false };
  function merge(rule: Partial<PasswordConstraints> | null): void {
    if (!rule) return;
    result.minimum = Math.max(result.minimum, rule.minimum ?? 0);
    if (rule.maximum !== null && rule.maximum !== undefined) result.maximum = result.maximum === null ? rule.maximum : Math.min(result.maximum, rule.maximum);
    if (rule.allowed !== undefined) result.allowed = intersectCharacters(result.allowed, rule.allowed);
    result.required.push(...(rule.required || []));
    if (rule.maxConsecutive !== null && rule.maxConsecutive !== undefined) result.maxConsecutive = result.maxConsecutive === null ? rule.maxConsecutive : Math.min(result.maxConsecutive, rule.maxConsecutive);
    if (rule.unsupported) result.unsupported = true;
  }
  for (const entry of entries) {
    if (!['newPassword', 'confirmPassword'].includes(entry.role)) continue;
    merge({ minimum: Math.max(0, entry.el.minLength), maximum: entry.el.maxLength >= 0 ? entry.el.maxLength : null });
    merge(parsePasswordPattern(entry.el.getAttribute('pattern')));
    merge(parsePasswordRules(entry.el.getAttribute('passwordrules')));
    if (entry.hintConstraint?.kind === 'password') merge({ ...entry.hintConstraint, allowed: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789' });
  }
  result.required = [...new Set(result.required)];
  return result.minimum === 0 && result.maximum === null && result.allowed === null && result.required.length === 0 &&
    result.maxConsecutive === null && !result.unsupported ? null : result;
}

function exceedsRunLimit(value: Iterable<string>, maximum: number | null): boolean {
  if (maximum === null) return false;
  let run = 0;
  let previous: string | null = null;
  for (const character of value) {
    run = character === previous ? run + 1 : 1;
    if (run > maximum) return true;
    previous = character;
  }
  return false;
}

export function matchesPasswordConstraints(value: string, rules: PasswordConstraints): boolean {
  if (rules.unsupported || value.length < rules.minimum || (rules.maximum !== null && value.length > rules.maximum)) return false;
  if (rules.allowed !== null && [...value].some(character => !rules.allowed!.includes(character))) return false;
  if (rules.required.some(group => ![...value].some(character => group.includes(character)))) return false;
  return !exceedsRunLimit(value, rules.maxConsecutive);
}

export function fitsDeclaredPasswordRules(element: Pick<Element, 'getAttribute'>, value: string): boolean {
  const rules = parsePasswordRules(element.getAttribute('passwordrules'));
  return !rules || matchesPasswordConstraints(value, rules);
}

export function generateFormPassword(source: RandomSource, inputPolicy: unknown, constraints?: PasswordConstraints | null): string | null {
  const policy = normalizePasswordPolicy(inputPolicy);
  const rules: PasswordConstraints = constraints ?? { minimum: 0, maximum: null, allowed: null, required: [], maxConsecutive: null, unsupported: false };
  const minimum = Math.max(PASSWORD_LENGTH_RANGE.minimum, rules.minimum);
  const maximum = Math.min(PASSWORD_LENGTH_RANGE.maximum, rules.maximum ?? PASSWORD_LENGTH_RANGE.maximum);
  if (rules.unsupported || maximum < minimum || rules.required.length > 32 || rules.maxConsecutive === 0) return null;
  const length = Math.max(minimum, Math.min(policy.length, maximum));
  const groups = (Object.entries(PASSWORD_CHARACTERS) as [CharacterKind, string][]).filter(([kind]) => policy[kind]).map(([kind, alphabet]) =>
    rules.allowed === null ? alphabet : intersectCharacters(alphabet, rules.allowed) ||
      [...rules.allowed].filter(character => characterKind(character) === kind).join('')).filter(Boolean) as string[];
  for (const required of rules.required) {
    const allowed = intersectCharacters(required, rules.allowed);
    if (!allowed) return null;
    groups.push(intersectCharacters(allowed, Object.values(PASSWORD_CHARACTERS).join('')) || allowed.replaceAll(' ', '') || allowed);
  }
  // Narrow classes first: their character often covers a wider class too, which keeps short maximum lengths satisfiable.
  const requirements = [...new Set(groups)].sort((left, right) => left.length - right.length);
  const alphabet = uniqueCharacters(requirements.join(''));
  if (alphabet.length < 2 || [...alphabet].some(character => !PRINTABLE_ASCII.includes(character))) return null;
  const pick = (choices: string) => choices[randomInt(choices.length, source)];
  const characters: string[] = [];
  // A pick is only added when no earlier one belongs to its class, so these are all different and never form a run.
  for (const group of requirements) if (!characters.some(character => group.includes(character))) characters.push(pick(group));
  if (characters.length > length) return null;
  while (characters.length < length) {
    const previous = characters.at(-1)!;
    let run = 0;
    for (let position = characters.length - 1; position >= 0 && characters[position] === previous; position--) run++;
    const choices = rules.maxConsecutive !== null && run >= rules.maxConsecutive ? alphabet.replaceAll(previous, '') : alphabet;
    characters.push(pick(choices));
  }
  for (let position = characters.length - 1; position > 0; position--) {
    const other = randomInt(position + 1, source);
    [characters[position], characters[other]] = [characters[other], characters[position]];
    if (exceedsRunLimit(characters, rules.maxConsecutive)) [characters[position], characters[other]] = [characters[other], characters[position]];
  }
  const password = characters.join('');
  return matchesPasswordConstraints(password, rules) ? password : null;
}
