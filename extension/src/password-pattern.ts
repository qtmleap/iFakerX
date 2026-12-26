import { PRINTABLE_ASCII, patternCharacterClass } from './password-characters.ts';
import type { PasswordConstraints, PatternConstraints } from './types.ts';

function repetition(source: string): Pick<PasswordConstraints, 'minimum' | 'maximum'> | null {
  if (source === '') return { minimum: 1, maximum: 1 };
  if (source === '+') return { minimum: 1, maximum: null };
  if (source === '*') return { minimum: 0, maximum: null };
  if (source === '?') return { minimum: 0, maximum: 1 };
  const match = /^\{(\d{1,6})(?:,(\d{0,6}))?\}$/.exec(source);
  if (!match) return null;
  return { minimum: Number(match[1]), maximum: match[2] === undefined ? Number(match[1]) : match[2] === '' ? null : Number(match[2]) };
}

export function parsePasswordPattern(value: unknown): PatternConstraints | null {
  if (typeof value !== 'string' || !value || value.length > 512) return null;
  let source = value.startsWith('^') ? value.slice(1) : value;
  if (source.endsWith('$') && !source.endsWith('\\$')) source = source.slice(0, -1);
  const required: string[] = [];
  let minimum = 0;
  let maximum: number | null = null;
  let clauses = 0;
  while (source.startsWith('(?=')) {
    if (++clauses > 16) return null;
    const length = /^\(\?=\.([+*?]|\{\d{1,6}(?:,\d{0,6})?\})(\$?)\)/.exec(source);
    if (length) {
      const bounds = repetition(length[1])!;
      minimum = Math.max(minimum, bounds.minimum);
      if (bounds.maximum !== null && length[2] === '$') maximum = maximum === null ? bounds.maximum : Math.min(maximum, bounds.maximum);
      source = source.slice(length[0].length);
      continue;
    }
    if (!source.startsWith('(?=.*')) return null;
    const token = patternCharacterClass(source, 5);
    if (!token || source[token.end] !== ')') return null;
    required.push(token.text);
    source = source.slice(token.end + 1);
  }
  const token = source.startsWith('.') ? { text: PRINTABLE_ASCII, end: 1 } : patternCharacterClass(source);
  if (!token || (source[0] !== '[' && source[0] !== '\\' && source[0] !== '.')) return null;
  const bounds = repetition(source.slice(token.end));
  if (!bounds) return null;
  minimum = Math.max(minimum, bounds.minimum);
  if (bounds.maximum !== null) maximum = maximum === null ? bounds.maximum : Math.min(maximum, bounds.maximum);
  return { minimum, maximum, allowed: token.text, required };
}
