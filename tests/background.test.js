import test from 'node:test';
import assert from 'node:assert/strict';

const background = await import('../extension/src/background.ts').catch(() => ({}));
const client = await import('../extension/src/page-session.ts').catch(() => ({}));
const KEY = 'ifakerxSitePolicyV3';
const origin = 'http://localhost';
const profile = { kind: 'debug-local' };
const settle = () => new Promise(resolve => setImmediate(resolve));

function event() {
  const listeners = new Set();
  return { addListener: callback => listeners.add(callback), removeListener: callback => listeners.delete(callback),
    emit: (...args) => [...listeners].map(callback => callback(...args)), get size() { return listeners.size; } };
}

function clientPort(log = []) {
  return { onMessage: event(), onDisconnect: event(), posted: [], disconnects: 0,
    disconnect() { this.disconnects += 1; log.push('disconnect'); },
    postMessage(message) { this.posted.push(message); log.push(message.type); } };
}

function pageFixture(location = 'http://localhost/signup', onInvalidate = () => {}) {
  const port = clientPort();
  const names = [];
  const session = client.createPageSession({ browserApi: { runtime: { connect: ({ name }) => { names.push(name); return port; } } },
    location: new URL(location), onInvalidate });
  return { port, names, session };
}

const respond = (port, requestId, extra = {}) => port.onMessage.emit({ protocol: 4, type: 'response', requestId, ok: true,
  revision: 'epoch:1', origin, documentEpoch: 'document-epoch-1', policy: { enabled: true }, ...extra });

test('page session uses the protocol 4 port, fails closed on disconnect and never reconnects stale work', async () => {
  assert.equal(typeof client.createPageSession, 'function');
  let invalidations = 0;
  const { port, names, session } = pageFixture(undefined, () => { invalidations += 1; });
  assert.deepEqual(names, ['ifakerx-page-v4']);
  const first = session.authorize('scan');
  await settle();
  assert.deepEqual(port.posted[0], { protocol: 4, type: 'authorize', requestId: 1, operation: 'scan' });
  respond(port, 1);
  assert.equal((await first).ok, true);
  port.onDisconnect.emit();
  assert.equal((await session.authorize('fill')).ok, false);
  assert.equal(names.length, 1);
  assert.equal(invalidations, 1);
  assert.equal(port.posted.length, 1);
});

test('page session rejects protocol 2, malformed, wrong-origin and epoch-less replies', async () => {
  const cases = [{ protocol: 2, type: 'response' }, { protocol: 4, type: 'invalidate' }, { protocol: 4, type: 'unknown' },
    { origin: 'http://other.localhost' }, { documentEpoch: undefined }, { documentEpoch: '' }, { documentEpoch: 7 }, { revision: 7 }];
  for (const extra of cases) {
    let invalidations = 0;
    const { port, session } = pageFixture(undefined, () => { invalidations += 1; });
    const pending = session.authorize('scan');
    await settle();
    if (extra.type || extra.protocol) port.onMessage.emit({ protocol: 4, requestId: 1, ...extra });
    else respond(port, 1, extra);
    assert.equal((await pending).ok, false, JSON.stringify(extra));
    assert.equal(invalidations, 1, JSON.stringify(extra));
  }
});

test('a stop message tears the page down before the acknowledgement and never disconnects first', async () => {
  const log = [];
  const port = clientPort(log);
  const session = client.createPageSession({ browserApi: { runtime: { connect: () => port } }, location: new URL('http://localhost/signup'),
    onInvalidate: () => { log.push('teardown'); } });
  const pending = session.authorize('scan');
  await settle();
  port.onMessage.emit({ protocol: 4, type: 'stop', stopId: 'epoch:stop:1' });
  assert.deepEqual(log, ['authorize', 'teardown', 'stop-ack']);
  assert.deepEqual(port.posted.at(-1), { protocol: 4, type: 'stop-ack', stopId: 'epoch:stop:1' });
  assert.equal(port.disconnects, 0);
  assert.equal((await pending).reason, 'session-closed');
  assert.equal((await session.authorize('fill')).ok, false);
  assert.equal(port.onMessage.size, 0);
  assert.equal(port.onDisconnect.size, 0);
  port.onMessage.emit({ protocol: 4, type: 'stop', stopId: 'epoch:stop:2' });
  assert.equal(port.posted.filter(message => message.type === 'stop-ack').length, 1);
});

