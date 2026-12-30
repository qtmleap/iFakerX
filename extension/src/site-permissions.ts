import { PROFILE, isProfileLocation } from './location-profile.ts';
import { normalizeOrigin, readSettings, resolvePolicy, saveSettings, validateSettings } from './site-settings.ts';
import { createNativeSettings } from './native-settings.ts';
import { checkAddress, checkCommand, checkName, documentUrl, hostPattern, isSenderPage, isUsable, nativeReason, nextSettings, retireOldRegistrations,
  settingsReason, settingsSnapshot, signature, summarizeStops } from './site-permission-changes.ts';
import type { BrowserLike, MessageSenderLike, PortLike, StorageChangesLike, TabChangeLike, Untrusted } from './browser-types.ts';
import type { AddressRecord, AuthorizationResult, Denied, DocumentContext, LocationProfile, NameStyle, PersonProfile, PopupTargetResponse,
  SettingsChange, SettingsCommand, SettingsState, SiteAuthority, SiteSettings, StopOutcome, StopSummary, StoredSettings } from './types.ts';

const POLICY_KEY = 'ifakerxSitePolicyV3';
const PAGE_PORT = 'ifakerx-page-v4';
const PROTOCOL = 4;
const PRODUCTION = 'permission-scoped-https';
const OPERATIONS = ['scan', 'generate', 'fill'];
const ALL_ORIGINS = '*';
const CLOSING_TYPES = ['exclude-add', 'override-set', 'override-remove'];
const UNREADABLE: StoredSettings = Object.freeze({ state: 'unreadable', settings: null, legacyPresent: false });
// Native failures that say nothing about the stored policy. They deny one request and leave every document as it is.
const TRANSIENT_ERRORS = ['native-timeout', 'native-busy'];
type FreshSettings = StoredSettings & { readonly transient?: boolean };

export interface SiteAuthorityOptions {
  browserApi: BrowserLike;
  profile?: LocationProfile | null;
  loadAddressCandidate(): AddressRecord | Promise<AddressRecord>;
  loadNameCandidate(options: { nameStyle: NameStyle }): PersonProfile | Promise<PersonProfile>;
  crypto?: Pick<Crypto, 'randomUUID'>;
  stopTimeoutMs?: number;
  nativeTimeoutMs?: number;
}

