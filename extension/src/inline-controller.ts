import { describe } from './analyzer-roles.ts';
import { createGestureIntentRecorder } from './gesture-intent.ts';
import { generatePhoneCandidate } from './phone.ts';
import { INLINE_ADDRESS_ROLES, INLINE_NAME_ROLES, INLINE_VALUE_KEYS, INLINE_CANDIDATE_KEYS, confirmMessageFor, createLoadWait, inlinePolicyKey,
  intendedTarget, noticeForFill, noticeMessageFor, validInlinePolicy, visibleControl, type FillNotice } from './inline-support.ts';
import { showNotice } from './page-notice.ts';
import { watchRoute } from './page-route.ts';
import type { AnalyzedField, FillValues, FormAnalysis } from './analyzer-types.ts';
import type { ExtraFill, GestureHandlers, InlineController, InlineControllerOptions, InlinePhase, InlinePolicy, InlineSnapshot, RequestOptions } from './page-types.ts';
import type { AddressRecord, Candidate } from './types.ts';

export { confirmMessageFor };

type InlineCandidate = { -readonly [Key in keyof FillValues]: FillValues[Key] };

export function createInlineController({ document, analyzer, generateCandidate, loadAddressCandidate, loadNameCandidate,
  readPolicy, subscribeSettings, language, gestureRecorder, resolveConfirmMessage, prepareExtraFill, confirmFill = message => document.defaultView!.confirm(message),
  isTrusted = (event) => event?.isTrusted === true }: InlineControllerOptions): InlineController {
  const window = document.defaultView!;
  // The first end with the work for one address of the page, the others with the document.
  const listeners: (() => void)[] = [], lasting: (() => void)[] = [];
  let started = false;
  let stopped = false, destroyed = false;
  let consumed = false;
  let confirmationShown = false, refused = false;
  let revision = 0;
  let phase: InlinePhase = 'idle', filling = false;
  let candidate: InlineCandidate | null = null, snapshot: InlineSnapshot | null = null;
  let startingPolicy: InlinePolicy | null = null, startingPolicyKey: string | null = null, startingRoute: number | undefined;
  let currentOrigin: string | null = null, currentHref: string | null = null;
  // Controls of forms that were already tried or typed into. They may outlive a change of the address.
  const settled = new WeakSet<Element>();
  let recorder = gestureRecorder || createGestureIntentRecorder({ document, isTrusted });
  let hiddenInterval = false, formListenersAttached = false;
  const requests = new Set<AbortController>();
  const loadWait = createLoadWait({ document, idle: () => phase === 'idle', attempt: () => begin(), expire: finish });
  let loadWaitStarted = false;

  function waitForLoadForm() {
    if (stopped || loadWaitStarted || startingPolicy?.trigger !== 'load') return;
    loadWaitStarted = true;
    loadWait.start();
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

  function listen(target: EventTarget, type: string, listener: (event: Event) => void, capture = false, owner = listeners) {
    target.addEventListener(type, listener, capture);
    owner.push(() => target.removeEventListener(type, listener, capture));
  }

  function attachFormListeners() {
    if (formListenersAttached || stopped) return;
    formListenersAttached = true;
    listen(document, 'input', onInput, true);
    listen(document, 'change', onInput, true);
  }

  function detach() {
    for (const remove of listeners.splice(0)) remove();
    formListenersAttached = false;
  }

  const controlsOf = (form: HTMLFormElement | null) => [...document.querySelectorAll<HTMLInputElement>('input,select,textarea')].filter(control => control.form === form);

  function settle(controls: Element[] = []) {
    for (const control of controls) settled.add(control);
  }

  function clearWork(nextPhase: InlinePhase) {
    revision++;
    cancelRequests();
    loadWait.stop();
    phase = nextPhase;
    candidate = null;
    snapshot = null;
    recorder.clear();
    startingPolicy = null;
    startingPolicyKey = null;
  }

  /** Ends the work for the address that is shown. Another address of the same site starts anew. */
  function finish() {
    settle(snapshot?.controls);
    stopped = true;
    consumed = true;
    clearWork('done');
    recorder.destroy();
    detach();
  }

  function destroy() {
    destroyed = true;
    finish();
    for (const remove of lasting.splice(0)) remove();
  }

  /** Starts anew when the page has changed its address by itself, and tells whether it had. */
  function syncRoute() {
    if (destroyed || filling || document.location.href === currentHref) return false;
    if (!locationAllowed() || document.location.origin !== currentOrigin) { destroy(); return true; }
    settle(snapshot?.controls);
    startAnew();
    return true;
  }

  function startAnew() {
    clearWork('idle');
    detach();
    if (stopped) {
      recorder = createGestureIntentRecorder({ document, isTrusted });
      recorder.setHandlers(handlers);
    }
    stopped = consumed = confirmationShown = refused = hiddenInterval = loadWaitStarted = false;
    currentHref = document.location.href;
    if (document.visibilityState === 'visible') void initializePolicy(); else suspend();
  }

  function suspend() {
    if (stopped) return;
    hiddenInterval = true;
    if (consumed || confirmationShown || startingPolicy?.trigger === 'load') { finish(); return; }
    clearWork('suspended');
  }

  function operationCurrent(capturedRevision: number) {
    if (stopped || capturedRevision !== revision) return false;
    if (document.visibilityState !== 'visible') { suspend(); return false; }
    if (syncRoute()) return false;
    if (!documentAllowed() || (snapshot && (!snapshot.form.isConnected || snapshot.form.ownerDocument !== document))) { finish(); return false; }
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
    finish();
    return false;
  }

  async function authorizeAction(capturedRevision: number) {
    if (!operationCurrent(capturedRevision)) return false;
    let approved: InlinePolicy | null = null;
    try { approved = await cancellableRead(readPolicy); } catch {}
    if (stopped || consumed || capturedRevision !== revision || syncRoute()) return false;
    if (!validInlinePolicy(approved, currentOrigin) || inlinePolicyKey(approved) !== startingPolicyKey) return refuse();
    // The page has left this address and returned. Its controls are not settled, so a new gesture may ask for them again.
    if (approved.routeGeneration !== startingRoute) { startAnew(); return false; }
    if (!operationCurrent(capturedRevision)) return false;
    return sameSnapshot() || refuse();
  }

  // An add-on may fill controls the analyzer leaves alone: { form, controls, isCurrent(), fill() }, or null when it has none.
  async function readExtra(): Promise<ExtraFill | null> {
    try { return prepareExtraFill ? await cancellableRead(prepareExtraFill) : null; } catch { return null; }
  }

  function captureSnapshot(expectedForm: HTMLFormElement | undefined, extra: ExtraFill | null) {
    if (extra) {
      snapshot = { form: extra.form, extra, entries: [], controls: [...(snapshot?.controls ?? controlsOf(extra.form)), ...extra.controls] };
      return true;
    }
    const inspected = analyzer.inspectDocument(document);
    if (!inspected.ok || inspected.form !== expectedForm || !inspected.form.isConnected) return false;
    const scanned = analyzer.scanDocument(document);
    if (!scanned.ok || scanned.fields.length !== inspected.entries.length) return false;
    snapshot = { form: inspected.form, controls: controlsOf(inspected.form), entries: inspected.entries.slice(), fields: scanned.fields,
      skipped: scanned.skipped || [], formEvidenceKey: inspected.formEvidenceKey,
      generationOptions: Object.freeze({ ...inspected.generationOptions }) };
    return true;
  }

  // Nothing was asked or written yet, so the next gesture tries again, also where the page load had started this attempt.
  function awaitRetry(policy: InlinePolicy) {
    const policyKey = startingPolicyKey;
    clearWork('idle');
    startingPolicy = { ...policy, trigger: 'focus' };
    startingPolicyKey = policyKey;
    notify('unprepared');
  }

  async function perform(capturedRevision: number) {
    // Neither changes without a new revision, after which nothing below reads them again.
    const policy = startingPolicy!;
    const needsName = snapshot!.entries.some(entry => INLINE_NAME_ROLES.includes(entry.role));
    let generated: Candidate | null = null;
    try { generated = await cancellableRead(options => generateCandidate({ nameStyle: policy.nameStyle ?? 'any', ...snapshot!.generationOptions,
      ...(policy.passwordPolicy ? { passwordPolicy: { ...policy.passwordPolicy } } : {}) },
    needsName ? { loadName: nameStyle => loadNameCandidate(nameStyle, options) } : {})); }
    catch {}
    if (!operationCurrent(capturedRevision)) return;
    if (!generated) { awaitRetry(policy); return; }
    candidate = {};
    for (const key of INLINE_CANDIDATE_KEYS) if (typeof generated[key] === 'string') candidate[key] = generated[key];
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
      if (extra?.form !== snapshot!.form) { finish(); return; }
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
      if (snapshot!.extra && message === defaultMessage) { finish(); return; }
      let approved = false;
      confirmationShown = true;
      try { approved = confirmFill(message) === true; } catch {}
      if (!approved) { finish(); return; }
      if (!await authorizeAction(capturedRevision)) { if (refused) notify('unfilled'); return; }
    }
    if (!operationCurrent(capturedRevision)) return;
    consumed = true;
    filling = true;
    let notice: FillNotice | null = null;
    try { if (snapshot!.extra) snapshot!.extra.fill(); else notice = noticeForFill(analyzer.fillScanned(document, { ...candidate }, options)); }
    catch { notice = 'partial'; }
    filling = false;
    finish();
    if (notice) notify(notice);
    syncRoute();
  }

  const focusedIntent = () => intendedTarget(document, recorder.peek());

  function optedIn(entry: AnalyzedField) {
    if (settled.has(entry.el)) return false;
    if (entry.role === 'tel') return startingPolicy!.fillTel;
    return !['newPassword', 'confirmPassword'].includes(entry.role) || startingPolicy!.fillPassword;
  }

  // `waited` tells that the gesture was made some time ago, while the policy was still being read.
  async function begin(focus = false, waited = false) {
    if (stopped || consumed || phase !== 'idle' || !startingPolicy || syncRoute()) return;
    if (focus && !focusedIntent()) return;
    phase = 'authorizing';
    const requestedRevision = revision;
    let approved: InlinePolicy | null = null;
    try { approved = await cancellableRead(readPolicy); } catch {}
    if (stopped || consumed || requestedRevision !== revision || syncRoute()) return;
    if (!validInlinePolicy(approved, currentOrigin) || inlinePolicyKey(approved) !== startingPolicyKey) { finish(); return; }
    if (approved.routeGeneration !== startingRoute) {
      // The page left this address and returned while no work was pending. A gesture counts only if it was made after that.
      startingRoute = approved.routeGeneration;
      if (waited || approved.routeMoved) recorder.clear();
    }
    const hasOptedIn = (inspected: FormAnalysis) => inspected.ok && inspected.entries.some(optedIn);
    const activates = (inspected: FormAnalysis, target: EventTarget | null | false, extras: Element[] = []) => [...(inspected.ok ? inspected.entries.filter(optedIn).map(entry => entry.el) : []), ...extras]
      .some(control => (!target || control === target) && visibleControl(document, control, true));
    // An add-on may answer slowly, so it is only asked when no ordinary field starts the fill by itself.
    const startsAlone = (inspected: FormAnalysis) => hasOptedIn(inspected) && activates(inspected, focus && focusedIntent());
    let extra: ExtraFill | null = null;
    if (prepareExtraFill && !startsAlone(analyzer.inspectDocument(document))) {
      extra = await readExtra();
      if (stopped || consumed || requestedRevision !== revision || syncRoute()) return;
    }
    phase = 'idle';
    const target = focus ? focusedIntent() : null;
    if (!documentAllowed() || (focus && !target)) return;
    const inspected = analyzer.inspectDocument(document);
    const ordinary = hasOptedIn(inspected), form = inspected.ok ? inspected.form : undefined;
    if (!extra?.isCurrent() || extra.controls.every(control => settled.has(control)) || (ordinary && extra.form !== form)) extra = null;
    if ((!ordinary && !extra) || !activates(inspected, target, extra?.controls)) { waitForLoadForm(); return; }
    if (ordinary) extra = null;
    loadWait.stop();
    recorder.clear();
    phase = 'pending';
    const capturedRevision = ++revision;
    if (!captureSnapshot(form, extra)) { finish(); return; }
    await perform(capturedRevision);
  }

  function onInput(event: Event) {
    const form = (event.target as HTMLInputElement | null)?.form;
    if (stopped || consumed || filling || (startingPolicy?.trigger !== 'load' && (!snapshot || form !== snapshot.form))) return;
    if (form !== undefined) settle(controlsOf(form));
    finish();
  }

  async function initializePolicy() {
    if (stopped || consumed || document.visibilityState !== 'visible') return;
    phase = 'policy';
    const capturedRevision = revision;
    let resolved: InlinePolicy | null = null;
    try { resolved = await cancellableRead(readPolicy); } catch {}
    if (!operationCurrent(capturedRevision)) return;
    if (!validInlinePolicy(resolved, currentOrigin)) { finish(); return; }
    if (resolved.trigger === 'load' && hiddenInterval) { finish(); return; }
    startingPolicy = { ...resolved };
    startingPolicyKey = inlinePolicyKey(resolved);
    startingRoute = resolved.routeGeneration;
    if (resolved.routeMoved) recorder.clear();
    phase = 'idle';
    attachFormListeners();
    if (startingPolicy.trigger === 'manual') { recorder.clear(); return; }
    if (startingPolicy.trigger === 'focus') { void begin(true, true); return; }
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
    if (!locationAllowed()) { destroy(); return; }
    currentOrigin = document.location.origin;
    currentHref = document.location.href;
    listen(window, 'pagehide', destroy, true, lasting);
    listen(document, 'visibilitychange', () => {
      if (document.visibilityState !== 'visible') suspend();
      else if (phase === 'suspended' && !syncRoute()) void initializePolicy();
    }, false, lasting);
    if (subscribeSettings) lasting.push(subscribeSettings(destroy));
    lasting.push(watchRoute(window, syncRoute));
    if (document.visibilityState !== 'visible') { suspend(); return; }
    await initializePolicy();
  }

  const handlers: GestureHandlers = { acceptsIntent: () => !stopped && !consumed && !confirmationShown &&
    (!startingPolicy || startingPolicy.trigger === 'focus') &&
    ['idle', 'policy', 'authorizing', 'suspended'].includes(phase),
  onIntent: () => { if (startingPolicy?.trigger === 'focus' && phase === 'idle') void begin(true); },
  onCancel: reason => {
    if (stopped || confirmationShown || ['visibility', 'pagehide'].includes(reason)) return;
    if (['key', 'focusout'].includes(reason) && startingPolicy?.trigger !== 'focus') return;
    if (startingPolicy?.trigger === 'load' && (loadWait.active() || ['authorizing', 'pending'].includes(phase))) { finish(); return; }
    if (phase === 'pending') { finish(); return; }
    if (phase === 'authorizing') { revision++; cancelRequests(); phase = 'idle'; }
  } };
  recorder.setHandlers(handlers);

  return { start, destroy };
}