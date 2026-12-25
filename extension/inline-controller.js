import { describe } from './analyzer-roles.js';
import { createGestureIntentRecorder } from './gesture-intent.js';
import { generatePhoneCandidate } from './phone.js';
import { INLINE_ADDRESS_ROLES, INLINE_NAME_ROLES, INLINE_VALUE_KEYS, INLINE_CANDIDATE_KEYS, changesPageState, confirmMessageFor, inlinePolicyKey, mayRevealForm, validPasswordPolicy } from './inline-support.js';

export { confirmMessageFor };

const LOAD_WAIT_MS = 5000;
const LOAD_RETRY_MS = 500;
const LOAD_MAX_RETRIES = 10;

export function createInlineController({ document, analyzer, generateCandidate, loadAddressCandidate, loadNameCandidate,
  readPolicy, subscribeSettings, language, gestureRecorder, resolveConfirmMessage, prepareExtraFill, confirmFill = message => document.defaultView.confirm(message), isTrusted = (event) => event?.isTrusted === true }) {
  const window = document.defaultView;
  const listeners = [];
  let started = false;
  let stopped = false;
  let consumed = false;
  let confirmationShown = false;
  let revision = 0;
  let phase = 'idle', filling = false;
  let candidate = null, snapshot = null;
  let startingPolicy = null, startingPolicyKey = null;
  let currentOrigin = null, currentHref = null;
  const recorder = gestureRecorder || createGestureIntentRecorder({ document, isTrusted });
  let unsubscribe = null;
  let hiddenInterval = false, formListenersAttached = false;
  const requests = new Set();
  let loadWait = null, loadWaitStarted = false;

  function stopLoadWait() {
    if (!loadWait) return;
    const waiting = loadWait;
    loadWait = null;
    waiting.observer.disconnect();
    window.clearTimeout(waiting.timer);
    if (waiting.retryTimer !== null) window.clearTimeout(waiting.retryTimer);
  }

  async function retryLoad(waiting) {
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
  function onLoadMutations(records) {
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

  async function cancellableRead(reader) {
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

  function validPolicy(value) {
    return !!value && value.origin === currentOrigin && value.enabled === true &&
      (value.excluded === undefined || value.excluded === false) &&
      ['manual', 'focus', 'load'].includes(value.trigger) && ['confirm', 'auto'].includes(value.mode) &&
      typeof value.autoApproved === 'boolean' && typeof value.fillPassword === 'boolean' &&
      typeof value.fillTel === 'boolean' && (value.mode !== 'auto' || value.autoApproved === true) &&
      (value.trigger !== 'manual' || value.mode === 'confirm') &&
      validPasswordPolicy(value.passwordPolicy) &&
      (value.nameStyle === undefined || ['any', 'male', 'female', 'neutral'].includes(value.nameStyle));
  }

  function listen(target, type, listener, capture = false) {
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

  function clearWork(nextPhase) {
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

  function operationCurrent(capturedRevision) {
    if (stopped || capturedRevision !== revision) return false;
    if (document.visibilityState !== 'visible') { suspend(); return false; }
    if (!documentAllowed() || (snapshot && (!snapshot.form.isConnected || snapshot.form.ownerDocument !== document))) { stop(); return false; }
    return true;
  }

  function sameSnapshot() {
    if (!snapshot) return false;
    if (snapshot.extra) return snapshot.extra.isCurrent();
    const inspected = analyzer.inspectDocument(document);
    return inspected.ok && inspected.form === snapshot.form && inspected.formEvidenceKey === snapshot.formEvidenceKey &&
      inspected.entries.length === snapshot.entries.length &&
      inspected.entries.every((entry, index) => {
        const previous = snapshot.entries[index];
        const description = describe(entry.el);
        return previous.el === entry.el && previous.role === entry.role &&
          description.target === snapshot.fields[index].target && description.label === snapshot.fields[index].label;
      }) && JSON.stringify(inspected.skipped || []) === JSON.stringify(snapshot.skipped);
  }

  async function authorizeAction(capturedRevision) {
    if (!operationCurrent(capturedRevision)) return false;
    let approved;
    try { approved = await cancellableRead(readPolicy); }
    catch { if (!stopped && capturedRevision === revision) stop(); return false; }
    if (stopped || consumed || capturedRevision !== revision) return false;
    if (!validPolicy(approved) || inlinePolicyKey(approved) !== startingPolicyKey) { stop(); return false; }
    if (!operationCurrent(capturedRevision)) return false;
    if (!sameSnapshot()) { stop(); return false; }
    return true;
  }

  // An add-on may fill controls the analyzer leaves alone: { form, controls, isCurrent(), fill() }, or null when it has none.
  async function readExtra() {
    try { return prepareExtraFill ? await cancellableRead(prepareExtraFill) : null; } catch { return null; }
  }

  function captureSnapshot(expectedForm, extra) {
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

  async function perform(capturedRevision) {
    const needsName = snapshot.entries.some(entry => INLINE_NAME_ROLES.includes(entry.role));
    let generated;
    try { generated = await cancellableRead(options => generateCandidate({ nameStyle: startingPolicy.nameStyle ?? 'any', ...snapshot.generationOptions,
      ...(startingPolicy.passwordPolicy ? { passwordPolicy: { ...startingPolicy.passwordPolicy } } : {}) },
    needsName ? { loadName: nameStyle => loadNameCandidate(nameStyle, options) } : {})); }
    catch { if (!stopped && capturedRevision === revision) stop(); return; }
    if (!operationCurrent(capturedRevision)) return;
    candidate = {};
    for (const key of INLINE_CANDIDATE_KEYS) if (typeof generated?.[key] === 'string') candidate[key] = generated[key];
    if (snapshot.entries.some(entry => INLINE_ADDRESS_ROLES.includes(entry.role))) {
      let address;
      try { address = await cancellableRead(loadAddressCandidate); } catch {}
      if (!operationCurrent(capturedRevision)) return;
      if (address) for (const key of Object.values(INLINE_VALUE_KEYS)) {
        if (typeof address[key] === 'string') candidate[key] = address[key];
      }
    }
    // Before the question: without a usable number a telephone field alone is nothing to ask about.
    if (startingPolicy.fillTel && snapshot.entries.some(entry => entry.role === 'tel')) {
      try { candidate.tel = await cancellableRead(() => generatePhoneCandidate()) ?? undefined; } catch {}
      if (!operationCurrent(capturedRevision)) return;
    }
    if (!await authorizeAction(capturedRevision)) return;
    const options = { fillPassword: startingPolicy.fillPassword, fillTel: startingPolicy.fillTel };
    if (!snapshot.extra && (prepareExtraFill || startingPolicy.mode === 'confirm') && analyzer.countFillable(snapshot.entries, candidate, options) === 0) {
      const extra = await readExtra();
      if (!operationCurrent(capturedRevision)) return;
      if (extra?.form !== snapshot.form) { stop(); return; }
      captureSnapshot(extra.form, extra);
      if (!await authorizeAction(capturedRevision)) return;
    }
    if (startingPolicy.mode === 'confirm') {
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
      if (snapshot.extra && message === defaultMessage) { stop(); return; }
      let approved = false;
      confirmationShown = true;
      try { approved = confirmFill(message) === true; } catch {}
      if (!approved) { stop(); return; }
      if (!await authorizeAction(capturedRevision)) return;
    }
    if (!operationCurrent(capturedRevision)) return;
    consumed = true;
    filling = true;
    try { if (snapshot.extra) snapshot.extra.fill(); else analyzer.fillScanned(document, { ...candidate }, options); } catch {}
    filling = false;
    stop();
  }

  function visibleControl(element, inViewport = false) {
    if (!element || !element.isConnected || element.ownerDocument !== document || element.disabled || element.readOnly ||
      element.closest('[hidden],[inert],fieldset[disabled]') || element.type === 'hidden') return false;
    for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
      const style = window.getComputedStyle(ancestor);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
    }
    const bounds = element.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return false;
    if (!inViewport) return true;
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft || 0;
    const top = viewport?.offsetTop || 0;
    return bounds.right > left && bounds.bottom > top && bounds.left < left + (viewport?.width || window.innerWidth) &&
      bounds.top < top + (viewport?.height || window.innerHeight);
  }

  function nextFocusable(previous, backwards) {
    const elements = [...document.querySelectorAll('input,select,textarea,button,a[href],area[href],[tabindex],[contenteditable="true"]')]
      .filter((element) => element.tabIndex >= 0 && visibleControl(element) && !element.closest('dialog[open]'));
    const ordered = elements.map((element, index) => ({ element, index, priority: element.tabIndex > 0 ? element.tabIndex : Infinity }))
      .sort((left, right) => left.priority - right.priority || left.index - right.index).map((entry) => entry.element);
    const previousIndex = ordered.indexOf(previous);
    return previousIndex >= 0 ? ordered[previousIndex + (backwards ? -1 : 1)] || null : null;
  }

  function focusedIntent() {
    const intent = recorder.peek();
    if (!intent) return null;
    const target = intent.kind === 'tab' ? nextFocusable(intent.target, intent.shiftKey) :
      intent.target?.closest?.('label')?.control || intent.target;
    if (!target || document.activeElement !== target || (intent.focusTarget && intent.focusTarget !== target) ||
      (intent.kind === 'tab' && intent.focusTarget !== target)) return null;
    return target;
  }

  function optedIn(entry) {
    if (entry.role === 'tel') return startingPolicy.fillTel;
    return !['newPassword', 'confirmPassword'].includes(entry.role) || startingPolicy.fillPassword;
  }

  async function begin(focus = false) {
    if (stopped || consumed || phase !== 'idle' || !startingPolicy) return;
    if (focus && !focusedIntent()) return;
    phase = 'authorizing';
    const requestedRevision = revision;
    let approved;
    try { approved = await cancellableRead(readPolicy); }
    catch { if (!stopped && requestedRevision === revision) stop(); return; }
    if (stopped || consumed || requestedRevision !== revision) return;
    if (!validPolicy(approved) || inlinePolicyKey(approved) !== startingPolicyKey) { stop(); return; }
    const hasOptedIn = inspected => inspected.ok && inspected.entries.some(optedIn);
    const activates = (inspected, target, extras = []) => [...(inspected.ok ? inspected.entries.filter(optedIn).map(entry => entry.el) : []), ...extras]
      .some(control => (!target || control === target) && visibleControl(control, true));
    // An add-on may answer slowly, so it is only asked when no ordinary field starts the fill by itself.
    const startsAlone = inspected => hasOptedIn(inspected) && activates(inspected, focus && focusedIntent());
    let extra = null;
    if (prepareExtraFill && !startsAlone(analyzer.inspectDocument(document))) {
      extra = await readExtra();
      if (stopped || consumed || requestedRevision !== revision) return;
    }
    phase = 'idle';
    const target = focus ? focusedIntent() : null;
    if (!documentAllowed() || (focus && !target)) return;
    const inspected = analyzer.inspectDocument(document);
    const ordinary = hasOptedIn(inspected);
    if (!extra?.isCurrent() || (ordinary && extra.form !== inspected.form)) extra = null;
    if ((!ordinary && !extra) || !activates(inspected, target, extra?.controls)) { waitForLoadForm(); return; }
    if (ordinary) extra = null;
    stopLoadWait();
    recorder.clear();
    phase = 'pending';
    const capturedRevision = ++revision;
    if (!captureSnapshot(inspected.form, extra)) { stop(); return; }
    await perform(capturedRevision);
  }

  function onInput(event) {
    if (!stopped && !consumed && !filling && (startingPolicy?.trigger === 'load' ||
      (snapshot && event.target?.form === snapshot.form))) stop();
  }

  async function initializePolicy() {
    if (stopped || consumed || document.visibilityState !== 'visible') return;
    phase = 'policy';
    const capturedRevision = revision;
    let resolved;
    try { resolved = await cancellableRead(readPolicy); }
    catch { if (operationCurrent(capturedRevision)) stop(); return; }
    if (!operationCurrent(capturedRevision)) return;
    if (!validPolicy(resolved)) { stop(); return; }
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