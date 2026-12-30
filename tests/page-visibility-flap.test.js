import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { buildInlineScript } from '../extension/build.ts';
import { installBackground } from '../extension/src/background.ts';
import { loadShippedName } from './helpers/name-reply.js';

// The page side is the production bundle of the real page-controller and page-session sources; the other end of its port
// is the real background and site authority, reading a native snapshot that each test can replace.
const ORIGIN = 'https://example.org';
const PAGE_URL = ORIGIN + '/signup';
const production = { kind: 'permission-scoped-https' };
const inlineScript = buildInlineScript({ profile: production });
const MARKUP = '<form><label>姓<input id="family" autocomplete="family-name"></label><input id="username" autocomplete="username"><input id="password" type="password" autocomplete="new-password"></form>';
const MANUAL = { origin: ORIGIN, trigger: 'manual', mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any' };
const FILLED_ONCE = [['visible', 'family'], ['visible', 'username']];
// Nothing in this stack waits on a timer, so one macrotask turn runs it until it is idle or held at a gate.
const idle = () => new Promise(resolve => setImmediate(resolve));

function channel() {
  const listeners = new Set();
  return { addListener: listener => listeners.add(listener), removeListener: listener => listeners.delete(listener),
    emit: (...args) => { for (const listener of [...listeners]) listener(...args); } };
}

async function connected(context, { visibility = 'visible', siteOverrides = [] } = {}) {
  const dom = new JSDOM(MARKUP, { url: PAGE_URL, runScripts: 'outside-only', pretendToBeVisual: true });
  context.after(() => dom.window.close());
  const { window } = dom;
  const { document } = window;
  if (document.readyState !== 'complete') await new Promise(resolve => window.addEventListener('load', resolve, { once: true }));
  let state = visibility;
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  const setVisibility = next => { state = next; document.dispatchEvent(new window.Event('visibilitychange')); };
  const inputs = [...document.querySelectorAll('input')];
  for (const control of inputs) control.getBoundingClientRect = () => ({ left: 10, top: 10, right: 180, bottom: 38, width: 170, height: 28 });
  const writes = [];
  const descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
  Object.defineProperty(window.HTMLInputElement.prototype, 'value', { ...descriptor,
    set(value) { writes.push([state, this.id]); descriptor.set.call(this, value); } });
  const confirms = [];
  window.confirm = () => { confirms.push(state); return true; };

  let published = 0;
  let snapshot;
  const publish = ({ excludedOrigins = [] } = {}) => {
    published += 1;
    snapshot = { schemaVersion: 1, revision: `${String(published).padStart(8, '0')}-1111-4111-8111-111111111111`,
      policy: { version: 3, scopeConfirmed: true, excludedOrigins, siteOverrides } };
  };
  publish();
  let gate = null;
  let tabReads = 0;
  const hold = () => {
    let open;
    gate = new Promise(resolve => { open = resolve; });
    return () => { gate = null; open(); };
  };

  const sent = [];
  const received = [];
  let portOpen = true;
  const page = { onMessage: channel(), onDisconnect: channel() };
  const worker = { name: 'ifakerx-page-v4', sender: { id: 'unit', frameId: 0, tab: { id: 1 }, url: PAGE_URL },
    onMessage: channel(), onDisconnect: channel() };
  const post = (target, log, message) => {
    if (!portOpen) throw new Error('port-closed');
    const copy = structuredClone(message);
    queueMicrotask(() => { log.push(copy); target.onMessage.emit(copy); });
  };
  const disconnect = other => { if (portOpen) { portOpen = false; queueMicrotask(() => other.onDisconnect.emit()); } };
  page.postMessage = message => post(worker, sent, message);
  page.disconnect = () => disconnect(worker);
  worker.postMessage = message => post(page, received, message);
  worker.disconnect = () => disconnect(page);

  const getURL = name => `safari-web-extension://unit/${name}`;
  const runtime = { id: 'unit', getURL, onConnect: channel(), onMessage: channel(), onInstalled: channel(), onStartup: channel(),
    sendNativeMessage: async (_application, request) => ({ protocol: 1, requestId: request.requestId, snapshot: structuredClone(snapshot) }) };
  const authority = installBackground({ profile: production, loadNameCandidate: loadShippedName,
    loadAddressCandidate: async () => ({ postalCode: '1000001', prefecture: '東京都', city: '千代田区', town: '千代田' }),
    browserApi: { runtime, storage: { local: { get: async () => ({}) } }, permissions: { contains: async () => true },
      tabs: { get: async id => { tabReads += 1; await gate; return { id, url: PAGE_URL, active: true }; } },
      scripting: { getRegisteredContentScripts: async () => [], unregisterContentScripts: async () => {} } } });
  // The background holds the allowing snapshot before the page connects, so any later publish is a change.
  await authority.reconcile();

  let connects = 0;
  let manual = null;
  window.browser = { runtime: { id: 'unit', getURL,
    connect: () => { connects += 1; runtime.onConnect.emit(worker); return page; },
    onMessage: { addListener: listener => { manual = listener; }, removeListener: listener => { if (manual === listener) manual = null; } } } };
  window.eval(inlineScript);
  await idle();

  const popupSender = { id: 'unit', url: getURL('popup.html') };
  return { authority, publish, hold, sent, received, confirms, writes,
    target: () => authority.targetFor(1, popupSender),
    hide: () => setVisibility('hidden'), show: () => setVisibility('visible'),
    popup: (action, args = {}) => manual ? manual({ protocol: 4, type: 'page-action', action, args,
      documentEpoch: received.find(message => message.ok === true && message.documentEpoch)?.documentEpoch },
    popupSender) : Promise.resolve({ ok: false, reason: 'no-listener' }),
    values: () => inputs.map(input => input.value),
    get listening() { return manual !== null; }, get connects() { return connects; }, get tabReads() { return tabReads; } };
}

const operations = link => link.sent.map(message => message.operation ?? message.type);
const approvals = link => link.received.filter(message => message.type === 'response' && message.ok === true);

function assertUntouched(link) {
  assert.deepEqual([link.confirms, link.writes, link.values()], [[], [], ['', '', '']]);
}

function assertFilledOnce(link) {
  assert.deepEqual([link.confirms, link.writes], [['visible'], FILLED_ONCE]);
  const [family, username, password] = link.values();
  assert.ok(family !== '' && username !== '');
  assert.equal(password, '');
}

async function assertStoppedForGood(link) {
  const stops = link.received.filter(message => message.type === 'stop');
  assert.equal(stops.length, 1);
  assert.deepEqual(link.sent.filter(message => message.type === 'stop-ack').map(message => message.stopId), [stops[0].stopId]);
  assert.equal(link.listening, false);
  assert.equal((await link.target()).reason, 'site-excluded', 'the published snapshot really excludes this site');
  const frames = link.sent.length;
  // Allowing the site again must not revive this document.
  link.publish();
  await link.authority.reconcile();
  link.hide();
  link.show();
  await idle();
  assert.deepEqual([link.sent.length, link.connects], [frames, 1]);
}

test('hiding mid-authorization discards the late approval and the next visibility activates exactly once', async context => {
  const link = await connected(context, { visibility: 'hidden' });
  assert.deepEqual([link.connects, link.sent.length, link.tabReads], [1, 0, 0]);
  assertUntouched(link);
  const release = link.hold();
  link.show();
  await idle();
  assert.deepEqual([operations(link), link.tabReads, approvals(link).length], [['scan'], 1, 0]);
  link.hide();
  release();
  await idle();
  assert.equal(approvals(link).length, 1, 'the background approved while the page was hidden');
  assert.deepEqual(operations(link), ['scan']);
  assertUntouched(link);
  link.show();
  await idle();
  assertFilledOnce(link);
  const frames = link.sent.length;
  for (const step of [link.hide, link.show, link.hide, link.show]) { step(); await idle(); }
  assertFilledOnce(link);
  assert.equal(link.sent.length, frames);
});

test('a flap that completes while the first authorization is still held activates exactly once', async context => {
  const link = await connected(context, { visibility: 'hidden' });
  const release = link.hold();
  link.show();
  await idle();
  link.hide();
  link.show();
  await idle();
  assert.deepEqual(operations(link), ['scan', 'scan']);
  assertUntouched(link);
  release();
  await idle();
  assert.deepEqual(approvals(link).slice(0, 2).map(message => message.requestId), [1, 2]);
  assertFilledOnce(link);
});

for (const start of ['starting hidden', 'hidden during startup']) {
  for (const notice of ['unchanged', 'noticed at the next authorization', 'reconciled while hidden']) {
    test(`a load-triggered page ${start} with the native policy ${notice}`, async context => {
      const link = await connected(context, { visibility: 'hidden' });
      if (start === 'hidden during startup') {
        const release = link.hold();
        link.show();
        await idle();
        assert.equal(link.tabReads, 1);
        link.hide();
        release();
        await idle();
        assert.equal(approvals(link).length, 1);
      }
      assertUntouched(link);
      if (notice !== 'unchanged') link.publish({ excludedOrigins: [ORIGIN] });
      if (notice === 'reconciled while hidden') {
        await link.authority.reconcile();
        await idle();
        assert.equal(link.listening, false);
        assert.equal(link.received.filter(message => message.type === 'stop').length, 1);
      }
      link.show();
      await idle();
      if (notice === 'unchanged') { assertFilledOnce(link); return; }
      assertUntouched(link);
      await assertStoppedForGood(link);
      assertUntouched(link);
    });
  }
}

for (const notice of ['unchanged', 'noticed at the next authorization', 'reconciled while hidden']) {
  test(`an authorized page that was hidden with the native policy ${notice}`, async context => {
    const link = await connected(context, { siteOverrides: [MANUAL] });
    assert.equal((await link.popup('generate')).ok, true);
    assert.equal((await link.popup('scan')).ok, true);
    assertUntouched(link);
    link.hide();
    await idle();
    if (notice !== 'unchanged') link.publish({ excludedOrigins: [ORIGIN] });
    if (notice === 'reconciled while hidden') { await link.authority.reconcile(); await idle(); }
    const frames = link.sent.length;
    link.show();
    // Sent in the same turn as the visibility change, before the page can have learned anything new from it.
    const attempt = await link.popup('fill');
    await idle();
    assert.equal(attempt.ok, false);
    assertUntouched(link);
    if (notice === 'reconciled while hidden') assert.equal(attempt.reason, 'no-listener');
    if (notice === 'noticed at the next authorization') {
      // The page's own policy re-read finds the change; the attempt queued behind it never reaches the wire.
      assert.deepEqual(operations(link).slice(frames), ['fill', 'stop-ack']);
    }
    const retried = [];
    for (const action of ['generate', 'scan', 'fill']) retried.push((await link.popup(action)).ok);
    await idle();
    if (notice === 'unchanged') {
      // The control: the same steps fill the page when the policy still allows it.
      assert.equal(attempt.reason, 'stale');
      assert.deepEqual([retried, link.writes], [[true, true, true], FILLED_ONCE]);
      return;
    }
    assert.deepEqual(retried, [false, false, false]);
    assertUntouched(link);
    await assertStoppedForGood(link);
    assertUntouched(link);
  });
}
