import { PRINTABLE_ASCII, characterKind, uniqueCharacters } from './password-characters.ts';
import type { PasswordConstraints } from './types.ts';

function splitClauses(source: string, separator: string): string[] | null {
  const parts: string[] = [];
  let start = 0;
  let bracket = false;
  for (let cursor = 0; cursor < source.length; cursor++) {
    if (source[cursor] === '[') { if (bracket) return null; bracket = true; }
    else if (source[cursor] === ']') { if (!bracket) return null; bracket = false; }
    else if (!bracket && source[cursor] === separator) { parts.push(source.slice(start, cursor)); start = cursor + 1; }
  }
  if (bracket) return null;
  parts.push(source.slice(start));
  return parts;
}

function ruleCharacters(source: string): string | null {
  const parts = splitClauses(source, ',');
  if (!parts || parts.length > 32) return null;
  let characters = '';
  for (const part of parts) {
    const token = part.trim().toLowerCase();
    if (token === 'ascii-printable' || token === 'unicode') characters += PRINTABLE_ASCII;
    else if (['upper', 'lower', 'digit', 'special'].includes(token)) {
      const kind = ({ upper: 'uppercase', lower: 'lowercase', digit: 'digits', special: 'symbols' } as Record<string, string>)[token];
      characters += [...PRINTABLE_ASCII].filter(character => characterKind(character) === kind).join('');
    } else {
      const custom = part.trim();
      if (!custom.startsWith('[') || !custom.endsWith(']') || /[^\x20-\x7e]/.test(custom)) return null;
      characters += custom.slice(1, -1);
    }
  }
  return uniqueCharacters(characters);
}

export function parsePasswordRules(value: string | null | undefined): PasswordConstraints | null {
  if (value === null || value === undefined || value.trim() === '') return null;
  const result: PasswordConstraints = { minimum: 0, maximum: null, allowed: null, required: [], maxConsecutive: null, unsupported: false };
  if (value.length > 2048) return { ...result, unsupported: true };
  const clauses = splitClauses(value, ';');
  if (!clauses || clauses.length > 32) return { ...result, unsupported: true };
  let allowed = '';
  for (const clause of clauses) {
    if (!clause.trim()) continue;
    const boundary = clause.indexOf(':');
    if (boundary < 0) return { ...result, unsupported: true };
    const key = clause.slice(0, boundary).trim().toLowerCase();
    const text = clause.slice(boundary + 1).trim();
    if (!text) continue;
    if (['minlength', 'maxlength', 'max-consecutive'].includes(key)) {
      if (!/^\d{1,6}$/.test(text)) return { ...result, unsupported: true };
      const number = Number(text);
      if (key === 'minlength') result.minimum = Math.max(result.minimum, number);
      else {
        const property = key === 'maxlength' ? 'maximum' : 'maxConsecutive';
        result[property] = result[property] === null ? number : Math.min(result[property]!, number);
      }
    } else if (key === 'allowed' || key === 'required') {
      const characters = ruleCharacters(text);
      if (characters === null) return { ...result, unsupported: true };
      allowed += characters;
      if (key === 'required' && characters) result.required.push(characters);
    } else return { ...result, unsupported: true };
  }
  result.allowed = allowed ? uniqueCharacters(allowed) : PRINTABLE_ASCII;
  return result;
}
