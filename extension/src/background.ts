import { PROFILE } from './location-profile.ts';
import { createSiteAuthority } from './site-permissions.ts';
import { loadAddressCandidate } from './address-data.ts';
import { NAME_STYLES } from './generator-core.ts';
import { loadNameCandidate } from './name-candidate.ts';
import type { BrowserLike, RuntimeLike, Untrusted } from './browser-types.ts';
import type { AddressRecord, LocationProfile, NameStyle, PageRequest, PageResponseBody, PersonProfile, SiteAuthority } from './types.ts';

const PROTOCOL = 4;
const PAGE_PORT = 'ifakerx-page-v4';
const MAX_IN_FLIGHT = 4;
const REQUEST_KEYS = ['protocol', 'type', 'requestId'];
const REQUEST_FIELDS = new Map<unknown, readonly string[]>([['authorize', ['operation']], ['address', []], ['name', ['nameStyle']]]);
const STOP_ACK_KEYS = ['protocol', 'type', 'stopId'];
const REVOKING_REASONS = ['site-excluded', 'needs-permission', 'stale-document'];
const KNOWN_ERRORS = ['stale-settings', 'invalid-ui-sender', 'invalid-change', 'site-conflict', 'settings-unavailable', 'persistence-failed'];

const hasExactKeys = (message: Untrusted, keys: readonly string[]) => !!message && typeof message === 'object' && !Array.isArray(message) &&
  Object.keys(message).length === keys.length && keys.every(key => Object.hasOwn(message, key));

export interface BackgroundOptions {
  browserApi?: BrowserLike;
  profile?: LocationProfile | null;
  stopTimeoutMs?: number;
  loadAddressCandidate?(options: { runtime: RuntimeLike }): Promise<AddressRecord>;
  loadNameCandidate?(options: { nameStyle: NameStyle; runtime: RuntimeLike }): PersonProfile | Promise<PersonProfile>;
}

export function installBackground({ browserApi = globalThis.browser!, profile = PROFILE, stopTimeoutMs,
  loadAddressCandidate: addressLoader = loadAddressCandidate, loadNameCandidate: nameLoader = loadNameCandidate }: BackgroundOptions = {}): SiteAuthority {
  const production = profile?.kind === 'permission-scoped-https';
  const authority = createSiteAuthority({ browserApi, profile, stopTimeoutMs,
    loadAddressCandidate: () => addressLoader({ runtime: browserApi.runtime }),
    loadNameCandidate: options => nameLoader({ ...options, runtime: browserApi.runtime }) });
  browserApi.runtime.onConnect.addListener((port) => {
    const binding = port.name === PAGE_PORT ? authority.bindDocument(port) : null;
    if (!binding) { try { port.disconnect(); } catch {} return; }
    let inFlight = 0;
    let lastRequestId = 0;
    let chain: Promise<void> = Promise.resolve();
    async function respond(message: PageRequest) {
      if (!binding!.live) return;
      let response: PageResponseBody;
      try {
        if (message.type === 'authorize') response = await authority.authorize(binding!, message.operation);
        else if (message.type === 'address') response = { ok: true, address: await authority.getAddress(binding!) };
        else if (NAME_STYLES.includes(message.nameStyle)) response = { ok: true, name: await authority.getName(binding!, message.nameStyle) };
        else response = { ok: false, reason: 'request-denied' };
      } catch (error) {
        const reason = (error as { reason?: string } | null | undefined)?.reason;
        // A revoking denial keeps its reason, so an address or name request also invalidates the queue behind it.
        response = { ok: false, reason: REVOKING_REASONS.includes(reason as string) ? reason as string : 'request-denied' };
      }
      try { port.postMessage({ ...response, protocol: PROTOCOL, type: 'response', requestId: message.requestId }); } catch {}
      if (response.ok === false && REVOKING_REASONS.includes(response.reason)) void authority.invalidateDocument(binding!);
    }
    port.onDisconnect.addListener(() => { void authority.invalidateDocument(binding, { disconnected: true }); });
    port.onMessage.addListener((message) => {
      if (message?.protocol === PROTOCOL && message.type === 'stop-ack') {
        if (!hasExactKeys(message, STOP_ACK_KEYS) || !authority.acknowledgeStop(binding, message.stopId)) void authority.invalidateDocument(binding);
        return;
      }
      const fields = REQUEST_FIELDS.get(message?.type);
      if (message?.protocol !== PROTOCOL || !fields || !hasExactKeys(message, [...REQUEST_KEYS, ...fields]) ||
        !Number.isSafeInteger(message.requestId) || message.requestId as number <= lastRequestId || inFlight >= MAX_IN_FLIGHT) {
        void authority.invalidateDocument(binding);
        return;
      }
      lastRequestId = message.requestId as number;
      inFlight += 1;
      // A page may cancel a request and send the next one before this one settles, so requests queue instead of overlapping.
      chain = chain.then(() => respond(message as unknown as PageRequest)).finally(() => { inFlight -= 1; });
    });
  });
  browserApi.runtime.onMessage.addListener(async (message, sender) => {
    if (message?.protocol !== PROTOCOL || !authority.isUiSender(sender)) return { ok: false, reason: 'invalid-ui-sender' };
    try {
      if (message.type === 'ui-state' && hasExactKeys(message, ['protocol', 'type'])) return { ok: true, ...await authority.getState() };
      if (message.type === 'ui-change' && hasExactKeys(message, ['protocol', 'type', 'command'])) {
        if (production) return { ok: false, reason: 'read-only' };
        return await authority.changePolicy(message.command as Untrusted, sender);
      }
      if (message.type === 'popup-target' && hasExactKeys(message, ['protocol', 'type', 'tabId'])) return await authority.targetFor(message.tabId, sender);
      return { ok: false, reason: 'invalid-request' };
    } catch (error) {
      const reason = (error as Error | null | undefined)?.message;
      return { ok: false, reason: KNOWN_ERRORS.includes(reason as string) ? reason : 'change-failed' };
    }
  });
  for (const changed of [browserApi.runtime.onInstalled, browserApi.runtime.onStartup]) changed?.addListener(() => { void authority.reconcile(); });
  browserApi.storage?.onChanged?.addListener(authority.storageChanged);
  browserApi.permissions?.onAdded?.addListener(() => { void authority.reconcile(); });
  browserApi.permissions?.onRemoved?.addListener(authority.permissionsChanged);
  browserApi.tabs?.onUpdated?.addListener(authority.tabChanged);
  browserApi.tabs?.onRemoved?.addListener(authority.tabRemoved);
  return authority;
}
