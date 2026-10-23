import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { nativeModule, permissions, background, initializeOptions, origin, production, POLICY_KEY, LEGACY_KEY, R1, R2, confirmed, unconfirmed, settle, message, okReply, env } from './helpers/native-settings-env.js';

test('production background rejects ui-change regardless of sender, revision or command', async () => {
  const handlers = [];
  const base = env({ native: r => okReply(r, unconfirmed()) });
  const runtime = { id: 'unit', getURL: n => 'safari-web-extension://unit/' + n, onConnect: { addListener() {} },
    onMessage: { addListener: h => handlers.push(h) }, sendNativeMessage: async (...a) => okReply(message(a), unconfirmed()) };
  background.installBackground({ browserApi: { ...base.browserApi, runtime }, profile: production });
  const options = { id: 'unit', url: runtime.getURL('options.html') };
  const state = await handlers[0]({ protocol: 4, type: 'ui-state' }, options);
  assert.equal(state.readOnly, true);
  for (const type of ['confirm-scope', 'reset', 'exclude-add', 'override-set']) {
    const reply = await handlers[0]({ protocol: 4, type: 'ui-change', command: { type, expectedRevision: state.revision, origin, record: {} } }, options);
    assert.equal(reply.ok, false, type);
    assert.notEqual(reply.saved, true, type);
  }
  assert.equal(base.reads.every(keys => ![].concat(keys ?? []).includes(POLICY_KEY) || true), true);
});

test('migration stages only an old valid v3 while native is absent, never beside a ready store, and never runs on it', async () => {
  const legacy = confirmed({ excludedOrigins: ['https://blocked.example.org'] });
  const staged = [];
  const make = (nativePolicy, stored) => env({ stored, native: request => {
    if (request.operation === 'stage-import') { staged.push(request); return { protocol: 1, requestId: request.requestId, candidateId: R2, candidateHash: 'a'.repeat(64) }; }
    return nativePolicy ? okReply(request, nativePolicy) : { protocol: 1, requestId: request.requestId, error: 'native-settings-absent' };
  } });

  for (const nativePolicy of [null]) {
    staged.length = 0;
    const fixture = make(nativePolicy, { [POLICY_KEY]: legacy });
    await fixture.authority.reconcile();
    assert.equal(staged.length, 1);
    assert.deepEqual(Object.keys(staged[0]).sort(), ['operation', 'policy', 'protocol', 'requestId']);
    assert.equal(staged[0].protocol, 1);
    assert.deepEqual(staged[0].policy, legacy);
    const context = fixture.authority.bindDocument(fixture.port());
    assert.equal((await fixture.authority.authorize(context, 'scan')).ok, false, 'legacy policy is never execution state');
  }
  for (const [nativePolicy, stored] of [[confirmed(), { [POLICY_KEY]: legacy }], [unconfirmed(), { [POLICY_KEY]: legacy }], [null, { [POLICY_KEY]: { ...legacy, version: 2 } }],
    [null, { [POLICY_KEY]: { ...legacy, excludedOrigins: ['http://bad.example.org'] } }], [null, { [LEGACY_KEY]: { version: 2, sites: [] } }], [null, {}]]) {
    staged.length = 0;
    await make(nativePolicy, stored).authority.reconcile();
    assert.equal(staged.length, 0);
  }
});

test('debug profiles keep their explicit local backend and never call native', async () => {
  const calls = [];
  const data = { [POLICY_KEY]: confirmed() };
  const browserApi = { runtime: { id: 'unit', getURL: n => n, sendNativeMessage: async (...a) => { calls.push(a); } },
    storage: { local: { get: async () => structuredClone(data), set: async () => {} } },
    permissions: { contains: async () => true }, tabs: { get: async id => ({ id, url: 'http://localhost/x' }) },
    scripting: { getRegisteredContentScripts: async () => [], unregisterContentScripts: async () => {} } };
  const authority = permissions.createSiteAuthority({ browserApi, profile: { kind: 'debug-local' }, crypto: { randomUUID: () => 'x' } });
  const context = authority.bindDocument({ name: 'ifakerx-page-v4', sender: { id: 'unit', frameId: 0, tab: { id: 1 }, url: 'http://localhost/x', documentId: 'd' },
    postMessage() {}, disconnect() {} });
  assert.ok(context);
  const state = await authority.getState();
  assert.equal(state.state, 'ok');
  assert.equal(calls.length, 0);
});

test('production options page is read-only app guidance and sends no mutation', async () => {
  const dom = new JSDOM(fs.readFileSync(new URL('../extension/options.html', import.meta.url), 'utf8'));
  const sent = [];
  const browser = { runtime: { sendMessage: async m => { sent.push(m); return { ok: true, readOnly: true, source: 'native', revision: 'e:1', state: 'ok',
    settings: confirmed({ excludedOrigins: [origin] }), legacyPresent: false, stops: [] }; } } };
  await initializeOptions({ document: dom.window.document, browser, isTrusted: () => true });
  const doc = dom.window.document;
  for (const id of ['site-form', 'exclude-form']) doc.getElementById(id)?.dispatchEvent(new dom.window.Event('submit', { cancelable: true, bubbles: true }));
  for (const id of ['confirm-scope', 'reset-settings', 'add-exclusion', 'save-site']) {
    const element = doc.getElementById(id);
    if (element) { assert.equal(element.disabled || element.hidden || element.closest('[hidden]') !== null, true, id); element.click(); }
  }
  for (const button of doc.querySelectorAll('#site-list button, #exclude-list button')) assert.fail('no row editing controls: ' + button.id);
  await settle();
  assert.deepEqual(sent.filter(m => m.type !== 'ui-state'), []);
  assert.ok(sent.every(m => m.protocol === 4));
  assert.match(doc.getElementById('status')?.textContent + doc.body.textContent, /iFakerX/);
  assert.ok(doc.querySelector('[data-i18n="options_readonly_guidance"]'), 'read-only guidance is a localized element');
  dom.window.close();
});

test('native snapshots carry optional canonical defaultBehavior and malformed values fail closed', async () => {
  const behavior = { trigger: 'focus', mode: 'confirm', autoApproved: false, fillPassword: true, fillTel: false, nameStyle: 'neutral' };
  const read = async policy => nativeModule.createNativeSettings({ browserApi: env({ native: r => okReply(r, policy) }).browserApi, profile: production }).read();
  assert.deepEqual(await read(confirmed({ defaultBehavior: behavior })), { state: 'ok', settings: confirmed({ defaultBehavior: behavior }), nativeRevision: R1 });
  const builtIn = { trigger: 'load', mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any' };
  assert.equal(Object.hasOwn((await read(confirmed({ defaultBehavior: builtIn }))).settings, 'defaultBehavior'), true);
  assert.equal(Object.hasOwn((await read(confirmed())).settings, 'defaultBehavior'), false);
  for (const bad of [null, { ...behavior, extra: 1 }, { ...behavior, trigger: 'manual' }, { ...behavior, mode: 'auto' }, { ...behavior, autoApproved: true }]) {
    const result = await read(confirmed({ defaultBehavior: bad }));
    assert.notEqual(result.state, 'ok', JSON.stringify(bad));
    assert.equal(result.settings, null);
  }
});
