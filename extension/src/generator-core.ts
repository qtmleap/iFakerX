import type { CharacterKind, NameStyle, PasswordPolicy, RandomSource } from './types.ts';

export const NAME_STYLES = Object.freeze(['any', 'male', 'female', 'neutral'] as NameStyle[]);

export function randomInt(upperBound: number, source: RandomSource = globalThis.crypto): number {
  if (!Number.isInteger(upperBound) || upperBound < 1 || upperBound > 0x100000000) throw new RangeError('bad range');
  const limit = 0x100000000 - (0x100000000 % upperBound);
  const buffer = new Uint32Array(1);
  for (;;) {
    source.getRandomValues(buffer);
    if (buffer[0] < limit) return buffer[0] % upperBound;
  }
}

export const PASSWORD_LENGTH_RANGE = Object.freeze({ minimum: 8, maximum: 128 });
const PASSWORD_CLASSES = Object.freeze(['digits', 'lowercase', 'uppercase', 'symbols'] as CharacterKind[]);
export const DEFAULT_PASSWORD_POLICY = Object.freeze({ length: 32, digits: true, lowercase: true, uppercase: true, symbols: true });

export function normalizePasswordPolicy(input: unknown): PasswordPolicy {
  const value = input as PasswordPolicy;
  const keys = value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value) : null;
  if (!keys || keys.length !== 5 || !['length', ...PASSWORD_CLASSES].every((key) => Object.prototype.hasOwnProperty.call(value, key)) ||
      !Number.isInteger(value.length) || value.length < PASSWORD_LENGTH_RANGE.minimum || value.length > PASSWORD_LENGTH_RANGE.maximum ||
      PASSWORD_CLASSES.some((key) => typeof value[key] !== 'boolean') || !PASSWORD_CLASSES.some((key) => value[key])) {
    throw new Error('パスワード設定の形式が不正です。');
  }
  return { length: value.length, digits: value.digits, lowercase: value.lowercase, uppercase: value.uppercase, symbols: value.symbols };
}
