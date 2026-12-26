import { normalizeSiteOrigin, PROFILE } from '../../release/location-profile.ts';
import type { BrowserLike, Untrusted } from '../../extension/src/browser-types.ts';
import type { HmePreferencesReply, HmeSelectedClient, HmeSelectionReply, SelectionExpectation, SiteRules } from './types.ts';

/** A selection, or the preferences reply, before it is checked. */
interface Payload {
  revision?: string;
  preferences?: Untrusted;
  siteRules?: Untrusted;
  alias?: unknown;
}
/** A native reply before it is checked. */
interface RawReply {
  ok?: unknown;
  protocol?: unknown;
  requestId?: unknown;
  reason?: string;
  context: { profileId: string };
  preferences?: Untrusted;
  siteRules?: Untrusted;
  selection?: Payload;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REASONS = ['invalid-request', 'unsupported-profile', 'settings-unavailable', 'settings-changed', 'hme-disabled', 'catalog-unavailable', 'catalog-full', 'invalid-address', 'site-rules-unavailable'];
const exact = (value: unknown, keys: string[]) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
export function validSelectedAlias(value: unknown): boolean {
  // Canonical form only, as HmeStore.swift and AliasSelection.swift store it. The pattern also bounds the length.
  if (typeof value !== 'string' || !/^[a-z0-9._+-]{1,64}@icloud\.com$/.test(value)) return false;
  const local = value.split('@')[0];
  return !local.startsWith('.') && !local.endsWith('.') && !local.includes('..');
}
const preferencesValid = (value: Untrusted) => exact(value, ['schemaVersion', 'revision', 'enabled']) && value!.schemaVersion === 1 && UUID.test(value!.revision as string) && typeof value!.enabled === 'boolean';
const canonicalOrigin = (value: string) => { try { return normalizeSiteOrigin(value, PROFILE) === value; } catch { return false; } };
const siteRulesValid = (value: Untrusted) => exact(value, ['schemaVersion', 'revision', 'excludedOrigins']) && value!.schemaVersion === 1 && UUID.test(value!.revision as string) &&
  Array.isArray(value!.excludedOrigins) && value!.excludedOrigins.length <= 100 && new Set(value!.excludedOrigins).size === value!.excludedOrigins.length &&
  value!.excludedOrigins.every(canonicalOrigin);

export function createHmeSelectedClient({ browserApi, timeoutMs = 2000 }: { browserApi: BrowserLike; timeoutMs?: number }): HmeSelectedClient {
  async function request<Reply>(operation: string, fields: SelectionExpectation = {}): Promise<Reply> {
    const requestId = crypto.randomUUID();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const reply = await Promise.race([
        Promise.resolve().then(() => browserApi.runtime.sendNativeMessage('application.id', { channel: 'ifakerx-hme', protocol: 1, requestId, operation, ...fields })),
        new Promise<never>((resolve, reject) => { timer = setTimeout(() => reject(new Error('native-timeout')), timeoutMs); })
      ]) as unknown as RawReply;
      if (exact(reply, ['ok', 'protocol', 'requestId', 'reason']) && reply.ok === false && reply.protocol === 1 && reply.requestId === requestId && REASONS.includes(reply.reason!)) throw new Error(reply.reason);
      const payloads = operation === 'get-preferences' ? ['preferences', 'siteRules'] : ['selection'];
      if (!exact(reply, ['ok', 'protocol', 'requestId', 'context', ...payloads]) || reply.ok !== true || reply.protocol !== 1 || reply.requestId !== requestId ||
          !exact(reply.context, ['profileId']) || !(reply.context.profileId === 'default' || UUID.test(reply.context.profileId))) throw new Error('invalid-reply');
      const value: Payload = operation === 'get-preferences' ? reply : reply.selection!;
      if (operation === 'get-selected' && !exact(value, ['revision', 'preferences', 'siteRules', 'alias']) || !preferencesValid(value.preferences) || !siteRulesValid(value.siteRules)) throw new Error('invalid-reply');
      if (operation === 'get-selected' && (!UUID.test(value.revision!) || !(value.alias === null || validSelectedAlias(value.alias)) || !value.preferences!.enabled && value.alias !== null)) throw new Error('invalid-reply');
      return reply as unknown as Reply;
    } catch (error) {
      const message = (error as Error | undefined)?.message;
      throw new Error([...REASONS, 'native-timeout', 'invalid-reply'].includes(message!) ? message : 'native-unavailable');
    } finally { clearTimeout(timer); }
  }
  return Object.freeze({
    readPreferences: () => request<HmePreferencesReply & { siteRules: SiteRules }>('get-preferences'),
    readSelected: (expected: SelectionExpectation = {}) => request<HmeSelectionReply>('get-selected', expected)
  });
}