test('malformed stop messages and a throwing teardown disconnect without an acknowledgement', async () => {
  for (const message of [{ protocol: 4, type: 'stop' }, { protocol: 4, type: 'stop', stopId: '' }, { protocol: 4, type: 'stop', stopId: 4 },
    { protocol: 4, type: 'stop', stopId: 'x', extra: true }]) {
    const { port } = pageFixture();
    port.onMessage.emit(message);
    assert.equal(port.posted.some(item => item.type === 'stop-ack'), false, JSON.stringify(message));
    assert.equal(port.disconnects, 1);
  }
  const { port } = pageFixture(undefined, () => { throw new Error('teardown-failed'); });
  port.onMessage.emit({ protocol: 4, type: 'stop', stopId: 'epoch:stop:1' });
  assert.equal(port.posted.some(item => item.type === 'stop-ack'), false);
  assert.equal(port.disconnects, 1);
});

test('a request that never receives a response closes the session after the bounded wait', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let invalidations = 0;
  const { session } = pageFixture(undefined, () => { invalidations += 1; });
  const pending = session.authorize('scan');
  await settle();
  context.mock.timers.tick(10000);
  assert.equal((await pending).ok, false);
  assert.equal(invalidations, 1);
});

function backgroundFixture({ stored = { version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [] }, extra = {} } = {}) {
  const runtime = { id: 'unit', getURL: path => `safari-web-extension://unit/${path}`, onMessage: event(), onConnect: event(), onInstalled: event(), onStartup: event() };
  const listeners = { storage: event(), added: event(), removed: event(), updated: event(), tabRemoved: event() };
  const tabs = new Map([[1, { id: 1, url: origin + '/signup', active: true }]]);
  const data = stored === null ? {} : { [KEY]: stored };
  const browserApi = { runtime, storage: { onChanged: listeners.storage, local: { get: async () => structuredClone(data), set: async value => { Object.assign(data, structuredClone(value)); } } },
    permissions: { onAdded: listeners.added, onRemoved: listeners.removed, contains: async () => true },
    tabs: { get: async id => ({ ...tabs.get(id) }), onUpdated: listeners.updated, onRemoved: listeners.tabRemoved },
    scripting: { getRegisteredContentScripts: async () => [], unregisterContentScripts: async () => {} } };
  const authority = background.installBackground({ browserApi, profile, loadAddressCandidate: async () => ({ postalCode: '1000001', prefecture: '東京都', city: '千代田区', town: '千代田' }), ...extra });
  const ui = { id: 'unit', url: runtime.getURL('options.html') };
  const popup = { id: 'unit', url: runtime.getURL('popup.html') };
  const connect = (name = 'ifakerx-page-v4', sender = {}) => {
    const received = [];
    const page = { name, closed: 0, sender: { id: 'unit', frameId: 0, tab: { id: 1 }, url: origin + '/signup', ...sender },
      onMessage: event(), onDisconnect: event(), disconnect() { this.closed += 1; }, postMessage: message => received.push(message) };
    runtime.onConnect.emit(page);
    return { page, received };
  };
  const send = async (message, sender = ui) => (await Promise.all(runtime.onMessage.emit(message, sender)))[0];
  return { runtime, listeners, authority, ui, popup, connect, send, tabs, data };
}

