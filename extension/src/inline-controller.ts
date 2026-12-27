import { describe } from './analyzer-roles.ts';
import { createGestureIntentRecorder } from './gesture-intent.ts';
import { generatePhoneCandidate } from './phone.ts';
import { INLINE_ADDRESS_ROLES, INLINE_NAME_ROLES, INLINE_VALUE_KEYS, INLINE_CANDIDATE_KEYS, changesPageState, confirmMessageFor, inlinePolicyKey,
  mayRevealForm, nextFocusable, noticeForFill, noticeMessageFor, validInlinePolicy, visibleControl, type FillNotice } from './inline-support.ts';
import { showNotice } from './page-notice.ts';
import type { AnalyzedField, FillValues, FormAnalysis } from './analyzer-types.ts';
import type { ExtraFill, InlineController, InlineControllerOptions, InlinePhase, InlinePolicy, InlineSnapshot, LoadWait, RequestOptions } from './page-types.ts';
import type { AddressRecord, Candidate } from './types.ts';

export { confirmMessageFor };

const LOAD_WAIT_MS = 5000;
const LOAD_RETRY_MS = 500;
const LOAD_MAX_RETRIES = 10;

type InlineCandidate = { -readonly [Key in keyof FillValues]: FillValues[Key] };

export function createInlineController({ document, analyzer, generateCandidate, loadAddressCandidate, loadNameCandidate,
  readPolicy, subscribeSettings, language, gestureRecorder, resolveConfirmMessage, prepareExtraFill, confirmFill = message => document.defaultView!.confirm(message),
  isTrusted = (event) => event?.isTrusted === true }: InlineControllerOptions): InlineController {
  const window = document.defaultView!;
  const listeners: (() => void)[] = [];
  let started = false;
  let stopped = false;
  let consumed = false;
  let confirmationShown = false, refused = false;
  let revision = 0;
  let phase: InlinePhase = 'idle', filling = false;
  let candidate: InlineCandidate | null = null, snapshot: InlineSnapshot | null = null;
  let startingPolicy: InlinePolicy | null = null, startingPolicyKey: string | null = null;
  let currentOrigin: string | null = null, currentHref: string | null = null;
  const recorder = gestureRecorder || createGestureIntentRecorder({ document, isTrusted });
  let unsubscribe: (() => void) | null = null;
  let hiddenInterval = false, formListenersAttached = false;
  const requests = new Set<AbortController>();
  let loadWait: LoadWait | null = null, loadWaitStarted = false;

  function stopLoadWait() {
    if (!loadWait) return;
    const waiting = loadWait;
    loadWait = null;
    waiting.observer.disconnect();
    window.clearTimeout(waiting.timer);
    if (waiting.retryTimer !== null) window.clearTimeout(waiting.retryTimer);
  }

  async function retryLoad(waiting: LoadWait) {
    waiting.retryTimer = null;
    if (stopped || loadWait !== waiting) return;
    if (window.performance.now() >= waiting.deadline || waiting.retries >= LOAD_MAX_RETRIES) { stop(); return; }
    waiting.dirty = false;
    waiting.retries++;
    try { await begin(); } catch { stop(); return; }
    if (loadWait !== waiting) return;
    if (waiting.retries >= LOAD_MAX_RETRIES) { stop(); return; }
    if (waiting.dirty) queueLoadRetry();
  }

  function queueLoadRetry() {
    const waiting = loadWait;
    if (!waiting || stopped) return;
    waiting.dirty = true;
    if (waiting.retryTimer !== null || phase !== 'idle') return;
    waiting.retryTimer = window.setTimeout(() => { void retryLoad(waiting); }, LOAD_RETRY_MS);
  }

  // Every retry costs a native policy read, so unrelated page activity must not cause one.
  function onLoadMutations(records: MutationRecord[]) {
    if (!loadWait || loadWait.dirty) return;
    const pageState = !loadWait.pageStateSeen && records.some(record => changesPageState(document, record));
    if (pageState) loadWait.pageStateSeen = true;
    if (pageState || records.some(record => mayRevealForm(document, record))) queueLoadRetry();
  }

  function waitForLoadForm() {
    if (stopped || loadWaitStarted || startingPolicy?.trigger !== 'load') return;
    loadWaitStarted = true;
    const observer = new window.MutationObserver(onLoadMutations);
    loadWait = { observer, deadline: window.performance.now() + LOAD_WAIT_MS, retries: 0, dirty: false, pageStateSeen: false,
      retryTimer: null, timer: window.setTimeout(stop, LOAD_WAIT_MS) };
    observer.observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
  }

  async function cancellableRead<Result>(reader: (options: RequestOptions) => Result | Promise<Result>): Promise<Result> {
    const cancellation = new window.AbortController();
    requests.add(cancellation);
    try { return await reader({ signal: cancellation.signal }); }
    finally { requests.delete(cancellation); }
  }

  function cancelRequests() {
    for (const cancellation of requests) cancellation.abort();
    requests.clear();
  }

  function locationAllowed() {
    try { return !!window && window.top === window && analyzer.isAllowedLocation(new URL(document.location.href)); }
    catch { return false; }
  }

  function documentAllowed() {
    return locationAllowed() && document.visibilityState === 'visible' &&
      document.location.origin === currentOrigin && document.location.href === currentHref && !document.querySelector('dialog[open]');
  }

  function listen(target: EventTarget, type: string, listener: (event: Event) => void, capture = false) {
    target.addEventListener(type, listener, capture);
    listeners.push(() => target.removeEventListener(type, listener, capture));
  }

  function attachFormListeners() {
    if (formListenersAttached || stopped) return;
    formListenersAttached = true;
    listen(document, 'input', onInput, true);
    listen(document, 'change', onInput, true);
  }

  function detach() {
    recorder.destroy();
    for (const remove of listeners.splice(0)) remove();
    if (unsubscribe) { unsubscribe(); unsubscribe = null; }
  }

  function clearWork(nextPhase: InlinePhase) {
    revision++;
    cancelRequests();
    stopLoadWait();
    phase = nextPhase;
    candidate = null;
    snapshot = null;
    recorder.clear();
    startingPolicy = null;
    startingPolicyKey = null;
  }

  function stop() {
    stopped = true;
    consumed = true;
    clearWork('done');
    detach();
  }

  function suspend() {
    if (stopped) return;
    hiddenInterval = true;
    if (consumed || confirmationShown || startingPolicy?.trigger === 'load') { stop(); return; }
    clearWork('suspended');
  }

  function operationCurrent(capturedRevision: number) {
    if (stopped || capturedRevision !== revision) return false;
    if (document.visibilityState !== 'visible') { suspend(); return false; }
    if (!documentAllowed() || (snapshot && (!snapshot.form.isConnected || snapshot.form.ownerDocument !== document))) { stop(); return false; }
    return true;
  }

  function sameSnapshot() {
    if (!snapshot) return false;
    if (snapshot.extra) return snapshot.extra.isCurrent();
    const { entries, fields } = snapshot;
    const inspected = analyzer.inspectDocument(document);
    return inspected.ok && inspected.form === snapshot.form && inspected.formEvidenceKey === snapshot.formEvidenceKey &&
      inspected.entries.length === entries.length &&
      inspected.entries.every((entry, index) => {
        const previous = entries[index];
        const description = describe(entry.el);
        return previous.el === entry.el && previous.role === entry.role &&
          description.target === fields![index].target && description.label === fields![index].label;
      }) && JSON.stringify(inspected.skipped || []) === JSON.stringify(snapshot.skipped);
  }

  function notify(notice: FillNotice) {
    showNotice(document, noticeMessageFor(notice, language), language);
  }

  // Unlike a page that went away or a user who typed, this leaves an approved fill unanswered.
  function refuse() {
    refused = true;
    stop();
    return false;
  }

  async function authorizeAction(capturedRevision: number) {
    if (!operationCurrent(capturedRevision)) return false;
    let approved: InlinePolicy | null;
    try { approved = await cancellableRead(readPolicy); }
    catch { return !stopped && capturedRevision === revision && refuse(); }
    if (stopped || consumed || capturedRevision !== revision) return false;
    if (!validInlinePolicy(approved, currentOrigin) || inlinePolicyKey(approved) !== startingPolicyKey) return refuse();
    if (!operationCurrent(capturedRevision)) return false;
    return sameSnapshot() || refuse();
  }

  // An add-on may fill controls the analyzer leaves alone: { form, controls, isCurrent(), fill() }, or null when it has none.
  async function readExtra(): Promise<ExtraFill | null> {
    try { return prepareExtraFill ? await cancellableRead(prepareExtraFill) : null; } catch { return null; }
  }

  function captureSnapshot(expectedForm: HTMLFormElement | undefined, extra: ExtraFill | null) {
    if (extra) { snapshot = { form: extra.form, extra, entries: [] }; return true; }
    const inspected = analyzer.inspectDocument(document);
    if (!inspected.ok || inspected.form !== expectedForm || !inspected.form.isConnected) return false;
    const scanned = analyzer.scanDocument(document);
    if (!scanned.ok || scanned.fields.length !== inspected.entries.length) return false;
    snapshot = { form: inspected.form, entries: inspected.entries.slice(), fields: scanned.fields,
      skipped: scanned.skipped || [], formEvidenceKey: inspected.formEvidenceKey,
      generationOptions: Object.freeze({ ...inspected.generationOptions }) };
    return true;
  }

  async function perform(capturedRevision: number) {
    // Neither changes without a new revision, after which nothing below reads them again.
    const policy = startingPolicy!;
    const needsName = snapshot!.entries.some(entry => INLINE_NAME_ROLES.includes(entry.role));
    let generated: Candidate;
    try { generated = await cancellableRead(options => generateCandidate({ nameStyle: policy.nameStyle ?? 'any', ...snapshot!.generationOptions,
      ...(policy.passwordPolicy ? { passwordPolicy: { ...policy.passwordPolicy } } : {}) },
    needsName ? { loadName: nameStyle => loadNameCandidate(nameStyle, options) } : {})); }
    catch { if (!stopped && capturedRevision === revision) stop(); return; }
    if (!operationCurrent(capturedRevision)) return;
    candidate = {};
    for (const key of INLINE_CANDIDATE_KEYS) if (typeof generated?.[key] === 'string') candidate[key] = generated[key];
    if (snapshot!.entries.some(entry => INLINE_ADDRESS_ROLES.includes(entry.role))) {
      let address: AddressRecord | undefined;
      try { address = await cancellableRead(loadAddressCandidate); } catch {}
      if (!operationCurrent(capturedRevision)) return;
      if (address) for (const key of Object.values(INLINE_VALUE_KEYS)) {
        if (typeof address[key] === 'string') candidate[key] = address[key];
      }
    }
    // Before the question: without a usable number a telephone field alone is nothing to ask about.
    if (policy.fillTel && snapshot!.entries.some(entry => entry.role === 'tel')) {
      try { candidate.tel = await cancellableRead(() => generatePhoneCandidate()) ?? undefined; } catch {}
      if (!operationCurrent(capturedRevision)) return;
    }
    if (!await authorizeAction(capturedRevision)) return;
    const options = { fillPassword: policy.fillPassword, fillTel: policy.fillTel };
    if (!snapshot!.extra && (prepareExtraFill || policy.mode === 'confirm') && analyzer.countFillable(snapshot!.entries, candidate, options) === 0) {
      const extra = await readExtra();
      if (!operationCurrent(capturedRevision)) return;
      if (extra?.form !== snapshot!.form) { stop(); return; }
      captureSnapshot(extra.form, extra);
      if (!await authorizeAction(capturedRevision)) return;
    }
    if (policy.mode === 'confirm') {
      const defaultMessage = confirmMessageFor(language);
      let message = defaultMessage;
      if (resolveConfirmMessage) {
        try {
          const resolved = await cancellableRead(async options => resolveConfirmMessage({ language, defaultMessage, ...options }));
          if (typeof resolved === 'string' && resolved) message = resolved;
        } catch {}
        if (!await authorizeAction(capturedRevision)) return;
      }
      // The ordinary question does not cover an add-on that is the only thing left to fill.
      if (snapshot!.extra && message === defaultMessage) { stop(); return; }
      let approved = false;
      confirmationShown = true;
      try { approved = confirmFill(message) === true; } catch {}
      if (!approved) { stop(); return; }
      if (!await authorizeAction(capturedRevision)) { if (refused) notify('unfilled'); return; }
    }
    if (!operationCurrent(capturedRevision)) return;
    consumed = true;
    filling = true;
    let notice: FillNotice | null = null;
    try { if (snapshot!.extra) snapshot!.extra.fill(); else notice = noticeForFill(analyzer.fillScanned(document, { ...candidate }, options)); }
    catch { notice = 'partial'; }
    filling = false;
    stop();
    if (notice) notify(notice);
  }

  function focusedIntent() {
    const intent = recorder.peek();
    if (!intent) return null;
    const target = intent.kind === 'tab' ? nextFocusable(document, intent.target, intent.shiftKey) :
      (intent.target as Element | null)?.closest?.('label')?.control || intent.target;
    if (!target || document.activeElement !== target || (intent.focusTarget && intent.focusTarget !== target) ||
      (intent.kind === 'tab' && intent.focusTarget !== target)) return null;
    return target;
  }

  function optedIn(entry: AnalyzedField) {
    if (entry.role === 'tel') return startingPolicy!.fillTel;
    return !['newPassword', 'confirmPassword'].includes(entry.role) || startingPolicy!.fillPassword;
  }

  async function begin(focus = false) {
    if (stopped || consumed || phase !== 'idle' || !startingPolicy) return;
    if (focus && !focusedIntent()) return;
    phase = 'authorizing';
    const requestedRevision = revision;
    let approved: InlinePolicy | null;
    try { approved = await cancellableRead(readPolicy); }
    catch { if (!stopped && requestedRevision === revision) stop(); return; }
    if (stopped || consumed || requestedRevision !== revision) return;
    if (!validInlinePolicy(approved, currentOrigin) || inlinePolicyKey(approved) !== startingPolicyKey) { stop(); return; }
    const hasOptedIn = (inspected: FormAnalysis) => inspected.ok && inspected.entries.some(optedIn);
    const activates = (inspected: FormAnalysis, target: EventTarget | null | false, extras: Element[] = []) => [...(inspected.ok ? inspected.entries.filter(optedIn).map(entry => entry.el) : []), ...extras]
      .some(control => (!target || control === target) && visibleControl(document, control, true));
    // An add-on may answer slowly, so it is only asked when no ordinary field starts the fill by itself.
    const startsAlone = (inspected: FormAnalysis) => hasOptedIn(inspected) && activates(inspected, focus && focusedIntent());
    let extra: ExtraFill | null = null;
    if (prepareExtraFill && !startsAlone(analyzer.inspectDocument(document))) {
      extra = await readExtra();
      if (stopped || consumed || requestedRevision !== revision) return;
    }
    phase = 'idle';
    const target = focus ? focusedIntent() : null;
    if (!documentAllowed() || (focus && !target)) return;
    const inspected = analyzer.inspectDocument(document);
    const ordinary = hasOptedIn(inspected), form = inspected.ok ? inspected.form : undefined;
    if (!extra?.isCurrent() || (ordinary && extra.form !== form)) extra = null;
    if ((!ordinary && !extra) || !activates(inspected, target, extra?.controls)) { waitForLoadForm(); return; }
    if (ordinary) extra = null;
    stopLoadWait();
    recorder.clear();
    phase = 'pending';
    const capturedRevision = ++revision;
    if (!captureSnapshot(form, extra)) { stop(); return; }
    await perform(capturedRevision);
  }

  function onInput(event: Event) {
    if (!stopped && !consumed && !filling && (startingPolicy?.trigger === 'load' ||
      (snapshot && (event.target as HTMLInputElement | null)?.form === snapshot.form))) stop();
  }

  async function initializePolicy() {
    if (stopped || consumed || document.visibilityState !== 'visible') return;
    phase = 'policy';
    const capturedRevision = revision;
    let resolved: InlinePolicy | null;
    try { resolved = await cancellableRead(readPolicy); }
    catch { if (operationCurrent(capturedRevision)) stop(); return; }
    if (!operationCurrent(capturedRevision)) return;
    if (!validInlinePolicy(resolved, currentOrigin)) { stop(); return; }
    if (resolved.trigger === 'load' && hiddenInterval) { stop(); return; }
    startingPolicy = { ...resolved };
    startingPolicyKey = inlinePolicyKey(resolved);
    phase = 'idle';
    attachFormListeners();
    if (startingPolicy.trigger === 'manual') { recorder.clear(); return; }
    if (startingPolicy.trigger === 'focus') { void begin(true); return; }
    if (document.readyState !== 'loading') { await begin(); return; }
    const ready = () => {
      if (document.readyState === 'loading') return;
      document.removeEventListener('DOMContentLoaded', ready);
      void begin();
    };
    listen(document, 'DOMContentLoaded', ready);
  }

  async function start() {
    if (started || stopped) return;
    started = true;
    if (!locationAllowed()) { stop(); return; }
    currentOrigin = document.location.origin;
    currentHref = document.location.href;
    listen(window, 'pagehide', stop, true);
    listen(document, 'visibilitychange', () => {
      if (document.visibilityState !== 'visible') suspend();
      else if (phase === 'suspended') void initializePolicy();
    });
    if (subscribeSettings) unsubscribe = subscribeSettings(stop);
    if (document.visibilityState !== 'visible') { suspend(); return; }
    await initializePolicy();
  }

  recorder.setHandlers({ acceptsIntent: () => !stopped && !consumed && !confirmationShown &&
    (!startingPolicy || startingPolicy.trigger === 'focus') &&
    ['idle', 'policy', 'authorizing', 'suspended'].includes(phase),
  onIntent: () => { if (startingPolicy?.trigger === 'focus' && phase === 'idle') void begin(true); },
  onCancel: reason => {
    if (stopped || confirmationShown || ['visibility', 'pagehide'].includes(reason)) return;
    if (['key', 'focusout'].includes(reason) && startingPolicy?.trigger !== 'focus') return;
    if (startingPolicy?.trigger === 'load' && (loadWait || ['authorizing', 'pending'].includes(phase))) { stop(); return; }
    if (phase === 'pending') { stop(); return; }
    if (phase === 'authorizing') { revision++; cancelRequests(); phase = 'idle'; }
  } });

  return { start, destroy: stop };
}