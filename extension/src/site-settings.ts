import { NAME_STYLES, normalizePasswordPolicy, DEFAULT_PASSWORD_POLICY } from './generator-core.ts';
import { normalizeSiteOrigin, PROFILE } from './location-profile.ts';
import type { StorageAreaLike } from './browser-types.ts';
import type { DefaultBehavior, LocationProfile, NameStyle, PasswordPolicy, Policy, SiteBehavior, SiteOverride, SiteSettings, StoredSettings } from './types.ts';

type Fields = Record<string, unknown>;
type Profile = LocationProfile | null;

const SETTINGS_KEY = 'ifakerxSitePolicyV3';
const LEGACY_SETTINGS_KEY = 'ifakerxSiteSettings';
const MAX_ENTRIES = 100;
const SETTINGS_FIELDS = ['version', 'scopeConfirmed', 'excludedOrigins', 'siteOverrides'];
const BEHAVIOR_FIELD = 'defaultBehavior';
const POLICY_FIELD = 'passwordPolicy';
const BEHAVIOR_FIELDS = ['trigger', 'mode', 'autoApproved', 'fillPassword', 'fillTel', 'nameStyle'];
const OVERRIDE_FIELDS = ['origin', 'trigger', 'mode', 'autoApproved', 'fillPassword', 'fillTel', 'nameStyle'];
const OVERRIDE_FLAGS = ['autoApproved', 'fillPassword', 'fillTel'];

const hasOwn = (record: object, key: string) => Object.prototype.hasOwnProperty.call(record, key);
const isRecord = (value: unknown): value is Fields => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const hasExactFields = (record: Fields, fields: readonly string[]) => {
  const keys = Object.keys(record).filter((key) => key !== POLICY_FIELD);
  return keys.length === fields.length && fields.every((field) => hasOwn(record, field));
};
const withPolicy = <Result extends { passwordPolicy?: PasswordPolicy }>(source: Fields, result: Result): Result => {
  if (hasOwn(source, POLICY_FIELD)) result[POLICY_FIELD] = normalizePasswordPolicy(source[POLICY_FIELD]);
  return result;
};
const behaviorDefaults = (): DefaultBehavior => ({
  trigger: 'load', mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any',
});

const hasSettingsFields = (record: Fields) => {
  const keys = Object.keys(record);
  return SETTINGS_FIELDS.every((field) => hasOwn(record, field)) &&
    keys.every((key) => SETTINGS_FIELDS.includes(key) || key === BEHAVIOR_FIELD);
};
const unarmed = <Behavior extends SiteBehavior>(behavior: Behavior): Behavior => ({ ...behavior, mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false });

export function normalizeOrigin(input: unknown, profile: Profile = PROFILE): string {
  return normalizeSiteOrigin(input, profile);
}

export function defaultSettings(): SiteSettings {
  return { version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [] };
}

function validateExcludedOrigins(list: readonly unknown[], profile: Profile) {
  const origins: string[] = [];
  for (const entry of list) {
    const origin = normalizeOrigin(entry, profile);
    if (origins.includes(origin)) throw new Error('同じ origin が重複しています。');
    origins.push(origin);
  }
  return origins;
}

function validateOverride(record: unknown, profile: Profile): SiteOverride {
  if (!isRecord(record) || !hasExactFields(record, OVERRIDE_FIELDS) ||
      OVERRIDE_FLAGS.some((flag) => typeof record[flag] !== 'boolean') ||
      !['manual', 'focus', 'load'].includes(record.trigger as string) || !['confirm', 'auto'].includes(record.mode as string)) {
    throw new Error('サイト設定の形式が不正です。');
  }
  if (!NAME_STYLES.includes(record.nameStyle as NameStyle)) throw new Error('名前の候補の形式が不正です。');
  // The checks above leave only the origin and the password policy open, which are checked below.
  const { trigger, fillPassword, fillTel, nameStyle, ...checked } = record as unknown as SiteOverride;
  const mode = trigger === 'manual' ? 'confirm' : checked.mode;
  if (mode === 'auto' && checked.autoApproved !== true) throw new Error('自動入力には明示的な許可が必要です。');
  return withPolicy<SiteOverride>(record, {
    origin: normalizeOrigin(record.origin, profile), trigger, mode, autoApproved: mode === 'auto', fillPassword, fillTel, nameStyle,
  });
}