test('background rejects protocol 2 and non-UI senders and exposes only protocol 4 UI messages', async () => {
  assert.equal(typeof background.installBackground, 'function');
  const current = backgroundFixture();
  assert.equal((await current.send({ protocol: 2, type: 'ui-state' })).ok, false);
  assert.equal((await current.send({ protocol: 4, type: 'ui-state' }, { id: 'unit', url: 'http://localhost' })).ok, false);
  assert.equal((await current.send({ protocol: 4, type: 'ui-state' }, { id: 'other', url: current.ui.url })).ok, false);
  const state = await current.send({ protocol: 4, type: 'ui-state' });
  assert.equal(state.ok, true);
  assert.equal(state.state, 'ok');
  assert.equal(state.settings.version, 3);
  assert.equal(state.legacyPresent, false);
  for (const message of [{ protocol: 4, type: 'ui-state', extra: 1 }, { protocol: 4, type: 'ui-change' }, { protocol: 4, type: 'ui-change', command: {}, extra: 1 },
    { protocol: 4, type: 'unknown' }, { protocol: 4, type: 'popup-target' }, { protocol: 4, type: 'popup-target', tabId: 1, extra: 1 }]) {
    assert.equal((await current.send(message)).ok, false, JSON.stringify(message));
  }
  assert.equal(typeof current.authority.reconcile, 'function');
});

test('ui-change returns saved:true with stop counts and maps rejections to known reasons', async () => {
  const current = backgroundFixture();
  const { revision } = await current.send({ protocol: 4, type: 'ui-state' });
  const saved = await current.send({ protocol: 4, type: 'ui-change', command: { type: 'exclude-add', origin, expectedRevision: revision } });
  assert.deepEqual([saved.ok, saved.saved, saved.stop], [true, true, { acknowledged: 0, reloadNeeded: 0 }]);
  assert.deepEqual(current.data[KEY].excludedOrigins, [origin]);
  const stale = await current.send({ protocol: 4, type: 'ui-change', command: { type: 'exclude-remove', origin, expectedRevision: revision } });
  assert.deepEqual([stale.ok, stale.reason], [false, 'stale-settings']);
  const forged = await current.send({ protocol: 4, type: 'ui-change', command: { type: 'reset', expectedRevision: revision } }, { id: 'forged', url: 'https://evil.example/' });
  assert.deepEqual([forged.ok, forged.reason], [false, 'invalid-ui-sender']);
  const retired = await current.send({ protocol: 4, type: 'ui-change', command: { type: 'confirm-scope', expectedRevision: revision } });
  assert.deepEqual([retired.ok, retired.reason], [false, 'invalid-change']);
  const conflict = await current.send({ protocol: 4, type: 'ui-change', command: { type: 'exclude-add', origin, expectedRevision: (await current.send({ protocol: 4, type: 'ui-state' })).revision } });
  assert.deepEqual([conflict.ok, conflict.reason], [false, 'site-conflict']);
});

test('popup-target is served only to the popup for the live document and carries no origin input', async () => {
  const current = backgroundFixture();
  const { page, received } = current.connect();
  page.onMessage.emit({ protocol: 4, type: 'authorize', requestId: 1, operation: 'scan' });
  await settle();
  await settle();
  const approved = received.find(message => message.type === 'response');
  assert.equal(approved.ok, true);
  const target = await current.send({ protocol: 4, type: 'popup-target', tabId: 1 }, current.popup);
  assert.deepEqual([target.ok, target.documentEpoch], [true, approved.documentEpoch]);
  assert.equal((await current.send({ protocol: 4, type: 'popup-target', tabId: 1 }, current.ui)).reason, 'invalid-ui-sender');
  assert.equal((await current.send({ protocol: 4, type: 'popup-target', tabId: 2 }, current.popup)).ok, false);
});

