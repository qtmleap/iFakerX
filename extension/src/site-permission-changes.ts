import { defaultSettings, normalizeOrigin, validateSettings } from './site-settings.ts';
import type { BrowserLike, MessageSenderLike, RuntimeLike, Untrusted } from './browser-types.ts';
import type { AddressRecord, LocationProfile, NativeFailure, PersonProfile, SettingsCommandBody, SettingsCommandType, SiteBehavior, SiteSettings,
  StopOutcome, StopSummary, StoredSettings } from './types.ts';

type Profile = LocationProfile | null;

const OLD_SCRIPT_PREFIX = 'ifakerx-v2-';

export const COMMAND_KEYS: Readonly<Record<SettingsCommandType, readonly string[]>> = {
  reset: [], 'exclude-add': ['origin'], 'exclude-remove': ['origin'],
  'override-set': ['record'], 'override-remove': ['origin'],
};

export function nextSettings(type: SettingsCommandType, command: SettingsCommandBody, origin: string | null, stored: StoredSettings, profile: Profile): SiteSettings {
  if (type === 'reset') return defaultSettings();
  if (stored.state !== 'ok' && stored.state !== 'absent') throw new Error('settings-unavailable');
  const loaded = stored.state === 'ok' ? stored.settings : defaultSettings();
  const unarm = <Behavior extends SiteBehavior>(item: Behavior): Behavior => ({ ...item, mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false });
  const base = loaded.scopeConfirmed ? loaded : { ...loaded, siteOverrides: loaded.siteOverrides.map(unarm),
    ...(Object.hasOwn(loaded, 'defaultBehavior') ? { defaultBehavior: unarm(loaded.defaultBehavior!) } : {}) };
  const { excludedOrigins, siteOverrides } = base;
  let next: SiteSettings;
  if (type === 'exclude-add') {
    if (excludedOrigins.includes(origin!)) throw new Error('site-conflict');
    next = { ...base, scopeConfirmed: true, excludedOrigins: [...excludedOrigins, origin!] };
  } else if (type === 'exclude-remove') {
    if (!excludedOrigins.includes(origin!)) throw new Error('site-conflict');
    next = { ...base, scopeConfirmed: true, excludedOrigins: excludedOrigins.filter(item => item !== origin) };
  } else if (type === 'override-set') {
    const record = { ...(command as Extract<SettingsCommandBody, { type: 'override-set' }>).record, origin: origin! };
    next = { ...base, scopeConfirmed: true, siteOverrides: [...siteOverrides.filter(item => item.origin !== origin), record] };
  } else {
    if (!siteOverrides.some(item => item.origin === origin)) throw new Error('site-conflict');
    next = { ...base, scopeConfirmed: true, siteOverrides: siteOverrides.filter(item => item.origin !== origin) };
  }
  try { return validateSettings(next, profile); }
  catch { throw new Error('invalid-change'); }
}

/** Checks a change from a page of the extension, except its revision, and normalizes the site that it is about. */
export function checkCommand(command: Untrusted, profile: Profile): { type: SettingsCommandType; origin: string | null } {
  const type = command?.type as SettingsCommandType;
  if (!command || typeof command !== 'object' || Array.isArray(command) || typeof type !== 'string' ||
    !Object.hasOwn(COMMAND_KEYS, type) ||
    Object.keys(command).sort().join() !== ['expectedRevision', 'type', ...COMMAND_KEYS[type]].sort().join()) throw new Error('invalid-change');
  let origin: string | null = null;
  try {
    if (COMMAND_KEYS[type].includes('origin')) origin = normalizeOrigin(command.origin, profile);
    if (type === 'override-set') origin = normalizeOrigin((command.record as Untrusted)?.origin, profile);
  } catch { throw new Error('invalid-change'); }
  return { type, origin };
}

// What the stored settings say

const NATIVE_REASONS: readonly NativeFailure[] = ['native-timeout', 'native-unavailable', 'native-invalid-settings', 'native-settings-absent'];

/** The native failure that is reported for any state other than ok. */
export const nativeReason = (state: string): NativeFailure =>
  NATIVE_REASONS.includes(state as NativeFailure) ? state as NativeFailure : 'native-unavailable';
export const settingsReason = (stored: StoredSettings, production: boolean) =>
  production && stored.state !== 'ok' ? nativeReason(stored.state) : 'settings-unavailable';
export const isUsable = (stored: StoredSettings, production: boolean) => stored.state === 'ok' || (!production && stored.state === 'absent');
export const signature = (value: unknown) => JSON.stringify(value ?? null);
export const settingsSnapshot = (value: StoredSettings) =>
  signature({ state: value.state, settings: value.settings, nativeRevision: value.nativeRevision ?? null });

// Addresses of documents and pages

export function hostPattern(origin: string): string {
  const location = new URL(origin);
  return `${location.protocol}//${location.hostname}/*`;
}

/** The address without its fragment. Throws when there is none. */
export function documentUrl(url: string | undefined): string {
  const location = new URL(url!);
  location.hash = '';
  return location.href;
}

/** Whether a message comes from one of these pages of the extension itself. */
export function isSenderPage(runtime: RuntimeLike | undefined, sender: MessageSenderLike | undefined, filenames: readonly string[]): boolean {
  if (!sender || sender.id !== runtime?.id || typeof sender.url !== 'string') return false;
  try {
    const actual = new URL(sender.url);
    return filenames.some(filename => {
      const expected = new URL(runtime!.getURL(filename));
      return actual.protocol === expected.protocol && actual.host === expected.host && actual.pathname === expected.pathname &&
        !actual.username && !actual.password;
    });
  } catch { return false; }
}

/** Removes the content scripts that version 2 registered, and tells whether none is left. */
export async function retireOldRegistrations(browserApi: BrowserLike): Promise<boolean> {
  try {
    const scripting = browserApi?.scripting;
    if (!scripting?.getRegisteredContentScripts || !scripting?.unregisterContentScripts) return false;
    const owned = (script: { id: string }) => typeof script?.id === 'string' && script.id.startsWith(OLD_SCRIPT_PREFIX);
    const stale = (await scripting.getRegisteredContentScripts()).filter(owned).map(script => script.id);
    if (!stale.length) return true;
    await scripting.unregisterContentScripts({ ids: stale });
    return !(await scripting.getRegisteredContentScripts()).some(owned);
  } catch { return false; }
}

// Responses

export const summarizeStops = (outcomes: readonly StopOutcome[]): StopSummary => ({
  acknowledged: outcomes.filter(outcome => outcome === 'acknowledged').length,
  reloadNeeded: outcomes.filter(outcome => outcome === 'reload-needed').length });

export function checkAddress(result: AddressRecord): AddressRecord {
  if (!/^[0-9]{7}$/.test(result?.postalCode) || (['prefecture', 'city', 'town'] as const).some(key => typeof result[key] !== 'string' || !result[key] || result[key].length > 150)) throw new Error('invalid-address');
  return { postalCode: result.postalCode, prefecture: result.prefecture, city: result.city, town: result.town };
}

export function checkName(result: PersonProfile): PersonProfile {
  const { family, given, familyKana, givenKana, romaji } = result ?? {};
  if ([family, given, familyKana, givenKana].some(value => typeof value !== 'string' || !value || value.length > 50) ||
    typeof romaji !== 'string' || !/^[a-z]{1,24}$/.test(romaji)) throw new Error('invalid-name');
  return { family, given, familyKana, givenKana, romaji };
}
