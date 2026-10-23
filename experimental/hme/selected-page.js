import { createEmailSession } from './email-analyzer.js';
import { createRegistrationAdapter } from './registration-adapter.js';
import { validSelectedAlias } from './selected-client.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const BINDING = ['documentEpoch', 'revision', 'policyRevision', 'catalogRevision'];

export function installHmePage({ document, browserApi, inspectRegistration }) {
  const window = document.defaultView;
  const registration = createRegistrationAdapter({ document, inspectRegistration });
  let live = !!window && window.top === window && document.location.protocol === 'https:';
  let port, pending, binding, emailSession, fillResult;
  let sequence = 0, generation = 0, waiting = false, started = false;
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
    emailSession = createEmailSession({ document, inspectRegistration: registration.inspect, withOwnEvent: registration.withOwnEvent });
    const session = emailSession;
    const scan = session.scan();
    if (!scan.ok) { session.destroy(); emailSession = undefined; return; }
    const response = await request('selected-fill');
    if (visible() && generation === captured && session === emailSession && response.ok) fillResult = Object.freeze(session.fill(response.alias, scan));
    session.destroy();
    if (emailSession === session) emailSession = undefined;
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
  }
  function visibility() {
    generation++; waiting = false; started = false;
    emailSession?.destroy(); emailSession = undefined;
    registration.clear(); closePort();
    if (visible()) void initialize();
  }
  function destroy() {
    if (!live) return;
    live = false; generation++;
    emailSession?.destroy(); emailSession = undefined;
    registration.clear(); closePort();
    window.removeEventListener('pagehide', destroy);
    document.removeEventListener('visibilitychange', visibility);
  }
  if (live) {
    window.addEventListener('pagehide', destroy);
    document.addEventListener('visibilitychange', visibility);
    void initialize();
  }
  return Object.freeze({
    captureRegistration: registration.capture,
    notifyStandardFill: (captured, result) => {
      if (!live || started || !registration.commit(captured, result)) return;
      waiting = true;
      queueMicrotask(() => { void tryFill(); });
    },
    destroy,
    get fillResult() { return fillResult; }
  });
}
