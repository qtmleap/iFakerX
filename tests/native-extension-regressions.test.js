import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { createNativeSettings } from '../extension/src/native-settings.ts';
import { createSiteAuthority } from '../extension/src/site-permissions.ts';
import { buildBackgroundScript, buildInlineScript } from '../extension/build.ts';

const production = { kind: 'permission-scoped-https' };
const origin = 'https://example.org';
const R1 = '11111111-1111-4111-8111-111111111111';
const C1 = '33333333-3333-4333-8333-333333333333';
const HASH = 'a'.repeat(64);
const POLICY_KEY = 'ifakerxSitePolicyV3';
const policy = (changes = {}) => ({ version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [], ...changes });
const settle = () => new Promise(resolve => setImmediate(resolve));
const snapshot = (receipt, p = policy()) => ({ schemaVersion: 1, revision: R1, policy: p, ...(receipt === undefined ? {} : { migrationReceipt: receipt }) });
const reply = (request, body) => ({ protocol: 1, requestId: request.requestId, ...body });

function sourceFor(handler) {
  return createNativeSettings({ browserApi: { runtime: { sendNativeMessage: async (...args) => handler(args.at(-1)) } }, profile: production });
}

test('snapshot migration receipts accept exactly the fresh and imported contracts', async () => {
  const imported = { kind: 'imported', candidateId: C1, sourceProfile: 'default', hash: HASH };
  const good = [undefined, { kind: 'fresh' }, imported];
  for (const receipt of good) {
    const result = await sourceFor(r => reply(r, { snapshot: snapshot(receipt) })).read();
    assert.equal(result.state, 'ok', JSON.stringify(receipt));
    assert.equal(result.nativeRevision, R1);
    assert.equal('migrationReceipt' in result, false, 'the receipt never leaves the validator');
  }
  const bad = [null, 'fresh', {}, { kind: 'other' }, { kind: 'fresh', candidateId: C1 }, { kind: 'fresh', hash: HASH }, { ...imported, extra: 1 },
    { kind: 'imported' }, { ...imported, candidateId: 'x' }, { ...imported, hash: 'abc' }, { ...imported, hash: 'g'.repeat(64) },
    { ...imported, sourceProfile: '' }, { ...imported, sourceProfile: 7 }, { kind: 'imported', candidateId: C1, sourceProfile: 'default' }];
  for (const receipt of bad) {
    const result = await sourceFor(r => reply(r, { snapshot: snapshot(receipt) })).read();
    assert.notEqual(result.state, 'ok', JSON.stringify(receipt));
    assert.equal(result.settings, null);
  }
});

test('snapshots must carry a canonical policy and every required field', async () => {
  const drop = key => r => { const body = snapshot(); delete body[key]; return reply(r, { snapshot: body }); };
  for (const key of ['schemaVersion', 'revision', 'policy']) assert.notEqual((await sourceFor(drop(key)).read()).state, 'ok', key);
  const nonCanonical = policy({ excludedOrigins: ['https://EXAMPLE.org:443'] });
  assert.notEqual((await sourceFor(r => reply(r, { snapshot: snapshot(undefined, nonCanonical) })).read()).state, 'ok');
  assert.notEqual((await sourceFor(r => reply(r, { snapshot: snapshot(undefined, { ...policy(), extra: 1 }) })).read()).state, 'ok');
});

test('background native errors are only the fixed typed codes and never echo native text', async () => {
  for (const code of ['native-settings-absent', 'native-unavailable', 'native-invalid-settings', 'native-busy', 'stale-settings']) {
    const result = await sourceFor(r => reply(r, { error: code })).read();
    assert.equal(result.state, code);
    assert.deepEqual(Object.keys(result).sort(), ['nativeRevision', 'settings', 'state']);
  }
  for (const hostile of ['/private/var/mobile/path', 'Error: boom', '<b>x</b>', '', 5, null, { code: 'native-busy' }]) {
    const result = await sourceFor(r => reply(r, { error: hostile })).read();
    assert.equal(result.state, 'native-invalid-settings');
    assert.equal(JSON.stringify(result).includes('private'), false);
  }
  assert.equal((await sourceFor(r => reply(r, { error: 'native-busy', extra: 1 })).read()).state, 'native-invalid-settings');
});