function validateDefaultBehavior(record: unknown): DefaultBehavior {
  if (!isRecord(record) || !hasExactFields(record, BEHAVIOR_FIELDS) ||
      OVERRIDE_FLAGS.some((flag) => typeof record[flag] !== 'boolean') ||
      !['focus', 'load'].includes(record.trigger as string) || !['confirm', 'auto'].includes(record.mode as string)) {
    throw new Error('初期設定の形式が不正です。');
  }
  if (!NAME_STYLES.includes(record.nameStyle as NameStyle)) throw new Error('名前の候補の形式が不正です。');
  if (record.mode === 'auto' && record.autoApproved !== true) throw new Error('自動入力には明示的な許可が必要です。');
  const { trigger, mode, fillPassword, fillTel, nameStyle } = record as unknown as DefaultBehavior;
  return withPolicy<DefaultBehavior>(record, { trigger, mode, autoApproved: mode === 'auto', fillPassword, fillTel, nameStyle });
}

export function validateSettings(input: unknown, profile: Profile = PROFILE): SiteSettings {
  if (!isRecord(input) || !hasSettingsFields(input) || input.version !== 3 ||
      typeof input.scopeConfirmed !== 'boolean' || !Array.isArray(input.excludedOrigins) ||
      !Array.isArray(input.siteOverrides) || input.excludedOrigins.length > MAX_ENTRIES ||
      input.siteOverrides.length > MAX_ENTRIES) {
    throw new Error('設定の形式が不正です。');
  }
  const excludedOrigins = validateExcludedOrigins(input.excludedOrigins, profile);
  const siteOverrides = input.siteOverrides.map((record) => validateOverride(record, profile));
  if (new Set(siteOverrides.map((record) => record.origin)).size !== siteOverrides.length) {
    throw new Error('同じ origin が重複しています。');
  }
  const result: SiteSettings = { version: 3, scopeConfirmed: input.scopeConfirmed, excludedOrigins, siteOverrides };
  if (hasOwn(input, BEHAVIOR_FIELD)) result[BEHAVIOR_FIELD] = validateDefaultBehavior(input[BEHAVIOR_FIELD]);
  return result;
}

export function resolvePolicy(settings: unknown, url: string | { readonly href: string } | null | undefined, profile: Profile = PROFILE): Policy {
  let origin: string | null = null;
  try {
    origin = normalizeOrigin(typeof url === 'string' ? url : url?.href, profile);
  } catch {}
  const disabled: Policy = { origin, enabled: false, excluded: false, ...behaviorDefaults(), passwordPolicy: { ...DEFAULT_PASSWORD_POLICY } };
  if (!origin || settings === null || settings === undefined) return disabled;
  let validated: SiteSettings;
  try {
    validated = validateSettings(settings, profile);
  } catch {
    return disabled;
  }
  if (validated.excludedOrigins.includes(origin)) return { ...disabled, excluded: true };
  const override = validated.siteOverrides.find((record) => record.origin === origin);
  const effectivePolicy = { ...(validated.defaultBehavior?.passwordPolicy ?? DEFAULT_PASSWORD_POLICY) };
  if (!override) {
    const saved = validated.defaultBehavior ?? behaviorDefaults();
    return { ...disabled, enabled: true, ...(validated.scopeConfirmed ? saved : unarmed(saved)), passwordPolicy: effectivePolicy };
  }
  const { origin: overrideOrigin, passwordPolicy: sitePolicy, ...stored } = override;
  const behavior = validated.scopeConfirmed ? stored : unarmed(stored);
  return { origin: overrideOrigin, enabled: true, excluded: false, ...behavior, passwordPolicy: sitePolicy ? { ...sitePolicy } : effectivePolicy };
}

export async function readSettings(storage: Pick<StorageAreaLike, 'get'> | undefined, profile: Profile = PROFILE): Promise<StoredSettings> {
  const unreadable: StoredSettings = { state: 'unreadable', settings: null, legacyPresent: false };
  let stored: Fields;
  try {
    stored = await storage!.get([SETTINGS_KEY, LEGACY_SETTINGS_KEY]);
  } catch {
    return unreadable;
  }
  if (!isRecord(stored)) return unreadable;
  const legacyPresent = hasOwn(stored, LEGACY_SETTINGS_KEY);
  if (!hasOwn(stored, SETTINGS_KEY)) return { state: 'absent', settings: defaultSettings(), legacyPresent };
  try {
    return { state: 'ok', settings: validateSettings(stored[SETTINGS_KEY], profile), legacyPresent };
  } catch {
    return { state: 'invalid', settings: null, legacyPresent };
  }
}

export async function saveSettings(settings: unknown, storage: Pick<StorageAreaLike, 'set'>, profile: Profile = PROFILE): Promise<SiteSettings> {
  const validated = validateSettings(settings, profile);
  await storage.set({ [SETTINGS_KEY]: validated });
  return validated;
}

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Fields)[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
