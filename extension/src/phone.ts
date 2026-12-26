import { PHONE_DATA } from '../phone-data.js';
import { randomInt } from './generator-core.ts';
import type { CryptoSource, PhoneData, PhoneInspection, PhonePayload, PhonePolicy, PhoneSnapshot, PhoneStatus } from './types.ts';

export interface PhoneCheckOptions {
  now?: number;
  crypto?: CryptoSource;
}

export const PHONE_DATA_TTL_DAYS = 90;
const INDEX_URL = 'https://www.soumu.go.jp/main_sosiki/joho_tsusin/top/tel_number/number_shitei.html';
const DAY = 86_400_000;
let verified: PhoneSnapshot | null = null;

function exactKeys(value: unknown, keys: string[]): boolean {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...keys].sort());
}

function isCurrent(policy: PhonePolicy, now: number): boolean {
  return typeof now === 'number' && Number.isFinite(now) && now >= policy.start && now < policy.deadline;
}

function inspection(status: PhoneStatus, { asOf = null, expiresAt = null, daysRemaining = null, policy = null }:
  Partial<Omit<PhoneInspection, 'status'>> = {}): PhoneInspection {
  return { status, asOf, expiresAt, daysRemaining, policy };
}

export async function inspectPhoneData(data: PhoneData = PHONE_DATA,
  { now = Date.now(), crypto: source = globalThis.crypto }: PhoneCheckOptions = {}): Promise<PhoneInspection> {
  try {
    if (!exactKeys(data, ['payload', 'sha256']) || typeof data.payload !== 'string' || data.payload.length > 100_000 ||
      !/^[a-f0-9]{64}$/.test(data.sha256) || typeof now !== 'number' || !Number.isFinite(now)) return inspection('invalid');
    const bytes = await source.subtle!.digest('SHA-256', new TextEncoder().encode(data.payload));
    const digest = Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join('');
    if (digest !== data.sha256) return inspection('invalid');
    const payload = JSON.parse(data.payload) as PhonePayload;
    if (!exactKeys(payload, ['version', 'asOf', 'expiresAt', 'prefixes', 'sources']) || payload.version !== 1 ||
      typeof payload.asOf !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(payload.asOf)) return inspection('invalid');
    const start = Date.parse(payload.asOf + 'T00:00:00+09:00');
    const deadline = start + PHONE_DATA_TTL_DAYS * DAY;
    if (!Number.isFinite(start) || new Date(start + 9 * 3_600_000).toISOString().slice(0, 10) !== payload.asOf ||
      payload.expiresAt !== new Date(deadline).toISOString()) return inspection('invalid');
    if (!Array.isArray(payload.prefixes) || payload.prefixes.length > 900 ||
      payload.prefixes.some(prefix => typeof prefix !== 'string' || !/^070[1-9]\d{2}$/.test(prefix)) ||
      payload.prefixes.some((prefix, index) => index > 0 && payload.prefixes[index - 1] >= prefix)) return inspection('invalid');
    if (!Array.isArray(payload.sources) || payload.sources.length !== 2 || payload.sources.some(item =>
      !exactKeys(item, ['url', 'sha256']) || typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256)) ||
      payload.sources[0].url !== INDEX_URL || !/^https:\/\/www\.soumu\.go\.jp\/main_content\/[0-9]{9}\.xlsx$/.test(payload.sources[1].url)) return inspection('invalid');
    const { asOf, expiresAt } = payload;
    if (now < start) return inspection('not-yet-valid', { asOf, expiresAt });
    if (now >= deadline) return inspection('expired', { asOf, expiresAt, daysRemaining: 0 });
    const policy = Object.freeze({ start, deadline, prefixes: Object.freeze([...payload.prefixes]) });
    return inspection('valid', { asOf, expiresAt, daysRemaining: Math.ceil((deadline - now) / DAY), policy });
  } catch { return inspection('invalid'); }
}

export async function validatePhoneData(data: PhoneData = PHONE_DATA, options: PhoneCheckOptions = {}): Promise<PhonePolicy | null> {
  const result = await inspectPhoneData(data, options);
  return result.status === 'valid' ? result.policy : null;
}

export async function generatePhoneCandidate({ data = PHONE_DATA, now = Date.now(), crypto: source = globalThis.crypto }:
  PhoneCheckOptions & { data?: PhoneData } = {}): Promise<string | null> {
  verified = null;
  try {
    // A source that only replaces the random generator keeps the platform digest.
    const digestCrypto = source && 'subtle' in source ? source : globalThis.crypto;
    const policy = await validatePhoneData(data, { now, crypto: digestCrypto });
    if (!policy || policy.prefixes.length === 0) return null;
    const value = policy.prefixes[randomInt(policy.prefixes.length, source)] + String(randomInt(100_000, source)).padStart(5, '0');
    verified = { data, payload: data.payload, sha256: data.sha256, policy };
    return value;
  } catch { return null; }
}

export function isPhoneCandidate(value: unknown, { data = PHONE_DATA, now = Date.now() }: { data?: PhoneData; now?: number } = {}): boolean {
  if (!verified || verified.data !== data || verified.payload !== data.payload || verified.sha256 !== data.sha256 ||
    !isCurrent(verified.policy, now) || typeof value !== 'string') return false;
  const digits = /^070-\d{4}-\d{4}$/.test(value) ? value.replaceAll('-', '') : value;
  return /^070[1-9]\d{7}$/.test(digits) && verified.policy.prefixes.includes(digits.slice(0, 6));
}
