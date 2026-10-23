import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { nativeModule, background, sessionModule, UUID, origin, production, POLICY_KEY, LEGACY_KEY, R1, R2, confirmed, settle, okReply, env } from './helpers/native-settings-env.js';

test('native source module exists and sends the exact protocol 1 get-settings request', async () => {
  assert.equal(typeof nativeModule.createNativeSettings, 'function');
  const { browserApi, calls } = env({ native: r => okReply(r) });
  const source = nativeModule.createNativeSettings({ browserApi, profile: production });
  const result = await source.read();
  assert.deepEqual(Object.keys(calls[0]).sort(), ['operation', 'protocol', 'requestId']);
  assert.equal(calls[0].protocol, 1);
  assert.equal(calls[0].operation, 'get-settings');
  assert.match(calls[0].requestId, UUID);
  assert.deepEqual(result, { state: 'ok', settings: confirmed(), nativeRevision: R1 });
});

test('native source fails closed with a typed disabled state for every bad reply', async () => {
  const good = r => okReply(r);
  const mutate = fn => r => fn(structuredClone(good(r)), r);
  const replies = {
    rejected: () => { throw new Error('boom'); },
    nullReply: () => null,
    wrongId: mutate(x => ({ ...x, requestId: '33333333-3333-4333-8333-333333333333' })),
    wrongProtocol: mutate(x => ({ ...x, protocol: 2 })),
    extraKey: mutate(x => ({ ...x, debug: true })),
    extraSnapshotKey: mutate(x => { x.snapshot.extra = 1; return x; }),
    badRevision: mutate(x => { x.snapshot.revision = 'not-a-uuid'; return x; }),
    badSchema: mutate(x => { x.snapshot.schemaVersion = 2; return x; }),
    badPolicy: mutate(x => { x.snapshot.policy.version = 4; return x; }),
    autoWithoutConsent: mutate(x => { x.snapshot.policy.siteOverrides = [{ origin, trigger: 'focus', mode: 'auto', autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any' }]; return x; }),
    httpOrigin: mutate(x => { x.snapshot.policy.excludedOrigins = ['http://example.org']; return x; }),
    errorCode: r => ({ protocol: 1, requestId: r.requestId, error: 'native-settings-absent' }),
    freeFormError: r => ({ protocol: 1, requestId: r.requestId, error: 'disk /private/path failed' }),
  };
  for (const [name, native] of Object.entries(replies)) {
    const { browserApi } = env({ native });
    const result = await nativeModule.createNativeSettings({ browserApi, profile: production }).read();
    assert.notEqual(result.state, 'ok', name);
    assert.equal(result.settings, null, name);
    assert.equal(result.nativeRevision ?? null, null, name);
  }
  const missing = env({});
  const result = await nativeModule.createNativeSettings({ browserApi: missing.browserApi, profile: production }).read();
  assert.notEqual(result.state, 'ok');
});

test('native timeout is 2000ms and a late reply never revives the request', async context => {
  mock.timers.enable({ apis: ['setTimeout'] });
  context.after(() => mock.timers.reset());
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let sent;
  const { browserApi } = env({ native: async request => { sent = request; await gate; return okReply(request); } });
  const source = nativeModule.createNativeSettings({ browserApi, profile: production });
  let settled = false;
  const pending = source.read().then(value => { settled = true; return value; });
  await settle();
  mock.timers.tick(1999);
  await settle();
  assert.equal(settled, false);
  mock.timers.tick(1);
  const result = await pending;
  assert.equal(result.state, 'native-timeout');
  assert.equal(result.settings, null);
  release();
  await settle();
  assert.match(sent.requestId, UUID);
  const again = nativeModule.createNativeSettings({ browserApi: env({ native: () => ({ protocol: 1, requestId: sent.requestId, snapshot: okReply(sent).snapshot }) }).browserApi, profile: production });
  assert.notEqual((await again.read()).state, 'ok', 'a reply carrying an old request id is never accepted');
});

test('reordered concurrent replies are matched by request id, not arrival order', async () => {
  const releases = [];
  const { browserApi } = env({ native: (request, index) => new Promise(resolve => {
    releases.push(() => resolve(okReply(request, confirmed({ excludedOrigins: [`https://site${index}.example.org`] }), index === 1 ? R1 : R2)));
  }) });
  const source = nativeModule.createNativeSettings({ browserApi, profile: production });
  const first = source.read();
  const second = source.read();
  await settle();
  releases[1](); releases[0]();
  const [a, b] = await Promise.all([first, second]);
  assert.deepEqual(a.settings.excludedOrigins, ['https://site1.example.org']);
  assert.equal(a.nativeRevision, R1);
  assert.deepEqual(b.settings.excludedOrigins, ['https://site2.example.org']);
  assert.equal(b.nativeRevision, R2);
});

test('production authorization uses native only: no storage policy read, no fallback on failure', async () => {
  const stored = { [POLICY_KEY]: confirmed(), [LEGACY_KEY]: { version: 2, sites: [] } };
  const ok = env({ native: r => r.operation === 'get-settings' ? okReply(r) : { protocol: 1, requestId: r.requestId, error: 'native-busy' }, stored });
  const page = ok.port();
  const context = ok.authority.bindDocument(page);
  assert.ok(context);
  const allowed = await ok.authority.authorize(context, 'scan');
  assert.equal(allowed.ok, true);
  assert.equal(JSON.stringify(allowed).includes(R1), false, 'native revision never reaches content scripts');
  for (const keys of ok.reads) assert.equal([].concat(keys ?? []).includes(POLICY_KEY), false, 'policy key is never read in production');

  for (const native of [() => { throw new Error('down'); }, r => ({ protocol: 1, requestId: r.requestId, error: 'native-unavailable' }),
    r => ({ protocol: 1, requestId: r.requestId, error: 'native-settings-absent' }), undefined]) {
    const failing = env({ native, stored });
    const bound = failing.authority.bindDocument(failing.port());
    const denied = await failing.authority.authorize(bound, 'scan');
    assert.equal(denied.ok, false);
    assert.equal(failing.authority.getAddress ? await failing.authority.getAddress(bound).then(() => 'allowed', () => 'denied') : 'denied', 'denied');
  }
});

test('production never mutates policy and a native exclusion wins over a confirmed legacy policy', async () => {
  const excluded = env({ native: r => okReply(r, confirmed({ excludedOrigins: [origin] })),
    stored: { [POLICY_KEY]: confirmed() } });
  const context = excluded.authority.bindDocument(excluded.port());
  const result = await excluded.authority.authorize(context, 'scan');
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'site-excluded');
  const ui = { id: 'unit', url: excluded.browserApi.runtime.getURL('options.html') };
  for (const type of ['confirm-scope', 'reset', 'exclude-add', 'exclude-remove', 'override-set', 'override-remove']) {
    await assert.rejects(excluded.authority.changePolicy({ type, expectedRevision: (await excluded.authority.getState()).revision }, ui), undefined, type);
  }
});

test('a changed native revision invalidates live documents and is re-checked every authorization', async () => {
  let revision = R1;
  const { browserApi, authority, port } = env({ native: r => okReply(r, confirmed(), revision) });
  const page = port();
  const context = authority.bindDocument(page);
  assert.equal((await authority.authorize(context, 'scan')).ok, true);
  revision = R2;
  const denied = await authority.authorize(context, 'fill');
  assert.equal(denied.ok, false);
  await settle();
  assert.ok(page.messages.some(m => m.type === 'stop' && m.protocol === 4), 'stop is sent over protocol 4');
  const fresh = authority.bindDocument(port());
  assert.equal((await authority.authorize(fresh, 'scan')).ok, true, 'a new document may re-authorize under the new revision');
  assert.equal(browserApi.runtime.id, 'unit');
});

test('a native read that fails mid-request never resumes after the document changed', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let hold = false;
  const { authority, port } = env({ native: async request => { if (hold) await gate; return okReply(request); } });
  const context = authority.bindDocument(port());
  assert.equal((await authority.authorize(context, 'scan')).ok, true);
  hold = true;
  const pending = authority.authorize(context, 'fill');
  await settle();
  void authority.invalidateDocument(context);
  release();
  assert.equal((await pending).ok, false);
});

test('document protocol 4: v3 ports and v3 messages are rejected, v4 is accepted', async () => {
  const { authority, port } = env({ native: r => okReply(r) });
  assert.equal(authority.bindDocument(port('ifakerx-page-v3')), null);
  assert.ok(authority.bindDocument(port('ifakerx-page-v4')));

  const names = [];
  const posted = [];
  const fake = { onMessage: { addListener() {}, removeListener() {} }, onDisconnect: { addListener() {}, removeListener() {} },
    postMessage: m => posted.push(m), disconnect() {} };
  sessionModule.createPageSession({ browserApi: { runtime: { connect: ({ name }) => { names.push(name); return fake; } } }, location: new URL(origin + '/signup') })
    .authorize('scan');
  await settle();
  assert.deepEqual(names, ['ifakerx-page-v4']);
  assert.equal(posted[0].protocol, 4);

  const handlers = [];
  const runtime = { id: 'unit', getURL: n => 'safari-web-extension://unit/' + n, onConnect: { addListener: h => handlers.push(h) },
    onMessage: { addListener: h => handlers.push(h) } };
  background.installBackground({ browserApi: { ...env({ native: r => okReply(r) }).browserApi, runtime: { ...runtime, sendNativeMessage: async r => okReply(r) } }, profile: production });
  const onMessage = handlers[1];
  const sender = { id: 'unit', url: runtime.getURL('popup.html') };
  assert.equal((await onMessage({ protocol: 3, type: 'ui-state' }, sender)).ok, false);
  assert.equal((await onMessage({ protocol: 4, type: 'ui-state' }, sender)).ok, true);
});
