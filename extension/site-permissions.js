import { PROFILE, isProfileLocation } from './location-profile.js';
import { normalizeOrigin, readSettings, resolvePolicy, saveSettings, validateSettings } from './site-settings.js';
import { createNativeSettings } from './native-settings.js';
import { COMMAND_KEYS, nextSettings } from './site-permission-changes.js';

const POLICY_KEY = 'ifakerxSitePolicyV3';
const OLD_SCRIPT_PREFIX = 'ifakerx-v2-';
const PAGE_PORT = 'ifakerx-page-v4';
const PROTOCOL = 4;
const PRODUCTION = 'permission-scoped-https';
const NATIVE_REASONS = ['native-timeout', 'native-unavailable', 'native-invalid-settings', 'native-settings-absent'];
const OPERATIONS = ['scan', 'generate', 'fill'];
const ALL_ORIGINS = '*';
const CLOSING_TYPES = ['exclude-add', 'override-set', 'override-remove'];
const UNREADABLE = Object.freeze({ state: 'unreadable', settings: null, legacyPresent: false });

export function createSiteAuthority({ browserApi, profile = PROFILE, loadAddressCandidate, loadNameCandidate,
  crypto = globalThis.crypto, stopTimeoutMs = 2000, nativeTimeoutMs }) {
  const production = profile?.kind === PRODUCTION;
  const native = production ? createNativeSettings({ browserApi, profile, ...(nativeTimeoutMs === undefined ? {} : { timeoutMs: nativeTimeoutMs }) }) : null;
  let stageAttempted = false;
  const epoch = crypto.randomUUID();
  let counter = 0;
  let stopCounter = 0;
  let queue = Promise.resolve();
  let initialized = false;
  let cleanupComplete = false;
  let activeMutations = 0;
  let state = UNREADABLE;
  let expectedWrite = null;
  const stopTotals = { acknowledged: 0, reloadNeeded: 0 };
  const contexts = new Set();
  const documents = new Map();
  const closing = new Map();
  const revision = () => `${epoch}:${counter}`;
  const signature = (value) => JSON.stringify(value ?? null);
  const snapshot = (value) => signature({ state: value.state, settings: value.settings, nativeRevision: value.nativeRevision ?? null });
  const originOf = (url) => normalizeOrigin(url, profile);
  const hostPattern = (origin) => { const location = new URL(origin); return `${location.protocol}//${location.hostname}/*`; };
  const documentUrl = (url) => { const location = new URL(url); location.hash = ''; return location.href; };
  const isClosed = (origin) => closing.has(ALL_ORIGINS) || closing.has(origin);
  const summarize = (outcomes) => ({ acknowledged: outcomes.filter(outcome => outcome === 'acknowledged').length,
    reloadNeeded: outcomes.filter(outcome => outcome === 'reload-needed').length });
  const settingsReason = (stored) => {
    if (production && stored.state !== 'ok') return NATIVE_REASONS.includes(stored.state) ? stored.state : 'native-unavailable';
    return 'settings-unavailable';
  };

  const usable = (stored) => stored.state === 'ok' || (!production && stored.state === 'absent');

  function enqueue(action) {
    const pending = queue.then(action);
    queue = pending.catch(() => {});
    return pending;
  }

  function closeScope(scope) {
    closing.set(scope, (closing.get(scope) ?? 0) + 1);
    return () => {
      const remaining = closing.get(scope) - 1;
      if (remaining > 0) closing.set(scope, remaining); else closing.delete(scope);
    };
  }

  function closePort(context) {
    try { context.port.disconnect(); } catch {}
  }

  function settleStop(context, stopId, outcome) {
    const record = context.stops.get(stopId);
    if (!record) return false;
    clearTimeout(record.timer);
    context.stops.delete(stopId);
    stopTotals[outcome === 'acknowledged' ? 'acknowledged' : 'reloadNeeded'] += 1;
    record.resolve(outcome);
    return true;
  }

  function startStop(context) {
    return new Promise(resolve => {
      stopCounter += 1;
      const stopId = `${epoch}:stop:${stopCounter}`;
      const timer = setTimeout(() => { if (settleStop(context, stopId, 'reload-needed')) closePort(context); }, stopTimeoutMs);
      timer?.unref?.();
      context.stops.set(stopId, { resolve, timer });
      try { context.port.postMessage({ protocol: PROTOCOL, type: 'stop', stopId }); }
      catch { settleStop(context, stopId, 'reload-needed'); }
    });
  }

  function acknowledgeStop(context, stopId) {
    if (!(context?.stops instanceof Map) || typeof stopId !== 'string' || !settleStop(context, stopId, 'acknowledged')) return false;
    closePort(context);
    return true;
  }

  function invalidateDocument(context, { disconnected = false } = {}) {
    if (!(context?.stops instanceof Map)) return Promise.resolve('closed');
    if (disconnected) for (const stopId of [...context.stops.keys()]) settleStop(context, stopId, 'reload-needed');
    if (!context.live) return Promise.resolve('closed');
    context.live = false;
    contexts.delete(context);
    if (documents.get(context.tabId) === context) documents.delete(context.tabId);
    return disconnected ? Promise.resolve('closed') : startStop(context);
  }

  function stopContexts(matches) {
    return Promise.all([...contexts].filter(matches).map(context => invalidateDocument(context)));
  }

  function invalidateAll() {
    counter += 1;
    return stopContexts(() => true);
  }

  async function stopOrigin(origin) {
    return summarize(await stopContexts(context => context.origin === origin));
  }

  async function readNative() {
    const closed = (reason) => ({ state: reason, settings: null, nativeRevision: null, legacyPresent: false });
    try {
      const result = await native.read();
      if (result.state === 'ok') return { state: 'ok', settings: result.settings, nativeRevision: result.nativeRevision, legacyPresent: false };
      return closed(NATIVE_REASONS.includes(result.state) ? result.state : 'native-unavailable');
    } catch { return closed('native-unavailable'); }
  }

  async function readFresh() {
    if (production) return readNative();
    try { return await readSettings(browserApi?.storage?.local, profile); }
    catch { return UNREADABLE; }
  }

  async function stageLegacy(current) {
    if (!production || stageAttempted || current.state !== 'native-settings-absent') return;
    stageAttempted = true;
    try {
      const stored = await browserApi.storage.local.get(POLICY_KEY);
      if (!stored || typeof stored !== 'object' || !Object.hasOwn(stored, POLICY_KEY)) return;
      await native.stageImport(validateSettings(stored[POLICY_KEY], profile));
    } catch {}
  }

  async function refresh() {
    const next = await readFresh();
    const changed = initialized && snapshot(next) !== snapshot(state);
    state = next;
    if (changed) invalidateAll();
    return next;
  }

  async function retireOldRegistrations() {
    try {
      const scripting = browserApi?.scripting;
      if (!scripting?.getRegisteredContentScripts || !scripting?.unregisterContentScripts) return false;
      const owned = (script) => typeof script?.id === 'string' && script.id.startsWith(OLD_SCRIPT_PREFIX);
      const stale = (await scripting.getRegisteredContentScripts()).filter(owned).map(script => script.id);
      if (!stale.length) return true;
      await scripting.unregisterContentScripts({ ids: stale });
      return !(await scripting.getRegisteredContentScripts()).some(owned);
    } catch { return false; }
  }

  async function reconcileInternal() {
    await refresh();
    cleanupComplete = await retireOldRegistrations();
    initialized = true;
    await stageLegacy(state);
    return cleanupComplete;
  }

  const ready = enqueue(reconcileInternal);

  function senderPage(sender, filenames) {
    if (!sender || sender.id !== browserApi?.runtime?.id || typeof sender.url !== 'string') return false;
    try {
      const actual = new URL(sender.url);
      return filenames.some(filename => {
        const expected = new URL(browserApi.runtime.getURL(filename));
        return actual.protocol === expected.protocol && actual.host === expected.host && actual.pathname === expected.pathname &&
          !actual.username && !actual.password;
      });
    } catch { return false; }
  }

  const isUiSender = (sender) => senderPage(sender, ['options.html', 'popup.html']);

  function bindDocument(port) {
    const sender = port?.sender;
    if (port?.name !== PAGE_PORT || sender?.id !== browserApi?.runtime?.id || sender.frameId !== 0 ||
      !Number.isInteger(sender.tab?.id) || sender.tab.id < 0) return null;
    let origin;
    let url;
    try {
      if (!isProfileLocation(new URL(sender.url), profile)) return null;
      origin = originOf(sender.url);
      url = documentUrl(sender.url);
    } catch { return null; }
    const previous = documents.get(sender.tab.id);
    if (previous) void invalidateDocument(previous);
    const context = { port, tabId: sender.tab.id, origin, url, live: true, revoked: false, documentEpoch: crypto.randomUUID(),
      documentId: sender.documentId ?? null, stops: new Map() };
    contexts.add(context);
    documents.set(context.tabId, context);
    return context;
  }

  async function granted(pattern) {
    return await browserApi.permissions.contains({ origins: [pattern] }) === true;
  }

  async function authorize(context, operation) {
    const denied = (reason) => ({ ok: false, reason });
    const revoked = (reason) => { context.revoked = true; return denied(reason); };
    try {
      await ready;
      if (!contexts.has(context) || !context.live || context.revoked || !OPERATIONS.includes(operation)) return denied('invalid-document');
      if (!cleanupComplete) { void enqueue(reconcileInternal); return denied('not-ready'); }
      if (isClosed(context.origin) || activeMutations > 0) return denied('policy-changing');
      await queue;
      if (!contexts.has(context) || !context.live) return denied('invalid-document');
      if (isClosed(context.origin) || activeMutations > 0) return denied('policy-changing');
      const captured = revision();
      const current = () => contexts.has(context) && context.live && documents.get(context.tabId) === context &&
        captured === revision() && !isClosed(context.origin);
      const stored = await readFresh();
      if (!current()) return denied('stale');
      if (snapshot(stored) !== snapshot(state)) {
        if (activeMutations > 0) return denied('policy-changing');
        invalidateAll();
        void enqueue(reconcileInternal);
        return denied('policy-changed');
      }
      if (!usable(stored)) return denied(settingsReason(stored));
      const policy = resolvePolicy(stored.settings, context.origin, profile);
      if (policy.excluded) return revoked('site-excluded');
      if (!policy.enabled || policy.origin !== context.origin) return denied('site-not-allowed');
      const tab = await browserApi.tabs.get(context.tabId);
      if (!current()) return denied('stale');
      if (tab?.id !== context.tabId || documentUrl(tab.url) !== context.url) return revoked('stale-document');
      const permitted = await granted(hostPattern(context.origin));
      if (!current()) return denied('stale');
      if (!permitted) return revoked('needs-permission');
      return { ok: true, revision: captured, origin: context.origin, documentEpoch: context.documentEpoch, policy: { ...policy } };
    } catch { return denied('authorization-unavailable'); }
  }

  async function explainMissing(tabId) {
    try {
      const tab = await browserApi.tabs.get(tabId);
      const stored = await readFresh();
      if (!usable(stored)) return settingsReason(stored);
      return resolvePolicy(stored.settings, tab.url, profile).excluded ? 'site-excluded' : 'no-live-document';
    } catch { return 'no-live-document'; }
  }

  async function targetFor(tabId, sender) {
    const denied = (reason) => ({ ok: false, reason });
    try {
      await ready;
      if (!senderPage(sender, ['popup.html'])) return denied('invalid-ui-sender');
      if (!Number.isInteger(tabId) || tabId < 0) return denied('invalid-request');
      const context = documents.get(tabId);
      if (!context?.live) return denied(await explainMissing(tabId));
      const tab = await browserApi.tabs.get(tabId);
      if (tab?.id !== tabId || tab.active === false || documentUrl(tab.url) !== context.url) return denied('stale-document');
      const approved = await authorize(context, 'scan');
      if (!approved.ok) return denied(approved.reason);
      return contexts.has(context) && context.live ? { ok: true, documentEpoch: context.documentEpoch } : denied('stale-document');
    } catch { return denied('authorization-unavailable'); }
  }

  async function authorizedLoad(context, load) {
    const initial = await authorize(context, 'generate');
    if (!initial.ok) throw Object.assign(new Error('site-not-allowed'), { reason: initial.reason });
    const result = await load();
    const final = await authorize(context, 'generate');
    if (!final.ok || final.revision !== initial.revision || final.documentEpoch !== initial.documentEpoch) {
      throw Object.assign(new Error('stale'), { reason: final.reason });
    }
    return result;
  }

  async function getAddress(context) {
    const result = await authorizedLoad(context, loadAddressCandidate);
    if (!/^[0-9]{7}$/.test(result?.postalCode) || ['prefecture', 'city', 'town'].some(key => typeof result[key] !== 'string' || !result[key] || result[key].length > 150)) throw new Error('invalid-address');
    return { postalCode: result.postalCode, prefecture: result.prefecture, city: result.city, town: result.town };
  }

  async function getName(context, nameStyle) {
    const result = await authorizedLoad(context, () => loadNameCandidate({ nameStyle }));
    const { family, given, familyKana, givenKana, romaji } = result ?? {};
    if ([family, given, familyKana, givenKana].some(value => typeof value !== 'string' || !value || value.length > 50) ||
      typeof romaji !== 'string' || !/^[a-z]{1,24}$/.test(romaji)) throw new Error('invalid-name');
    return { family, given, familyKana, givenKana, romaji };
  }

  async function persist(next) {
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


  function prepareChange(command, sender) {
    if (!isUiSender(sender)) throw new Error('invalid-ui-sender');
    const type = command?.type;
    if (!command || typeof command !== 'object' || Array.isArray(command) || typeof type !== 'string' ||
      !Object.hasOwn(COMMAND_KEYS, type) ||
      Object.keys(command).sort().join() !== ['expectedRevision', 'type', ...COMMAND_KEYS[type]].sort().join()) throw new Error('invalid-change');
    let origin = null;
    try {
      if (COMMAND_KEYS[type].includes('origin')) origin = originOf(command.origin);
      if (type === 'override-set') origin = originOf(command.record?.origin);
    } catch { throw new Error('invalid-change'); }
    if (command.expectedRevision !== revision()) throw new Error('stale-settings');
    return { type, origin };
  }

  function changePolicy(command, sender) {
    if (production) return Promise.reject(new Error('read-only'));
    let prepared;
    try { prepared = prepareChange(command, sender); }
    catch (error) { return Promise.reject(error); }
    const { type, origin } = prepared;
    const scope = type === 'reset' ? ALL_ORIGINS : CLOSING_TYPES.includes(type) ? origin : null;
    const release = scope === null ? () => {} : closeScope(scope);
    const stops = scope === null ? Promise.resolve([]) : stopContexts(context => scope === ALL_ORIGINS || context.origin === scope);
    const saved = enqueue(async () => {
      activeMutations += 1;
      try {
        const stored = await refresh();
        if (command.expectedRevision !== revision()) throw new Error('stale-settings');
        await persist(nextSettings(type, command, origin, stored, profile));
        return revision();
      } finally {
        activeMutations -= 1;
        release();
      }
    });
    return saved.then(async committed => ({ ok: true, revision: committed, saved: true, stop: summarize(await stops) }));
  }

  async function getState() {
    await enqueue(reconcileInternal);
    const reported = !production || state.state === 'ok' ? state.state : state.state === 'native-settings-absent' ? 'absent' : 'unreadable';
    return { revision: revision(), state: reported, readOnly: production, source: production ? 'native' : 'local',
      ...(production && state.state !== 'ok' ? { nativeError: state.state } : {}),
      settings: state.settings ? validateSettings(state.settings, profile) : null,
      legacyPresent: state.legacyPresent === true, stops: { ...stopTotals } };
  }

  function storageChanged(changes, area) {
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

  function tabChanged(tabId, changeInfo) {
    const context = documents.get(tabId);
    if (!context || typeof changeInfo?.url !== 'string') return;
    let same = false;
    try { same = documentUrl(changeInfo.url) === context.url; } catch {}
    if (!same) void invalidateDocument(context);
  }

  function tabRemoved(tabId) {
    const context = documents.get(tabId);
    if (context) void invalidateDocument(context, { disconnected: true });
  }

  return { getState, changePolicy, bindDocument, authorize, getAddress, getName, targetFor, stopOrigin, invalidateDocument,
    invalidateAll, acknowledgeStop, reconcile: () => enqueue(reconcileInternal), isUiSender, storageChanged,
    permissionsChanged, tabChanged, tabRemoved };
}