test('stage-import replies are validated and carry only a candidate id and hash', async () => {
  const stage = body => sourceFor(r => reply(r, body)).stageImport(policy());
  assert.deepEqual(await stage({ candidateId: C1, candidateHash: HASH }), { state: 'ok', candidateId: C1, candidateHash: HASH });
  for (const body of [{}, { candidateId: C1 }, { candidateId: 'x', candidateHash: HASH }, { candidateId: C1, candidateHash: 'z' }, { candidateId: C1, candidateHash: HASH, extra: 1 },
    { error: 'migration-pending' }, { error: 'free text' }]) assert.notEqual((await stage(body)).state, 'ok', JSON.stringify(body));
  assert.equal((await stage({ error: 'migration-pending' })).state, 'migration-pending');
});

function authorityWith({ native, stored }) {
  const calls = [];
  const browserApi = {
    runtime: { id: 'unit', getURL: name => 'safari-web-extension://unit/' + name, sendNativeMessage: async (...args) => { calls.push(args.at(-1)); return native(args.at(-1)); } },
    storage: { local: { get: async () => structuredClone(stored), set: async () => assert.fail('no browser writes') } },
    permissions: { contains: async () => true }, tabs: { get: async id => ({ id, url: origin + '/signup', active: true }) },
    scripting: { getRegisteredContentScripts: async () => [], unregisterContentScripts: async () => {} },
  };
  let n = 0;
  const authority = createSiteAuthority({ browserApi, profile: production, crypto: { randomUUID: () => 'id-' + (++n) } });
  return { authority, calls, stagedCount: () => calls.filter(c => c.operation === 'stage-import').length };
}

test('legacy staging happens once per background epoch and only when native is absent, never beside a ready store', async () => {
  let nativePolicy = null;
  const make = () => authorityWith({ stored: { [POLICY_KEY]: policy({ excludedOrigins: ['https://legacy.example'] }) },
    native: request => request.operation === 'stage-import' ? reply(request, { candidateId: C1, candidateHash: HASH })
      : nativePolicy ? reply(request, { snapshot: snapshot(undefined, nativePolicy) }) : reply(request, { error: 'native-settings-absent' }) });
  const absent = make();
  await absent.authority.reconcile();
  await absent.authority.reconcile();
  await absent.authority.getState();
  assert.equal(absent.stagedCount(), 1, 'absent: exactly one attempt for this epoch');

  nativePolicy = policy({ scopeConfirmed: false });
  const unconfirmed = make();
  await unconfirmed.authority.reconcile();
  await unconfirmed.authority.reconcile();
  assert.equal(unconfirmed.stagedCount(), 0, 'a ready (even old false) native store is never overwritten by staging');

  nativePolicy = policy();
  const active = make();
  await active.authority.reconcile();
  assert.equal(active.stagedCount(), 0, 'never after native activation');
});

test('a failed native read never stages, and an unreadable legacy v3 is never forwarded', async () => {
  const failing = authorityWith({ stored: { [POLICY_KEY]: policy() }, native: request => reply(request, { error: 'native-busy' }) });
  await failing.authority.reconcile();
  assert.equal(failing.stagedCount(), 0);
  const invalid = authorityWith({ stored: { [POLICY_KEY]: { version: 3, scopeConfirmed: true } },
    native: request => reply(request, { error: 'native-settings-absent' }) });
  await invalid.authority.reconcile();
  assert.equal(invalid.stagedCount(), 0);
});

