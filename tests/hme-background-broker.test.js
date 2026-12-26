import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { webcrypto, createHash } from 'node:crypto';
import { defaultSettings } from '../extension/src/site-settings.ts';
import { ICLOUD, rig, install, connect, settleTo, ready } from './helpers/hme-background.js';

test('source and broker complete once with durable claims before MAIN writes', async () => {
  const r = rig(); await install(r);
  const source = connect(r);
  const el = await source.call('eligibility');
  assert.deepEqual([el.ok, el.role, el.revision], [true, 'source', r.prefs.revision]);
  const begin = await source.call('begin');
  assert.equal(begin.phase, 'pending'); assert.match(begin.token, /^[0-9a-f-]{36}$/);
  const broker = connect(r, { tab: 9, url: ICLOUD });
  const be = await broker.call('eligibility');
  assert.deepEqual([be.role, be.origin, be.expiresAt], ['broker', 'https://signup.example.org', begin.expiresAt]);
  assert.ok(Number.isSafeInteger(begin.expiresAt) && begin.expiresAt > Date.now());
  assert.equal((await broker.call('poll')).phase, 'pending');
  assert.ok(!r.log.some(x => x.startsWith('main:')), 'no MAIN before confirmation');
  await broker.call('begin');
  assert.equal((await settleTo(broker, ['needs-creation'])).phase, 'needs-creation');
  assert.ok(!r.log.some(x => /^(claim|main:(generate|reserve))/.test(x)));
  assert.equal((await broker.call('approve-create')).phase, 'pending');
  const state = await settleTo(broker, ['ready']);
  assert.deepEqual(Object.keys(state).sort(), ['ok', 'phase', 'protocol', 'requestId', 'type']);
  const order = r.log.filter(x => /^(claim|main:(generate|reserve)|record|confirmed)/.test(x));
  assert.deepEqual(order, ['claim:generate', 'main:generate', 'record', 'claim:reserve', 'main:reserve', 'confirmed']);
  assert.equal(r.log.filter(x => x === 'main:generate' || x === 'main:reserve').length, 2);
  assert.ok(r.log.indexOf('confirmed') < r.log.indexOf('update:5'));
  assert.equal((await source.call('poll', { token: begin.token })).phase, 'ready');
  const fill = await source.call('fresh-fill', { token: begin.token });
  assert.deepEqual([fill.ok, fill.alias, fill.documentEpoch], [true, 'x@icloud.com', el.documentEpoch]);
  assert.equal((await source.call('fresh-fill', { token: begin.token })).ok, false);
});

test('HME OFF denies every request with no native write or tab', async () => {
  const r = rig({ enabled: false }); await install(r);
  const source = connect(r);
  assert.equal((await source.call('eligibility')).ok, false);
  assert.equal((await source.call('begin')).ok, false);
  assert.deepEqual(r.log, []);
});

test('strict keys, unknown types and token rules close the port without work', async () => {
  const r = rig(); await install(r);
  for (const bad of [{ protocol: 1, type: 'eligibility', requestId: 1, origin: 'https://x.org' }, { protocol: 1, type: 'begin', requestId: 0 },
    { protocol: 2, type: 'begin', requestId: 1 }, { protocol: 1, type: 'other', requestId: 1 }, { protocol: 1, type: 'poll', requestId: 1 }, { protocol: 1, type: 'begin', requestId: 1, token: crypto.randomUUID() }]) {
    const port = connect(r); await port.raw(bad); assert.equal(port.closed, true);
  }
  assert.deepEqual(r.log, []);
  const source = connect(r); await source.call('begin');
  assert.equal((await source.call('poll', { token: crypto.randomUUID() })).ok, false);
  const broker = connect(r, { tab: 9, url: ICLOUD });
  await broker.raw({ protocol: 1, type: 'poll', requestId: 1, token: crypto.randomUUID() });
  assert.equal(broker.closed, true);
});

