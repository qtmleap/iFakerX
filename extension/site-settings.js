import { NAME_STYLES, normalizePasswordPolicy, DEFAULT_PASSWORD_POLICY } from './generator-core.js';
import { normalizeSiteOrigin, PROFILE } from './location-profile.js';

const SETTINGS_KEY = 'ifakerxSitePolicyV3';
const LEGACY_SETTINGS_KEY = 'ifakerxSiteSettings';
const MAX_ENTRIES = 100;
const SETTINGS_FIELDS = ['version', 'scopeConfirmed', 'excludedOrigins', 'siteOverrides'];
const BEHAVIOR_FIELD = 'defaultBehavior';
const POLICY_FIELD = 'passwordPolicy';
const BEHAVIOR_FIELDS = ['trigger', 'mode', 'autoApproved', 'fillPassword', 'fillTel', 'nameStyle'];
const OVERRIDE_FIELDS = ['origin', 'trigger', 'mode', 'autoApproved', 'fillPassword', 'fillTel', 'nameStyle'];
const OVERRIDE_FLAGS = ['autoApproved', 'fillPassword', 'fillTel'];

const hasOwn = (record, key) => Object.prototype.hasOwnProperty.call(record, key);
const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const hasExactFields = (record, fields) => {
  const keys = Object.keys(record).filter((key) => key !== POLICY_FIELD);
  return keys.length === fields.length && fields.every((field) => hasOwn(record, field));
};
const withPolicy = (source, result) => {
  if (hasOwn(source, POLICY_FIELD)) result[POLICY_FIELD] = normalizePasswordPolicy(source[POLICY_FIELD]);
  return result;
};
const behaviorDefaults = () => ({
  trigger: 'load', mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any',
});

const hasSettingsFields = (record) => {
  const keys = Object.keys(record);
  return SETTINGS_FIELDS.every((field) => hasOwn(record, field)) &&
    keys.every((key) => SETTINGS_FIELDS.includes(key) || key === BEHAVIOR_FIELD);
};
const unarmed = (behavior) => ({ ...behavior, mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false });

export function normalizeOrigin(input, profile = PROFILE) {
  return normalizeSiteOrigin(input, profile);
}

export function defaultSettings() {
  return { version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [] };
}

function validateExcludedOrigins(list, profile) {
  const origins = [];
  for (const entry of list) {
    const origin = normalizeOrigin(entry, profile);
    if (origins.includes(origin)) throw new Error('同じ origin が重複しています。');
    origins.push(origin);
  }
  return origins;
}

function validateOverride(record, profile) {
  if (!isRecord(record) || !hasExactFields(record, OVERRIDE_FIELDS) ||
      OVERRIDE_FLAGS.some((flag) => typeof record[flag] !== 'boolean') ||
      !['manual', 'focus', 'load'].includes(record.trigger) || !['confirm', 'auto'].includes(record.mode)) {
    throw new Error('サイト設定の形式が不正です。');
  }
  if (!NAME_STYLES.includes(record.nameStyle)) throw new Error('名前の候補の形式が不正です。');
  const mode = record.trigger === 'manual' ? 'confirm' : record.mode;
  if (mode === 'auto' && record.autoApproved !== true) throw new Error('自動入力には明示的な許可が必要です。');
  return withPolicy(record, {
    origin: normalizeOrigin(record.origin, profile), trigger: record.trigger, mode,
    autoApproved: mode === 'auto', fillPassword: record.fillPassword, fillTel: record.fillTel, nameStyle: record.nameStyle,
  });
}

function validateDefaultBehavior(record) {
  if (!isRecord(record) || !hasExactFields(record, BEHAVIOR_FIELDS) ||
      OVERRIDE_FLAGS.some((flag) => typeof record[flag] !== 'boolean') ||
      !['focus', 'load'].includes(record.trigger) || !['confirm', 'auto'].includes(record.mode)) {
    throw new Error('初期設定の形式が不正です。');
  }
  if (!NAME_STYLES.includes(record.nameStyle)) throw new Error('名前の候補の形式が不正です。');
  if (record.mode === 'auto' && record.autoApproved !== true) throw new Error('自動入力には明示的な許可が必要です。');
  return withPolicy(record, {
    trigger: record.trigger, mode: record.mode, autoApproved: record.mode === 'auto',
    fillPassword: record.fillPassword, fillTel: record.fillTel, nameStyle: record.nameStyle,
  });
}

export function validateSettings(input, profile = PROFILE) {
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
  const result = { version: 3, scopeConfirmed: input.scopeConfirmed, excludedOrigins, siteOverrides };
  if (hasOwn(input, BEHAVIOR_FIELD)) result[BEHAVIOR_FIELD] = validateDefaultBehavior(input[BEHAVIOR_FIELD]);
  return result;
}

export function resolvePolicy(settings, url, profile = PROFILE) {
  let origin = null;
  try {
    origin = normalizeOrigin(typeof url === 'string' ? url : url?.href, profile);
  } catch {}
  const disabled = { origin, enabled: false, excluded: false, ...behaviorDefaults(), passwordPolicy: { ...DEFAULT_PASSWORD_POLICY } };
  if (!origin || settings === null || settings === undefined) return disabled;
  let validated;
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
  const behavior = validated.scopeConfirmed ? stored
    : { ...stored, mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false };
  return { origin: overrideOrigin, enabled: true, excluded: false, ...behavior, passwordPolicy: sitePolicy ? { ...sitePolicy } : effectivePolicy };
}

export async function readSettings(storage, profile = PROFILE) {
  const unreadable = { state: 'unreadable', settings: null, legacyPresent: false };
  let stored;
  try {
    stored = await storage.get([SETTINGS_KEY, LEGACY_SETTINGS_KEY]);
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

export async function saveSettings(settings, storage, profile = PROFILE) {
  const validated = validateSettings(settings, profile);
  await storage.set({ [SETTINGS_KEY]: validated });
  return validated;
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