test('page ports reject old names, forged senders and malformed or concurrent requests', async () => {
  const current = backgroundFixture();
  assert.equal(current.connect('ifakerx-page-v2').page.closed, 1);
  assert.equal(current.connect('ifakerx-page-v4', { frameId: 2 }).page.closed, 1);
  assert.equal(current.connect('ifakerx-page-v4', { id: 'other' }).page.closed, 1);
  for (const message of [{ protocol: 2, type: 'authorize', requestId: 1, operation: 'scan' }, { protocol: 4, type: 'authorize', requestId: 0, operation: 'scan' },
    { protocol: 4, type: 'authorize', requestId: 1, operation: 'scan', extra: true }, { protocol: 4, type: 'authorize', requestId: 1 },
    { protocol: 4, type: 'address', requestId: 1, operation: 'scan' }, { protocol: 4, type: 'delete', requestId: 1 },
    { protocol: 4, type: 'name', requestId: 1 }, { protocol: 4, type: 'name', requestId: 1, nameStyle: 'any', usernameSeparator: '_' },
    { protocol: 4, type: ['name'], requestId: 1, nameStyle: 'any' }]) {
    const { page, received } = current.connect();
    page.onMessage.emit(message);
    await settle();
    assert.equal(received.filter(item => item.type === 'stop').length, 1, JSON.stringify(message));
    assert.equal(received.some(item => item.type === 'response'), false);
  }
});

test('stop acknowledgements are matched by identifier and the port is closed only after the matching one', async () => {
  const current = backgroundFixture();
  const { page, received } = current.connect();
  const { revision } = await current.send({ protocol: 4, type: 'ui-state' });
  const saved = current.send({ protocol: 4, type: 'ui-change', command: { type: 'exclude-add', origin, expectedRevision: revision } });
  await settle();
  const stop = received.find(message => message.type === 'stop');
  assert.equal(stop.protocol, 4);
  page.onMessage.emit({ protocol: 4, type: 'stop-ack', stopId: 'not-the-stop' });
  assert.equal(page.closed, 0);
  page.onMessage.emit({ protocol: 4, type: 'stop-ack', stopId: stop.stopId });
  const result = await saved;
  assert.deepEqual(result.stop, { acknowledged: 1, reloadNeeded: 0 });
  assert.equal(page.closed, 1);
  const extra = current.connect();
  extra.page.onMessage.emit({ protocol: 4, type: 'stop-ack', stopId: 'unexpected', extra: true });
  assert.equal(extra.received.filter(message => message.type === 'stop').length, 1);
});

test('the injected stop timeout reaches the authority and a disconnected port settles as reload-needed', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const current = backgroundFixture({ extra: { stopTimeoutMs: 75 } });
  const silent = current.connect();
  const { revision } = await current.send({ protocol: 4, type: 'ui-state' });
  const saved = current.send({ protocol: 4, type: 'ui-change', command: { type: 'exclude-add', origin, expectedRevision: revision } });
  await settle();
  context.mock.timers.tick(74);
  context.mock.timers.tick(1);
  assert.deepEqual((await saved).stop, { acknowledged: 0, reloadNeeded: 1 });
  assert.equal(silent.page.closed, 1);
});

test('background installs lifecycle reconciliation, storage, permission and tab listeners', async () => {
  const current = backgroundFixture();
  const { page } = current.connect();
  assert.equal(current.listeners.storage.size, 1);
  assert.equal(current.listeners.removed.size, 1);
  assert.equal(current.listeners.updated.size, 1);
  assert.equal(current.listeners.tabRemoved.size, 1);
  assert.equal(current.runtime.onStartup.size, 1);
  page.onMessage.emit({ protocol: 4, type: 'authorize', requestId: 1, operation: 'scan' });
  await settle();
  await settle();
  current.listeners.tabRemoved.emit(1);
  const target = await current.send({ protocol: 4, type: 'popup-target', tabId: 1 }, current.popup);
  assert.equal(target.ok, false);
  const second = backgroundFixture();
  const connected = second.connect();
  connected.page.onDisconnect.emit();
  assert.equal((await second.send({ protocol: 4, type: 'popup-target', tabId: 1 }, second.popup)).ok, false);
});