test('failures before any claim: profile, revision, permission, exclusion, incognito', async () => {
  for (const [mutate, step] of [
    [r => { r.prefs.revision = crypto.randomUUID(); }, 'broker'],
    [r => { r.browserApi.permissions.contains = async () => false; }, 'broker'],
    [r => { r.tabs.get(5).incognito = true; }, 'broker'],
    [r => { r.nativeSettings.read = async () => ({ state: 'ok', settings: { ...defaultSettings(), excludedOrigins: ['https://signup.example.org'] } }); }, 'broker']
  ]) {
    const r = rig(); await install(r);
    const source = connect(r); await source.call('begin');
    const broker = connect(r, { tab: 9, url: ICLOUD });
    mutate(r);
    assert.equal((await broker.call('begin')).ok, false);
    assert.equal((await broker.call('poll')).ok, false);
    assert.ok(!r.log.some(x => x.startsWith('claim') || x.startsWith('main:')), step);
  }
  const r = rig(); await install(r);
  const source = connect(r); await source.call('begin');
  r.nativeClient.readPreferences = async () => ({ context: { profileId: crypto.randomUUID() }, preferences: { ...r.prefs }, siteRules: { schemaVersion: 1, revision: crypto.randomUUID(), excludedOrigins: [] } });
  const broker = connect(r, { tab: 9, url: ICLOUD });
  assert.equal((await broker.call('begin')).ok, false);
  assert.ok(!r.log.some(x => x.startsWith('claim')));
});

test('failed claim never dispatches MAIN; unknown outcome marks uncertain and is not resent', async () => {
  let r = rig({ claimFails: 'generate' }); await install(r);
  let { broker } = await ready(r).catch(() => ({}));
  assert.ok(!r.log.includes('main:generate'));
  r = rig({ mainFails: 'reserve' }); await install(r);
  await ready(r);
  assert.equal(r.log.filter(x => x === 'main:reserve').length, 1);
  assert.ok(r.log.includes('uncertain:reserve'));
  assert.ok(!r.log.includes('confirmed'));
});

test('cancel and source disconnect abort the job; duplicate begin does not create a second tab', async () => {
  const r = rig(); await install(r);
  const source = connect(r); const first = await source.call('begin'); const again = await source.call('begin');
  assert.equal(first.token, again.token); assert.equal(r.log.filter(x => x === 'create').length, 1);
  const broker = connect(r, { tab: 9, url: ICLOUD }); await broker.call('begin');
  source.drop();
  assert.equal((await broker.call('poll')).ok, false);
  assert.ok(!r.log.some(x => x.startsWith('claim')));
  const r2 = rig(); await install(r2);
  const s2 = connect(r2); const b = await s2.call('begin');
  assert.equal((await s2.call('cancel', { token: b.token })).phase, 'failed');
  assert.equal((await s2.call('poll', { token: b.token })).ok, false);
});

test('reload source loses token; fresh context with the token resumes', async () => {
  const r = rig(); await install(r);
  const source = connect(r); const { token } = await source.call('begin');
  const reconnect = connect(r);
  assert.equal((await reconnect.call('poll', { token: crypto.randomUUID() })).ok, false);
  assert.equal((await reconnect.call('poll', { token })).phase, 'pending');
});

test('broker race holds iCloud core ports, closes owned, forwards others, closes unknown', async () => {
  const r = rig({ hold: true }); await install(r);
  const source = connect(r);
  const pending = (source.raw({ protocol: 1, type: 'begin', requestId: 1 }), new Promise(x => setTimeout(x, 40)));
  await new Promise(x => setTimeout(x, 5));
  const owned = connect(r, { name: 'ifakerx-page-v4', tab: 9, url: ICLOUD });
  const other = connect(r, { name: 'ifakerx-page-v4', tab: 12, url: ICLOUD });
  assert.deepEqual(r.standard, []);
  await pending; await new Promise(x => setTimeout(x, 5));
  assert.equal(owned.closed, true); assert.equal(r.standard.length, 1); assert.equal(r.standard[0].sender, other.sender);
  const plain = connect(r, { name: 'ifakerx-page-v4', tab: 5 });
  assert.ok(r.standard.includes(plain));
  assert.equal(connect(r, { name: 'mystery' }).closed, true);
  assert.ok(!r.standard.some(p => p.name === 'ifakerx-hme-v1'));
  const unknownHme = connect(r, { tab: 12, url: ICLOUD });
  assert.equal(unknownHme.closed, true);
});

test('preference change during a durable claim consumes the claim but sends no Apple write', async () => {
  const run = rig();
  const original = run.nativeClient.claim;
  run.nativeClient.claim = async (...args) => { const reply = await original(...args); run.prefs.enabled = false; return reply; };
  await install(run);
  const source = connect(run);
  await source.call('begin');
  const broker = connect(run, { tab: 9, url: ICLOUD });
  await broker.call('begin');
  await settleTo(broker, ['needs-creation']);
  await broker.call('approve-create');
  for (let index = 0; index < 15; index++) await broker.call('poll');
  assert.equal(run.log.filter(value => value === 'claim:generate').length, 1);
  assert.equal(run.log.filter(value => value === 'main:generate').length, 0);
});

