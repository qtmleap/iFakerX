import { controlIneligibleReason, describe } from '../../extension/analyzer-roles.js';
import { createEmailSession } from './email-analyzer.js';
import { createRegistrationAdapter } from './registration-adapter.js';
import { validSelectedAlias } from './selected-client.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const BINDING = ['documentEpoch', 'revision', 'policyRevision', 'catalogRevision'];
// Never include the address itself: the page can hook window.confirm and would read it before consent.
const DISCLOSURES = Object.freeze({ en: 'Fill with dummy data and your selected anonymous email address?',
  ja: 'ダミーデータと選択済みの匿名メールアドレスを入力しますか？' });

function disclosureFor(language) {
  const primary = typeof language === 'string' ? language.trim().toLowerCase().split(/[-_]/)[0] : '';
  return Object.hasOwn(DISCLOSURES, primary) ? DISCLOSURES[primary] : DISCLOSURES.en;
}

function settledOrAborted(promise, signal) {
  if (!signal) return promise;
  return new Promise(resolve => {
    const finish = () => { signal.removeEventListener('abort', finish); resolve(); };
    signal.addEventListener('abort', finish);
    promise.then(finish, finish);
  });
}

export function installHmePage({ document, browserApi, inspectRegistration }) {
  const window = document.defaultView;
  const registration = createRegistrationAdapter({ document, inspectRegistration });
  let live = !!window && window.top === window && document.location.protocol === 'https:';
  let port, pending, binding, emailSession, fillResult, eligibility;
  let sequence = 0, generation = 0, waiting = false, started = false, confirmDisclosed = false, deferred = false;
  const visible = () => live && document.visibilityState === 'visible';
  const closePort = () => {
    const previous = port;
    port = undefined; binding = undefined;
    pending?.finish({ ok: false }); pending = undefined;
    try { previous?.disconnect(); } catch {}
  };
  function request(type) {
    if (!port || pending || !visible()) return Promise.resolve({ ok: false });
    return new Promise(resolve => {
      const requestId = ++sequence;
      const timer = setTimeout(() => { pending?.finish({ ok: false }); closePort(); }, 10000);
      pending = { requestId, type, finish: value => { clearTimeout(timer); pending = undefined; resolve(value); } };
      try { port.postMessage({ protocol: 1, type, requestId }); }
      catch { pending?.finish({ ok: false }); closePort(); }
    });
  }
  function receive(message) {
    const expected = pending;
    if (!expected) return;
    const base = ['protocol', 'type', 'requestId', 'ok'];
    let valid = message?.protocol === 1 && message.type === 'response' && message.requestId === expected.requestId && typeof message.ok === 'boolean';
    if (valid && !message.ok) valid = exact(message, [...base, 'reason']) && typeof message.reason === 'string' && /^[a-z-]{1,64}$/.test(message.reason);
    else if (valid) {
      valid = exact(message, [...base, ...BINDING, ...(expected.type === 'selected-fill' ? ['alias'] : [])]) &&
        typeof message.documentEpoch === 'string' && message.documentEpoch.length > 0 && message.documentEpoch.length <= 128 &&
        ['revision', 'policyRevision', 'catalogRevision'].every(key => UUID.test(message[key]));
      if (expected.type === 'selected-fill') valid = valid && validSelectedAlias(message.alias) && binding && BINDING.every(key => message[key] === binding[key]);
    }
    if (!valid) { expected.finish({ ok: false }); closePort(); return; }
    expected.finish(message);
  }
  async function tryFill() {
    if (!visible() || !waiting || started || !binding || pending) return;
    started = true;
    const captured = generation;
    let session;
    try {
      session = createEmailSession({ document, inspectRegistration: registration.inspect, withOwnEvent: registration.withOwnEvent });
      emailSession = session;
      const scan = session.scan();
      if (!scan.ok) return;
      const response = await request('selected-fill');
      if (visible() && generation === captured && session === emailSession && response.ok) fillResult = Object.freeze(session.fill(response.alias, scan));
    } finally {
      session?.destroy();
      if (emailSession === session) emailSession = undefined;
      registration.clear();
    }
  }
  async function initialize() {
    if (!visible()) return;
    closePort();
    const captured = generation;
    try {
      const current = browserApi.runtime.connect({ name: 'ifakerx-hme-v1' });
      port = current;
      current.onMessage.addListener(message => { if (port === current) receive(message); });
      current.onDisconnect.addListener(() => { if (port === current) { port = undefined; binding = undefined; pending?.finish({ ok: false }); } });
      const response = await request('eligibility');
      if (visible() && captured === generation && port === current && response.ok) {
        binding = response;
        void tryFill();
      }
    } catch { closePort(); }
    if (captured === generation && !binding) registration.clear();
  }
  function connect() {
    deferred = false;
    const current = initialize().finally(() => { if (eligibility === current) eligibility = undefined; });
    eligibility = current;
  }
  // Eligibility costs native reads, so a page without any form waits until a form is ready or a fill needs the answer.
  function connectForForm() {
    deferred = document.forms?.length === 0;
    if (!deferred) connect();
  }
  function connectDeferred() {
    if (deferred && visible()) connect();
  }
  function ready() {
    if (deferred && visible()) connectForForm();
  }
  async function eligible(signal) {
    connectDeferred();
    if (eligibility) await settledOrAborted(eligibility, signal);
    return visible() && !signal?.aborted && !!binding;
  }
  // Only automatic fills and disclosed confirmations carry consent. Manual or unknown sources never add the address.
  function startFill(source, watch) {
    if (source !== 'automatic' && !(source === 'confirmed' && confirmDisclosed)) return;
    if (!live || started || !binding && !eligibility && !deferred || !watch()) return;
    waiting = true;
    connectDeferred();
    queueMicrotask(() => { void tryFill(); });
  }
  // For a form where the ordinary fill has nothing to write, such as an email-only first step.
  async function prepareEmailFill({ signal } = {}) {
    if (started || !registration.capture() || !await eligible(signal)) return null;
    const captured = registration.capture();
    return captured && Object.freeze({ form: captured.form, controls: captured.emails, isCurrent: () => registration.unchanged(captured),
      fill: source => startFill(source, () => registration.unchanged(captured) && registration.arm(captured)) });
  }
  // The popup never fills an address, so its scan names the email controls it leaves alone.
  function reportEmails(scan) {
    try {
      const { ok, form } = inspectRegistration(document);
      if (!ok) return scan;
      const listed = scan.skipped.filter(item => item.role === 'email').map(item => item.target + item.label);
      const detected = registration.capture()?.emails ?? [];
      const emails = [...form.elements].filter(control => control.localName === 'input' && (control.type === 'email' || detected.includes(control) ||
        /(?:^|\s)email$/i.test((control.getAttribute('autocomplete') || '').trim())))
        .map(control => ({ role: 'email', reason: controlIneligibleReason(control) || (control.value === '' ? 'email' : 'nonempty'), ...describe(control) }));
      return { ...scan, skipped: [...scan.skipped, ...emails.filter(item => item.reason !== 'hidden' && !listed.includes(item.target + item.label))] };
    } catch { return scan; }
  }
  async function prepareConfirm({ language, defaultMessage, signal } = {}) {
    confirmDisclosed = false;
    if (!registration.capture()) return defaultMessage;
    if (!await eligible(signal) || !registration.capture()) return defaultMessage;
    confirmDisclosed = true;
    return disclosureFor(language);
  }
  function visibility() {
    generation++; waiting = false; started = false; confirmDisclosed = false;
    emailSession?.destroy(); emailSession = undefined;
    registration.clear(); closePort();
    deferred = false;
    if (visible()) connectForForm();
  }
  function destroy() {
    if (!live) return;
    live = false; generation++;
    emailSession?.destroy(); emailSession = undefined;
    registration.clear(); closePort();
    window.removeEventListener('pagehide', destroy);
    document.removeEventListener('visibilitychange', visibility);
    document.removeEventListener('DOMContentLoaded', ready);
  }
  if (live) {
    window.addEventListener('pagehide', destroy);
    document.addEventListener('visibilitychange', visibility);
    document.addEventListener('DOMContentLoaded', ready);
    if (visible()) connectForForm();
  }
  return Object.freeze({
    captureRegistration: registration.capture,
    prepareConfirm,
    prepareEmailFill,
    reportEmails,
    notifyStandardFill: (captured, result, { source } = {}) => startFill(source, () => registration.commit(captured, result)),
    destroy,
    get fillResult() { return fillResult; }
  });
}