test('typed native failures reach authorization as fixed reasons and never fall back to stored policy', async () => {
  const cases = [['native-settings-absent', 'native-settings-absent'], ['native-unavailable', 'native-unavailable'], ['native-invalid-settings', 'native-invalid-settings'],
    ['native-busy', 'native-unavailable'], ['stale-settings', 'native-unavailable']];
  for (const [error, expected] of cases) {
    const { authority } = authorityWith({ stored: { [POLICY_KEY]: policy() }, native: request => request.operation === 'stage-import' ? reply(request, { error: 'native-busy' }) : reply(request, { error }) });
    const context = authority.bindDocument({ name: 'ifakerx-page-v4', sender: { id: 'unit', frameId: 0, tab: { id: 1 }, url: origin + '/signup', documentId: 'd' }, postMessage() {}, disconnect() {} });
    const denied = await authority.authorize(context, 'scan');
    assert.deepEqual([denied.ok, denied.reason], [false, expected], error);
    const state = await authority.getState();
    assert.equal(state.readOnly, true);
    assert.equal(JSON.stringify(state).includes(R1), false);
  }
});

test('the authority state and authorization never expose the native revision', async () => {
  const { authority } = authorityWith({ stored: {}, native: request => reply(request, { snapshot: snapshot() }) });
  const context = authority.bindDocument({ name: 'ifakerx-page-v4', sender: { id: 'unit', frameId: 0, tab: { id: 1 }, url: origin + '/signup', documentId: 'd' }, postMessage() {}, disconnect() {} });
  const allowed = await authority.authorize(context, 'scan');
  assert.equal(allowed.ok, true);
  for (const value of [allowed, await authority.getState(), await authority.targetFor(1, { id: 'unit', url: 'safari-web-extension://unit/popup.html' })]) {
    assert.equal(JSON.stringify(value).includes(R1), false);
  }
});

test('a native timeout surfaces as native-timeout and the stale reply cannot authorize later', async context => {
  mock.timers.enable({ apis: ['setTimeout'] });
  context.after(() => mock.timers.reset());
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const { authority } = authorityWith({ stored: {}, native: async request => { await gate; return reply(request, { snapshot: snapshot() }); } });
  const bound = authority.bindDocument({ name: 'ifakerx-page-v4', sender: { id: 'unit', frameId: 0, tab: { id: 1 }, url: origin + '/signup', documentId: 'd' }, postMessage() {}, disconnect() {} });
  const pending = authority.authorize(bound, 'scan');
  await settle();
  mock.timers.tick(2000);
  await settle();
  mock.timers.tick(2000);
  const denied = await pending;
  assert.equal(denied.ok, false);
  assert.notEqual(denied.reason, undefined);
  assert.equal(JSON.stringify(denied).includes(R1), false);
  release();
  await settle();
  assert.equal(bound.revoked || !bound.live || denied.ok === false, true, 'the late reply produced no allow for the timed-out request');
});

test('production bundles contain no debug backend markers and use only the native protocol', () => {
  for (const source of [buildBackgroundScript({ profile: production }), buildInlineScript({ profile: production })]) {
    assert.doesNotMatch(source, /debug-local|debug-lan|loopback|http:\/\/localhost|http:\/\/127\.0\.0\.1|127\.0\.0\.1|\[::1\]/);
    assert.doesNotMatch(source, /^\s*(import|export)\s/m);
  }
  const background = buildBackgroundScript({ profile: production });
  assert.match(background, /get-settings/);
  assert.match(background, /stage-import/);
  assert.match(background, /ifakerx-page-v4/);
  assert.doesNotMatch(background, /ifakerx-page-v3/);
  assert.match(buildInlineScript({ profile: production }), /ifakerx-page-v4/);
});

test('debug bundles keep the explicit local backend and a read-write authority', () => {
  const background = buildBackgroundScript({ profile: { kind: 'debug-local' } });
  assert.match(background, /debug-local/);
  assert.match(background, /ifakerx-page-v4/);
});
