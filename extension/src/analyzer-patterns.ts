// What a hint beside a control and an untrusted `pattern` attribute allow, read within bounds.
import type { CharacterSet, HintConstraint, PatternAtom, PatternGroup, PatternSequence } from './analyzer-types.ts';

const PATTERN_INPUT_LIMIT = 256;
const PATTERN_DEPTH_LIMIT = 6;
const PATTERN_QUANTIFIER_LIMIT = 24;
const PATTERN_BACKTRACK_LIMIT = 300_000;
const GROUP_OPENING = /\((?:\?(?:[:=!]|<[A-Za-z_$][\w$]*>))?/y;
const QUANTIFIER = /(?:([*+?])|\{(\d{1,6})(?:(,)(\d{0,6}))?\})\??/y;
// Escapes longer than two characters must stay one atom, or their tail would pass for literals.
const LONG_ESCAPE = /\\(?:(?:[pP]|u)\{[^{}]*\}|u[\dA-Fa-f]{4}|x[\dA-Fa-f]{2}|c[A-Za-z])/y;
// Character sets are ASCII bit masks. null means unknown, which is never treated as disjoint from anything.
export const codeRange = (from: number, to: number): bigint => ((1n << BigInt(to - from + 1)) - 1n) << BigInt(from);
export const DIGIT_SET = codeRange(48, 57);
export const WORD_SET = DIGIT_SET | codeRange(65, 90) | codeRange(95, 95) | codeRange(97, 122);

export function hintConstraint(text: string, role: string | null): HintConstraint | null {
  const compact = text.replace(/\s/g, '');
  if (role === 'username' && /^アルファベット、数字、_\(アンダースコア\)のみ使用可。?$/.test(compact)) return { kind: 'username' };
  if (role === 'username' && /^半角英数字?(?:のみ|だけ)(?:(?:使|利)用(?:可能?|できます)|で?入力(?:して(?:くだ|下)さい)?)?。?$/.test(compact)) return { kind: 'username', plain: true };
  if (role === 'newPassword') {
    const match = /^半角英数(\d+)文字以上、(\d+)文字以内\(記号、機種依存文字をのぞく\)$/.exec(compact);
    if (match) return { kind: 'password', minimum: Number(match[1]), maximum: Number(match[2]) };
  }
  return null;
}

function matchAt(expression: RegExp, source: string, index: number): RegExpExecArray | null {
  expression.lastIndex = index;
  return expression.exec(source);
}

function scanCharacterClass(pattern: string, start: number): { end: number; setNotation: boolean; strings: number } | null {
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
function tokenCode(token: string): number {
  if (token.length === 1) return token.charCodeAt(0) < 128 ? token.charCodeAt(0) : -1;
  return /^\\[!-/:-@[-`{-~]$/.test(token) ? token.charCodeAt(1) : -1;
}

const escapeSet = (token: string): CharacterSet => token === '\\d' ? DIGIT_SET : token === '\\w' ? WORD_SET : null;

function atomSet(token: string): CharacterSet {
  const code = '^$.'.includes(token) ? -1 : tokenCode(token);
  return code < 0 ? escapeSet(token) : codeRange(code, code);
}

function classSet(body: string): CharacterSet {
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

const disjoint = (first: CharacterSet, second: CharacterSet): boolean => first !== null && second !== null && (first & second) === 0n;

const newSequence = (): PatternSequence => ({ paths: 1, work: 0, atom: null, run: null, shape: [] });
const newGroup = (lookahead: boolean): PatternGroup => ({ lookahead, sequence: newSequence(), paths: 0, work: 0, repeats: false, alternation: false });
const simpleAtom = (set: CharacterSet = null): PatternAtom => ({ group: false, paths: 1, work: 0, repeats: false, alternation: false, delimited: false, set });

// A variable run of one character set can only be followed by a mandatory, disjoint atom at its greedy end, so its
// other lengths are tried and dropped instead of multiplying the paths.
function settleRun(sequence: PatternSequence, follower: CharacterSet, minimum: number): void {
  const { run } = sequence;
  if (!run) return;
  if (minimum >= 1 && disjoint(run.set, follower)) sequence.work += sequence.paths * run.counts;
  else sequence.paths *= run.counts;
  sequence.run = null;
}

function commitAtom(group: PatternGroup, length: number, minimum = 1, maximum = 1, bare = true): void {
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

function finishBranch(group: PatternGroup, length: number): void {
  commitAtom(group, length);
  settleRun(group.sequence, null, 0);
  group.paths += group.sequence.paths;
  group.work += group.sequence.work;
  group.sequence = newSequence();
}

// `(\.[a-z]+)`: one fixed delimiter, then one atom that can never consume it.
function isDelimited({ lookahead, alternation }: PatternGroup, { shape }: PatternSequence): boolean {
  return !lookahead && !alternation && shape.length === 2 && shape[0].bare && disjoint(shape[0].set, shape[1].set);
}

// One linear pass over an untrusted pattern. Returns null when it could backtrack excessively on a value of the given
// length: besides rejecting known shapes, it bounds the number of match paths, which also covers `.*.*.*` and `(?:.?){24}`.
function inspectPattern(pattern: string, length: number): { setNotation: boolean } | null {
  const groups = [newGroup(false)];
  let quantifiers = 0;
  let setNotation = false;
  let index = 0;
  while (index < pattern.length) {
    const group = groups.at(-1)!;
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
      const opening = matchAt(GROUP_OPENING, pattern, index)![0];
      if ((opening === '(' && pattern[index + 1] === '?') || groups.length > PATTERN_DEPTH_LIMIT) return null;
      groups.push(newGroup(opening === '(?=' || opening === '(?!'));
      index += opening.length;
    } else if (character === ')') {
      if (groups.length === 1) return null;
      const { sequence } = group;
      finishBranch(group, length);
      groups.pop();
      const { lookahead, paths, work, repeats, alternation } = group;
      groups.at(-1)!.sequence.atom = { group: true, paths: lookahead ? 1 : paths, work: lookahead ? work + paths : work, repeats, alternation,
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

let flagSupport: { constructor: RegExpConstructor | null; sets: boolean } = { constructor: null, sets: false };

function supportsSetsFlag(constructor: RegExpConstructor): boolean {
  if (flagSupport.constructor !== constructor) {
    let sets = true;
    try { new constructor('', 'v'); } catch { sets = false; }
    flagSupport = { constructor, sets };
  }
  return flagSupport.sets;
}

export function matchesHtmlPattern(pattern: string | null, value: string): boolean {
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