test('returning to the source does not invalidate the completed alias before fresh binding', async () => {
  const run = rig();
  await install(run);
  const source = connect(run);
  const { token } = await source.call('begin');
  const broker = connect(run, { tab: 9, url: ICLOUD });
  await broker.call('begin');
  run.browserApi.tabs.update = async () => { source.drop(); broker.drop(); };
  await settleTo(broker, ['needs-creation']);
  await broker.call('approve-create');
  await settleTo(broker, ['ready', 'failed']);
  const returned = connect(run);
  assert.equal((await returned.call('poll', { token })).phase, 'ready');
  assert.equal((await returned.call('fresh-fill', { token })).alias, 'x@icloud.com');
});

test('alias delivery re-reads the confirmed native operation and rejects a changed journal', async () => {
  const run = rig(); await install(run);
  const { source, token } = await ready(run);
  await source.call('poll', { token });
  const original = run.nativeClient.readOperation;
  run.nativeClient.readOperation = async () => { const reply = await original(); reply.operation.phase = 'needs-manual-review'; return reply; };
  const result = await source.call('fresh-fill', { token });
  assert.equal(result.ok, false);
  assert.equal(Object.hasOwn(result, 'alias'), false);
  assert.equal(run.log.filter(value => value === 'read-operation').length, 1);
});

test('background drives the real serialized MAIN job through generate, reserve, verify and delivery', async () => {
  const run = rig();
  const requests = [], timers = new Set();
  const endpoint = 'https://p12-maildomainws.icloud.com';
  const address = 'sample@icloud.com';
  let reserved;
  const context = vm.createContext({ URL, TextEncoder, Uint8Array, crypto: webcrypto, AbortSignal,
    location: { origin: 'https://www.icloud.com' }, document: { visibilityState: 'visible' },
    setTimeout: (callback, delay) => { const timer = setTimeout(callback, delay); timer.unref(); timers.add(timer); return timer; }, clearTimeout,
    fetch: async (url, options) => {
      requests.push(new URL(url).pathname);
      let data;
      if (url.endsWith('/validate')) data = { webservices: { premiummailsettings: { status: 'active', url: endpoint + '/' } } };
      else if (url.endsWith('/list')) data = { success: true, result: { hmeEmails: reserved ? [reserved] : [] } };
      else if (url.endsWith('/generate')) data = { success: true, result: { hme: address } };
      else {
        const body = JSON.parse(options.body);
        reserved = { hme: body.hme, label: body.label, isActive: true };
        data = { success: true, result: { hme: reserved } };
      }
      return { ok: true, redirected: false, type: 'cors', url, json: async () => data };
    },
  });
  context.top = context; context.self = context;
  run.browserApi.scripting.executeScript = async ({ func, args }) => [{ frameId: 0, result: vm.runInContext(`(${func.toString()})`, context)(...args) }];
  try {
    await install(run);
    const { source, token } = await ready(run);
    assert.equal((await source.call('poll', { token })).phase, 'ready');
    assert.equal((await source.call('fresh-fill', { token })).alias, address);
    assert.equal(requests.filter(value => value.endsWith('/generate')).length, 1);
    assert.equal(requests.filter(value => value.endsWith('/reserve')).length, 1);
    assert.equal(requests.filter(value => value.endsWith('/list')).length, 2);
    assert.equal(run.operation().phase, 'confirmed');
  } finally { for (const timer of timers) clearTimeout(timer); }
});

test('cancel while a native claim is pending never dispatches its consumed permit', async () => {
  const run = rig();
  let release, claimed;
  const original = run.nativeClient.claim;
  run.nativeClient.claim = async (...args) => { claimed = await original(...args); return new Promise(resolve => { release = () => resolve(claimed); }); };
  await install(run);
  const source = connect(run); const { token } = await source.call('begin');
  const broker = connect(run, { tab: 9, url: ICLOUD }); await broker.call('begin');
  await settleTo(broker, ['needs-creation']);
  await broker.call('approve-create');
  const pending = settleTo(broker, ['ready', 'failed']);
  while (!release) await new Promise(resolve => setImmediate(resolve));
  await source.call('cancel', { token });
  release(); await pending;
  assert.equal(run.log.filter(value => value === 'main:generate').length, 0);
});