export function createSiteAuthority({ browserApi, profile = PROFILE, loadAddressCandidate, loadNameCandidate,
  crypto = globalThis.crypto, stopTimeoutMs = 2000, nativeTimeoutMs }: SiteAuthorityOptions): SiteAuthority {
  const production = profile?.kind === PRODUCTION;
  const native = production ? createNativeSettings({ browserApi, profile, ...(nativeTimeoutMs === undefined ? {} : { timeoutMs: nativeTimeoutMs }) }) : null;
  // Set once nothing is left to stage. `paused` marks that a candidate now waits beside a store that was in use.
  let stageAttempted = false;
  let paused = false;
  const epoch = crypto.randomUUID();
  let counter = 0;
  let stopCounter = 0;
  let queue: Promise<unknown> = Promise.resolve();
  // Whether `state` comes from a read that says something about the stored policy.
  let established = false;
  let cleanupComplete = false;
  let activeMutations = 0;
  let state = UNREADABLE;
  let latest: FreshSettings = UNREADABLE;
  let expectedWrite: string | null = null;
  const stopTotals: StopSummary = { acknowledged: 0, reloadNeeded: 0 };
  const contexts = new Set<DocumentContext>();
  const documents = new Map<number, DocumentContext>();
  const closing = new Map<string, number>();
  const revision = () => `${epoch}:${counter}`;
  const originOf = (url: unknown) => normalizeOrigin(url, profile);
  // A page that changes its own address stays the same document. A replaced one closes its port, or loses it to the next one.
  // Addresses that the profile does not allow, or that are none, have no origin and so belong to another document.
  const staysOn = (context: DocumentContext, url: string | undefined) => {
    try { return originOf(documentUrl(url)) === context.origin; } catch { return false; }
  };
  const isClosed = (origin: string) => closing.has(ALL_ORIGINS) || closing.has(origin);
  const usable = (stored: StoredSettings) => isUsable(stored, production);

  function enqueue<Result>(action: () => Result | Promise<Result>): Promise<Result> {
    const pending = queue.then(action);
    queue = pending.catch(() => {});
    return pending;
  }

  function closeScope(scope: string) {
    closing.set(scope, (closing.get(scope) ?? 0) + 1);
    return () => {
      const remaining = closing.get(scope)! - 1;
      if (remaining > 0) closing.set(scope, remaining); else closing.delete(scope);
    };
  }

  function closePort(context: DocumentContext) {
    try { context.port.disconnect(); } catch {}
  }

  function settleStop(context: DocumentContext, stopId: string, outcome: StopOutcome) {
    const record = context.stops.get(stopId);
    if (!record) return false;
    clearTimeout(record.timer);
    context.stops.delete(stopId);
    stopTotals[outcome === 'acknowledged' ? 'acknowledged' : 'reloadNeeded'] += 1;
    record.resolve(outcome);
    return true;
  }

  function startStop(context: DocumentContext) {
    return new Promise<StopOutcome>(resolve => {
      stopCounter += 1;
      const stopId = `${epoch}:stop:${stopCounter}`;
      const timer = setTimeout(() => { if (settleStop(context, stopId, 'reload-needed')) closePort(context); }, stopTimeoutMs);
      timer?.unref?.();
      context.stops.set(stopId, { resolve, timer });
      try { context.port.postMessage({ protocol: PROTOCOL, type: 'stop', stopId }); }
      catch { settleStop(context, stopId, 'reload-needed'); }
    });
  }

  function acknowledgeStop(context: DocumentContext, stopId: unknown) {
    if (!(context?.stops instanceof Map) || typeof stopId !== 'string' || !settleStop(context, stopId, 'acknowledged')) return false;
    closePort(context);
    return true;
  }

  function invalidateDocument(context: DocumentContext, { disconnected = false }: { disconnected?: boolean } = {}): Promise<StopOutcome> {
    if (!(context?.stops instanceof Map)) return Promise.resolve('closed');
    if (disconnected) for (const stopId of [...context.stops.keys()]) settleStop(context, stopId, 'reload-needed');
    if (!context.live) return Promise.resolve('closed');
    context.live = false;
    contexts.delete(context);
    if (documents.get(context.tabId) === context) documents.delete(context.tabId);
    return disconnected ? Promise.resolve('closed') : startStop(context);
  }

  function stopContexts(matches: (context: DocumentContext) => boolean) {
    return Promise.all([...contexts].filter(matches).map(context => invalidateDocument(context)));
  }

  function invalidateAll() {
    counter += 1;
    return stopContexts(() => true);
  }

  async function stopOrigin(origin: string) {
    return summarizeStops(await stopContexts(context => context.origin === origin));
  }

  const closed = (reason: string): FreshSettings => ({ state: reason === 'migration-pending' ? reason : nativeReason(reason), settings: null,
    nativeRevision: null, legacyPresent: false, transient: TRANSIENT_ERRORS.includes(reason) });

  async function readNative(): Promise<FreshSettings> {
    try {
      const result = await native!.read();
      if (result.state !== 'ok') return closed(result.state);
      return { ...result, legacyPresent: false, canStageLegacy: result.canStageLegacy === true };
    } catch { return closed('native-unavailable'); }
  }

  async function readFresh(): Promise<FreshSettings> {
    if (production) return stageLegacy(await readNative());
    try { return await readSettings(browserApi?.storage?.local, profile); }
    catch { return UNREADABLE; }
  }

  /** A read that is offered the old policy only counts once that policy is staged, or there is none to stage. */
  async function stageLegacy(current: FreshSettings): Promise<FreshSettings> {
    // Beside a store that somebody has chosen, browser storage is never read.
    const beside = current.state === 'ok' && current.canStageLegacy === true;
    if (!beside && current.state !== 'native-settings-absent') return current;
    // Such a read is older than the candidate.
    if (paused && beside) return closed('migration-pending');
    if (stageAttempted) return current;
    // An absent store denies everything already. A failure to stage says nothing about the stored policy.
    const failed = (reason: string): FreshSettings => beside ? { ...closed(reason), transient: true } : current;
    try {
      const stored = await browserApi.storage.local.get(POLICY_KEY);
      if (!stored || typeof stored !== 'object' || !Object.hasOwn(stored, POLICY_KEY)) { stageAttempted = true; return current; }
      // An old policy that cannot be validated cannot be staged either, and may hold exclusions.
      const { state: outcome } = await native!.stageImport(validateSettings(stored[POLICY_KEY], profile));
      if (outcome !== 'ok' && outcome !== 'migration-pending' && outcome !== 'native-already-active') return failed(outcome);
      stageAttempted = true;
      // The store was chosen since it was read, or the old policy adds nothing to it.
      if (outcome === 'native-already-active') return beside ? await readNative() : current;
      paused ||= beside;
      return beside ? closed('migration-pending') : current;
    } catch { return failed('native-unavailable'); }
  }

  // A transient read neither becomes nor replaces the state that documents work under.
  function adopt(next: FreshSettings) {
    if (next.transient) return false;
    const changed = established && settingsSnapshot(next) !== settingsSnapshot(state);
    state = next;
    established = true;
    return changed;
  }

  async function refresh() {
    latest = await readFresh();
    if (adopt(latest)) invalidateAll();
    return latest;
  }

  async function reconcileInternal() {
    await refresh();
    cleanupComplete = await retireOldRegistrations(browserApi);
    return cleanupComplete;
  }

  const ready = enqueue(reconcileInternal);

  const senderPage = (sender: MessageSenderLike, filenames: readonly string[]) => isSenderPage(browserApi?.runtime, sender, filenames);
  const isUiSender = (sender: MessageSenderLike) => senderPage(sender, ['options.html', 'popup.html']);

  function bindDocument(port: PortLike): DocumentContext | null {
    const sender = port?.sender;
    if (port?.name !== PAGE_PORT || sender?.id !== browserApi?.runtime?.id || sender.frameId !== 0 ||
      !Number.isInteger(sender.tab?.id) || sender.tab!.id! < 0) return null;
    const tabId = sender.tab!.id!;
    let origin: string;
    let url: string;
    try {
      if (!isProfileLocation(new URL(sender.url!), profile)) return null;
      origin = originOf(sender.url);
      url = new URL(sender.url!).href;
    } catch { return null; }
    const previous = documents.get(tabId);
    if (previous) void invalidateDocument(previous);
    const context: DocumentContext = { port, tabId, origin, url, routeGeneration: 0, live: true, revoked: false, documentEpoch: crypto.randomUUID(),
      documentId: sender.documentId ?? null, stops: new Map() };
    contexts.add(context);
    documents.set(context.tabId, context);
    return context;
  }

  async function granted(pattern: string) {
    return await browserApi.permissions.contains({ origins: [pattern] }) === true;
  }

  async function authorize(context: DocumentContext, operation: unknown): Promise<AuthorizationResult> {
    const denied = (reason: string): Denied => ({ ok: false, reason });
    const revoked = (reason: string) => { context.revoked = true; return denied(reason); };
    const askedAt = context.routeGeneration;
    try {
      await ready;
      if (!contexts.has(context) || !context.live || context.revoked || !OPERATIONS.includes(operation as string)) return denied('invalid-document');
      if (!cleanupComplete) { void enqueue(reconcileInternal); return denied('not-ready'); }
      if (isClosed(context.origin) || activeMutations > 0) return denied('policy-changing');
      await queue;
      if (!contexts.has(context) || !context.live) return denied('invalid-document');
      if (isClosed(context.origin) || activeMutations > 0) return denied('policy-changing');
      const captured = revision();
      const current = () => contexts.has(context) && context.live && !context.revoked && documents.get(context.tabId) === context &&
        captured === revision() && !isClosed(context.origin);
      const stored = await readFresh();
      if (!current()) return denied('stale');
      if (stored.transient) return denied(stored.state);
      if (!established) adopt(stored);
      if (settingsSnapshot(stored) !== settingsSnapshot(state)) {
        if (activeMutations > 0) return denied('policy-changing');
        invalidateAll();
        void enqueue(reconcileInternal);
        return denied('policy-changed');
      }
      if (!usable(stored)) return denied(settingsReason(stored, production));
      const policy = resolvePolicy(stored.settings, context.origin, profile);
      if (policy.excluded) return revoked('site-excluded');
      if (!policy.enabled || policy.origin !== context.origin) return denied('site-not-allowed');
      const tab = await browserApi.tabs.get(context.tabId);
      if (!current()) return denied('stale');
      if (tab?.id !== context.tabId || !staysOn(context, tab.url)) return revoked('stale-document');
      const permitted = await granted(hostPattern(context.origin));
      if (!current()) return denied('stale');
      if (!permitted) return revoked('needs-permission');
      const { origin, documentEpoch, routeGeneration } = context;
      return { ok: true, revision: captured, origin, documentEpoch, routeGeneration, routeMoved: routeGeneration !== askedAt, policy: { ...policy } };
    } catch { return denied('authorization-unavailable'); }
  }

  async function explainMissing(tabId: number) {
    try {
      const tab = await browserApi.tabs.get(tabId);
      const stored = await readFresh();
      if (!usable(stored)) return settingsReason(stored, production);
      return resolvePolicy(stored.settings, tab.url, profile).excluded ? 'site-excluded' : 'no-live-document';
    } catch { return 'no-live-document'; }
  }

  async function targetFor(tabId: unknown, sender: MessageSenderLike): Promise<PopupTargetResponse> {
    const denied = (reason: string): Denied => ({ ok: false, reason });
    try {
      await ready;
      if (!senderPage(sender, ['popup.html'])) return denied('invalid-ui-sender');
      if (typeof tabId !== 'number' || !Number.isInteger(tabId) || tabId < 0) return denied('invalid-request');
      const context = documents.get(tabId);
      if (!context?.live) return denied(await explainMissing(tabId));
      const tab = await browserApi.tabs.get(tabId);
      if (tab?.id !== tabId || tab.active === false) return denied('stale-document');
      if (!staysOn(context, tab.url)) { context.revoked = true; return denied('stale-document'); }
      const approved = await authorize(context, 'scan');
      if (!approved.ok) return denied(approved.reason);
      return contexts.has(context) && context.live ? { ok: true, documentEpoch: context.documentEpoch } : denied('stale-document');
    } catch { return denied('authorization-unavailable'); }
  }

  async function authorizedLoad<Result>(context: DocumentContext, load: () => Result | Promise<Result>): Promise<Result> {
    const initial = await authorize(context, 'generate');
    if (!initial.ok) throw Object.assign(new Error('site-not-allowed'), { reason: initial.reason });
    const result = await load();
    const final = await authorize(context, 'generate');
    if (!final.ok || final.revision !== initial.revision || final.documentEpoch !== initial.documentEpoch) {
      throw Object.assign(new Error('stale'), { reason: final.ok ? undefined : final.reason });
    }
    return result;
  }

  const getAddress = async (context: DocumentContext) => checkAddress(await authorizedLoad(context, loadAddressCandidate));
  const getName = async (context: DocumentContext, nameStyle: NameStyle) => checkName(await authorizedLoad(context, () => loadNameCandidate({ nameStyle })));

  async function persist(next: SiteSettings) {
    expectedWrite = signature(next);
    try {
      await saveSettings(next, browserApi.storage.local, profile);
      const readback = await readFresh();
      if (readback.state !== 'ok' || signature(readback.settings) !== expectedWrite) throw new Error('persistence-failed');
      state = readback;
      counter += 1;
    } catch {
      await refresh();
      throw new Error('persistence-failed');
    } finally { expectedWrite = null; }
  }

  function prepareChange(command: Untrusted, sender: MessageSenderLike) {
    if (!isUiSender(sender)) throw new Error('invalid-ui-sender');
    const checked = checkCommand(command, profile);
    if (command!.expectedRevision !== revision()) throw new Error('stale-settings');
    return checked;
  }

  function changePolicy(command: Untrusted | SettingsCommand, sender: MessageSenderLike): Promise<SettingsChange> {
    if (production) return Promise.reject(new Error('read-only'));
    let prepared: ReturnType<typeof checkCommand>;
    try { prepared = prepareChange(command as Untrusted, sender); }
    catch (error) { return Promise.reject(error); }
    const { type, origin } = prepared;
    const accepted = command as SettingsCommand;
    const scope = type === 'reset' ? ALL_ORIGINS : CLOSING_TYPES.includes(type) ? origin : null;
    const release = scope === null ? () => {} : closeScope(scope);
    const stops = scope === null ? Promise.resolve([]) : stopContexts(context => scope === ALL_ORIGINS || context.origin === scope);
    const saved = enqueue(async () => {
      activeMutations += 1;
      try {
        const stored = await refresh();
        if (accepted.expectedRevision !== revision()) throw new Error('stale-settings');
        await persist(nextSettings(type, accepted, origin, stored, profile));
        return revision();
      } finally {
        activeMutations -= 1;
        release();
      }
    });
    return saved.then(async committed => ({ ok: true, revision: committed, saved: true, stop: summarizeStops(await stops) }));
  }

  async function getState(): Promise<SettingsState> {
    await enqueue(reconcileInternal);
    // The latest read is reported, also when it was transient and left the state as it is.
    const read = latest;
    const reported = !production || read.state === 'ok' ? read.state : read.state === 'native-settings-absent' ? 'absent' : 'unreadable';
    return { revision: revision(), state: reported as SettingsState['state'], readOnly: production, source: production ? 'native' : 'local',
      ...(production && read.state !== 'ok' ? { nativeError: read.state } : {}),
      settings: read.settings ? validateSettings(read.settings, profile) : null,
      legacyPresent: read.legacyPresent === true, stops: { ...stopTotals } };
  }

  function storageChanged(changes: StorageChangesLike, area?: string) {
    if (production) return;
    if (area !== undefined && area !== 'local') return;
    if (changes && typeof changes === 'object' && !Object.hasOwn(changes, POLICY_KEY)) return;
    const incoming = signature(changes?.[POLICY_KEY]?.newValue);
    if (changes?.[POLICY_KEY] && (incoming === expectedWrite || (state.state === 'ok' && incoming === signature(state.settings)))) return;
    invalidateAll();
    void enqueue(reconcileInternal);
  }

  function permissionsChanged() {
    invalidateAll();
    void enqueue(reconcileInternal);
  }

  function tabChanged(tabId: number, changeInfo: TabChangeLike) {
    const context = documents.get(tabId);
    if (!context || typeof changeInfo?.url !== 'string') return;
    if (!staysOn(context, changeInfo.url)) { void invalidateDocument(context); return; }
    const { href } = new URL(changeInfo.url);
    if (href === context.url) return;
    context.url = href;
    context.routeGeneration += 1;
  }

  function tabRemoved(tabId: number) {
    const context = documents.get(tabId);
    if (context) void invalidateDocument(context, { disconnected: true });
  }

  return { getState, changePolicy, bindDocument, authorize, getAddress, getName, targetFor, stopOrigin, invalidateDocument,
    invalidateAll, acknowledgeStop, reconcile: () => enqueue(reconcileInternal), isUiSender, storageChanged,
    permissionsChanged, tabChanged, tabRemoved };
}
