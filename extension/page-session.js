const PROTOCOL = 4;
const PORT_NAME = 'ifakerx-page-v4';
const REQUEST_TIMEOUT_MS = 10000;
// Kept below MAX_IN_FLIGHT in background.js so repeated cancellation never looks like a flood.
const MAX_WIRE_IN_FLIGHT = 3;

const hasExactKeys = (message, keys) => !!message && typeof message === 'object' && !Array.isArray(message) &&
  Object.keys(message).length === keys.length && keys.every(key => Object.hasOwn(message, key));

export function createPageSession({ browserApi, location, onInvalidate = () => {} }) {
  let port = null;
  let stopped = false;
  let nextId = 0;
  let tail = Promise.resolve();
  const pending = new Map();
  const unanswered = new Set();
  const slotWaiters = [];

  function wakeWaiters() {
    for (const wake of slotWaiters.splice(0)) wake();
  }

  function shutdown(stopId) {
    if (stopped) return;
    stopped = true;
    for (const { resolve } of pending.values()) {
      resolve({ ok: false, reason: 'session-closed' });
    }
    pending.clear();
    unanswered.clear();
    wakeWaiters();
    if (port) {
      port.onMessage.removeListener(onMessage);
      port.onDisconnect.removeListener(close);
    }
    let tornDown = true;
    try { onInvalidate(); } catch { tornDown = false; }
    if (!port) return;
    if (stopId !== undefined && tornDown) {
      try { port.postMessage({ protocol: PROTOCOL, type: 'stop-ack', stopId }); } catch {}
    } else {
      try { port.disconnect(); } catch {}
    }
  }

  function close() { shutdown(); }

  function onMessage(message) {
    if (stopped) return;
    if (message?.protocol !== PROTOCOL) { shutdown(); return; }
    if (message.type === 'stop') {
      if (hasExactKeys(message, ['protocol', 'type', 'stopId']) && typeof message.stopId === 'string' && message.stopId !== '') shutdown(message.stopId);
      else shutdown();
      return;
    }
    if (message.type !== 'response') { shutdown(); return; }
    if (unanswered.delete(message.requestId)) wakeWaiters();
    const operation = pending.get(message.requestId);
    if (!operation) return;
    if (message.ok === true && operation.type === 'authorize' && (message.origin !== location.origin ||
      typeof message.revision !== 'string' || typeof message.documentEpoch !== 'string' || message.documentEpoch === '')) {
      shutdown();
      return;
    }
    operation.resolve(message);
  }

  try {
    port = browserApi.runtime.connect({ name: PORT_NAME });
    port.onMessage.addListener(onMessage);
    port.onDisconnect.addListener(close);
  } catch { stopped = true; }

  function send(type, fields, { signal } = {}) {
    if (signal?.aborted) return Promise.resolve({ ok: false, reason: 'cancelled' });
    let resolveRequest;
    let finished = false;
    let requestId = null;
    let timer = null;
    const request = new Promise(resolve => { resolveRequest = resolve; });
    function finish(response) {
      if (finished) return;
      finished = true;
      if (requestId !== null) pending.delete(requestId);
      if (timer !== null) clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      resolveRequest(response);
    }
    function abort() {
      finish({ ok: false, reason: 'cancelled' });
      wakeWaiters();
    }
    function restartTimer() {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(close, REQUEST_TIMEOUT_MS);
    }
    signal?.addEventListener('abort', abort, { once: true });
    const dispatched = tail.then(async () => {
      if (finished) return;
      if (signal?.aborted) { abort(); return; }
      while (!finished && !stopped && unanswered.size >= MAX_WIRE_IN_FLIGHT) {
        if (timer === null) restartTimer();
        await new Promise(resolve => { slotWaiters.push(resolve); });
      }
      if (finished) return;
      if (stopped || !port) { finish({ ok: false, reason: 'session-unavailable' }); return; }
      requestId = ++nextId;
      restartTimer();
      pending.set(requestId, { resolve: finish, type });
      unanswered.add(requestId);
      try { port.postMessage({ protocol: PROTOCOL, type, requestId, ...fields }); }
      catch { close(); }
      return request;
    });
    tail = dispatched.catch(() => {});
    return request;
  }

  return {
    authorize: (operation, options) => send('authorize', { operation }, options),
    requestAddress: async options => {
      const response = await send('address', {}, options);
      if (!response.ok) throw new Error('address-unavailable');
      return response.address;
    },
    requestName: async (nameStyle, options) => {
      const response = await send('name', { nameStyle }, options);
      if (!response.ok || !response.name) throw new Error('name-unavailable');
      return response.name;
    },
    close,
  };
}