test('native success in the wrong journal phase does not authorize an Apple write', async () => {
  const run = rig();
  const original = run.nativeClient.claim;
  run.nativeClient.claim = async (...args) => { const reply = await original(...args); reply.operation.phase = 'prepared'; return reply; };
  await install(run);
  const source = connect(run); await source.call('begin');
  const broker = connect(run, { tab: 9, url: ICLOUD }); await broker.call('begin');
  await settleTo(broker, ['needs-creation']); await broker.call('approve-create');
  for (let index = 0; index < 12; index++) await broker.call('poll');
  assert.equal(run.log.filter(value => value === 'main:generate').length, 0);
});

test('RAM resume token is additionally bound to the browser-provided document identity', async () => {
  const run = rig(); await install(run);
  const { source, token } = await ready(run);
  source.drop();
  const reloaded = connect(run);
  reloaded.sender.documentId = 'new-document';
  const result = await reloaded.call('poll', { token });
  assert.equal(result.ok, false);
});

test('messages sent while an iCloud port is held are replayed only after ownership resolves', async () => {
  const r = rig({ hold: true }); await install(r);
  const source = connect(r);
  source.raw({ protocol: 1, type: 'begin', requestId: 1 });
  await new Promise(x => setTimeout(x, 5));
  const broker = connect(r, { tab: 9, url: ICLOUD });
  const other = connect(r, { name: 'ifakerx-page-v4', tab: 12, url: ICLOUD });
  const ownedCore = connect(r, { name: 'ifakerx-page-v4', tab: 9, url: ICLOUD });
  const gone = connect(r, { name: 'ifakerx-page-v4', tab: 13, url: ICLOUD });
  await broker.raw({ protocol: 1, type: 'eligibility', requestId: 1 });
  await other.raw({ protocol: 1, type: 'eligibility', requestId: 7 });
  await ownedCore.raw({ protocol: 1, type: 'eligibility', requestId: 8 });
  await gone.raw({ protocol: 1, type: 'eligibility', requestId: 9 });
  gone.drop();
  assert.deepEqual([broker.sent.length, r.coreMessages.length], [0, 0]);
  await new Promise(x => setTimeout(x, 80));
  assert.deepEqual([broker.sent[0]?.ok, broker.sent[0]?.role, broker.sent[0]?.requestId], [true, 'broker', 1]);
  assert.deepEqual(r.coreMessages.map(m => m.requestId), [7]);
  assert.equal(ownedCore.closed, true);
  assert.ok(!r.standard.includes(gone));
});

test('held eligibility is replayed without mutating a native event object', async () => {
  const r = rig({ hold: true }); await install(r);
  const source = connect(r);
  source.raw({ protocol: 1, type: 'begin', requestId: 1 });
  await new Promise(resolve => setTimeout(resolve, 5));
  const broker = connect(r, { tab: 9, url: ICLOUD, readOnlyEvents: true });
  await broker.raw({ protocol: 1, type: 'eligibility', requestId: 1 });
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.deepEqual([broker.sent[0]?.ok, broker.sent[0]?.role], [true, 'broker']);
  assert.equal(broker.closed, false);
});

test('held iCloud port message queue is bounded', async () => {
  const r = rig({ hold: true }); await install(r);
  const source = connect(r);
  source.raw({ protocol: 1, type: 'begin', requestId: 1 });
  await new Promise(x => setTimeout(x, 5));
  const flood = connect(r, { name: 'ifakerx-page-v4', tab: 12, url: ICLOUD });
  for (let i = 1; i <= 40; i++) await flood.raw({ protocol: 1, type: 'eligibility', requestId: i });
  assert.equal(flood.closed, true);
  await new Promise(x => setTimeout(x, 80));
  assert.deepEqual(r.coreMessages, []);
});

test('fresh-fill never delivers after expiry, broker removal or cancel during the delayed read', async () => {
  for (const mutate of ['expire', 'broker-removed', 'cancel']) {
    const run = rig(); await install(run);
    const { source, token } = await ready(run);
    await source.call('poll', { token });
    let release;
    const original = run.nativeClient.readOperation;
    run.nativeClient.readOperation = async () => { const reply = await original(); await new Promise(resolve => { release = resolve; }); return reply; };
    const real = Date.now;
    const pending = source.call('fresh-fill', { token });
    while (!release) await new Promise(resolve => setImmediate(resolve));
    if (mutate === 'expire') Date.now = () => real() + 130000;
    else if (mutate === 'cancel') await connect(run).call('cancel', { token });
    else for (const listener of run.removed) listener(9);
    try { release(); const result = await pending; assert.equal(result.ok, false, mutate); assert.equal(Object.hasOwn(result, 'alias'), false, mutate); } finally { Date.now = real; }
  }
});
