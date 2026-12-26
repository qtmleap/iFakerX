import type { CharacterKind, CharacterToken } from './types.ts';

export const PASSWORD_CHARACTERS = Object.freeze({
  uppercase: 'ABCDEFGHJKLMNPQRSTUVWXYZ', lowercase: 'abcdefghijkmnopqrstuvwxyz',
  digits: '23456789', symbols: '!#$%&*+-=?@^_',
});
export const PRINTABLE_ASCII = Array.from({ length: 95 }, (_, index) => String.fromCharCode(index + 32)).join('');
export const uniqueCharacters = (text: string): string => [...new Set(text)].join('');
export const intersectCharacters = (left: string | null, right: string | null): string | null => left === null ? right : right === null ? left : [...left].filter(character => right.includes(character)).join('');

export function characterKind(character: string): CharacterKind {
  if (/[A-Z]/.test(character)) return 'uppercase';
  if (/[a-z]/.test(character)) return 'lowercase';
  if (/[0-9]/.test(character)) return 'digits';
  return 'symbols';
}

export function characterToken(source: string, offset = 0): CharacterToken | null {
  const first = source[offset];
  if (!first) return null;
  if (first !== '\\') return first.charCodeAt(0) >= 32 && first.charCodeAt(0) <= 126 ? { text: first, end: offset + 1 } : null;
  const escaped = source[offset + 1];
  if (escaped === 'd') return { text: '0123456789', end: offset + 2 };
  if (escaped === 'w') return { text: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_', end: offset + 2 };
  if (escaped === 's') return { text: ' ', end: offset + 2 };
  return escaped && /[^A-Za-z0-9]/.test(escaped) ? { text: escaped, end: offset + 2 } : null;
}

export function patternCharacterClass(source: string, offset = 0): CharacterToken | null {
  if (source[offset] !== '[') return characterToken(source, offset);
  let cursor = offset + 1;
  const negative = source[cursor] === '^';
  if (negative) cursor++;
  let characters = '';
  while (cursor < source.length && source[cursor] !== ']') {
    if (source.startsWith('&&', cursor) || source.startsWith('--', cursor) || source[cursor] === '[') return null;
    const token = characterToken(source, cursor);
    if (!token) return null;
    cursor = token.end;
    if (source[cursor] === '-' && source[cursor + 1] !== ']') {
      const last = characterToken(source, cursor + 1);
      if (!last || token.text.length !== 1 || last.text.length !== 1 || token.text > last.text) return null;
      for (let code = token.text.charCodeAt(0); code <= last.text.charCodeAt(0); code++) characters += String.fromCharCode(code);
      cursor = last.end;
    } else characters += token.text;
  }
  if (!characters || source[cursor] !== ']') return null;
  const unique = uniqueCharacters(characters);
  return { text: negative ? [...PRINTABLE_ASCII].filter(character => !unique.includes(character)).join('') : unique, end: cursor + 1 };
}
