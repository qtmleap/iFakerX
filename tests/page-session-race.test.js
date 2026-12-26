import test from 'node:test';
import assert from 'node:assert/strict';
import { installBackground } from '../extension/src/background.ts';
import { createPageSession } from '../extension/src/page-session.ts';

const KEY = 'ifakerxSitePolicyV3';
const ORIGIN = 'http://localhost';
const NAME = { family: '山田', given: '花子', familyKana: 'ヤマダ', givenKana: 'ハナコ', romaji: 'hanako' };
// Both lookups share one authorization path, so every guarantee below has to hold for each of them.
const LOOKUP_KINDS = [
  { kind: 'address', frame: { type: 'address' }, request: (session, options) => session.requestAddress(options) },
  { kind: 'name', frame: { type: 'name', nameStyle: 'any' }, request: (session, options) => session.requestName('any', options) },
];
const settle = async () => { for (let turn = 0; turn < 20; turn += 1) await new Promise(resolve => setImmediate(resolve)); };

function event() {
  const listeners = new Set();
  return { addListener: listener => listeners.add(listener), removeListener: listener => listeners.delete(listener),
    emit: (...args) => { for (const listener of [...listeners]) listener(...args); } };
}

// Joins the real page session to the real background over an asynchronous port. `gate` holds each address or name lookup.
function connected({ excluded = false, permitted = () => true, onInvalidate = () => {} } = {}) {
  const data = { [KEY]: { version: 3, scopeConfirmed: true, excludedOrigins: excluded ? [ORIGIN] : [], siteOverrides: [] } };
  const runtime = { id: 'unit', getURL: name => `safari-web-extension://unit/${name}`, onMessage: event(), onConnect: event(), onInstalled: event(), onStartup: event() };
  const lookups = [];
  const running = { now: 0, most: 0 };
  let tabReads = 0;
  let tabGate = null;
  const browserApi = { runtime, storage: { onChanged: event(), local: { get: async () => structuredClone(data), set: async value => { Object.assign(data, value); } } },
    permissions: { onAdded: event(), onRemoved: event(), contains: async () => permitted() },
    tabs: { get: async id => { tabReads += 1; await tabGate; return { id, url: ORIGIN + '/signup', active: true }; }, onUpdated: event(), onRemoved: event() },
    scripting: { getRegisteredContentScripts: async () => [], unregisterContentScripts: async () => {} } };
  const held = value => async () => {
    running.most = Math.max(running.most, ++running.now);
    await new Promise(resolve => lookups.push(resolve));
    running.now -= 1;
    return value;
  };
  installBackground({ browserApi, profile: { kind: 'debug-local' },
    loadAddressCandidate: held({ postalCode: '1000001', prefecture: '東京都', city: '千代田区', town: '千代田' }), loadNameCandidate: held(NAME) });
  const requests = [];
  const replies = [];
  const page = { onMessage: event(), onDisconnect: event() };
  const worker = { name: 'ifakerx-page-v4', sender: { id: 'unit', frameId: 0, tab: { id: 1 }, url: ORIGIN + '/signup' }, onMessage: event(), onDisconnect: event() };
  page.postMessage = message => { requests.push(message); queueMicrotask(() => worker.onMessage.emit(message)); };
  worker.postMessage = message => { replies.push(message); queueMicrotask(() => page.onMessage.emit(message)); };
  let disconnects = 0;
  page.disconnect = () => { disconnects += 1; queueMicrotask(() => worker.onDisconnect.emit()); };
  worker.disconnect = () => queueMicrotask(() => page.onDisconnect.emit());
  runtime.connect = () => { runtime.onConnect.emit(worker); return page; };
  let invalidations = 0;
  const session = createPageSession({ browserApi: { runtime }, location: new URL(ORIGIN + '/signup'), onInvalidate: () => { invalidations += 1; onInvalidate(); } });
  return { session, requests, replies, lookups, running, page, send: message => page.postMessage(message),
    holdTabs: gate => { tabGate = gate; }, get tabReads() { return tabReads; }, get invalidations() { return invalidations; }, get disconnects() { return disconnects; },
    get stops() { return replies.filter(message => message.type === 'stop').length; } };
}

for (const { kind, request } of LOOKUP_KINDS) test(`a request sent right after a cancelled ${kind} lookup succeeds without ending the session`, async () => {
  const link = connected();
  const cancellation = new AbortController();
  const cancelled = request(link.session, { signal: cancellation.signal });
  await settle();
  assert.equal(link.lookups.length, 1);
  cancellation.abort();
  await assert.rejects(cancelled, { message: `${kind}-unavailable` });
  const replacement = link.session.authorize('fill');
  await settle();
  assert.equal(link.requests.length, 2, 'the replacement is on the wire while the first is still running');
  assert.equal(link.replies.length, 0);
  link.lookups.shift()();
  assert.equal((await replacement).ok, true);
  assert.deepEqual(link.replies.map(message => message.requestId), [1, 2]);
  assert.deepEqual([link.stops, link.invalidations], [0, 0]);
});

test('rapid cancellations stay below the background limit and run one at a time', async () => {
  const link = connected();
  for (let turn = 0; turn < 12; turn += 1) {
    const cancellation = new AbortController();
    const pending = link.session.requestAddress({ signal: cancellation.signal });
    await settle();
    cancellation.abort();
    await assert.rejects(pending, /address-unavailable/);
  }
  assert.equal(link.requests.length, 3, 'requests cancelled while waiting for a slot are never posted');
  const survivor = link.session.authorize('scan');
  for (let turn = 0; turn < 3; turn += 1) { await settle(); link.lookups.shift()(); }
  assert.equal((await survivor).ok, true);
  assert.deepEqual(link.requests.map(message => message.requestId), [1, 2, 3, 4]);
  assert.deepEqual([link.running.most, link.stops, link.invalidations], [1, 0, 0]);
});

test('a request waiting for a slot that never frees is still bounded by the timeout', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const link = connected();
  for (let turn = 0; turn < 3; turn += 1) {
    const cancellation = new AbortController();
    const pending = link.session.requestAddress({ signal: cancellation.signal });
    await settle();
    cancellation.abort();
    await assert.rejects(pending);
  }
  const waiting = link.session.authorize('scan');
  await settle();
  context.mock.timers.tick(9999);
  await settle();
  assert.equal(link.invalidations, 0);
  context.mock.timers.tick(1);
  assert.equal((await waiting).ok, false);
  assert.equal(link.invalidations, 1);
  assert.equal(link.requests.filter(message => message.type !== 'stop-ack').length, 3);
});

test('a revoking answer discards the requests queued behind it', async () => {
  const link = connected({ excluded: true });
  link.send({ protocol: 4, type: 'authorize', requestId: 1, operation: 'scan' });
  link.send({ protocol: 4, type: 'authorize', requestId: 2, operation: 'fill' });
  link.send({ protocol: 4, type: 'address', requestId: 3 });
  await settle();
  const responses = link.replies.filter(message => message.type === 'response');
  assert.deepEqual(responses.map(message => [message.requestId, message.reason]), [[1, 'site-excluded']]);
  assert.deepEqual([link.lookups.length, link.stops, link.invalidations], [0, 1, 1]);
  assert.equal((await link.session.authorize('fill')).ok, false);
});

for (const { kind, frame } of LOOKUP_KINDS) test(`a revoking answer to a ${kind} request discards the requests queued behind it`, async () => {
  const link = connected({ excluded: true });
  link.send({ protocol: 4, ...frame, requestId: 1 });
  link.send({ protocol: 4, type: 'authorize', requestId: 2, operation: 'fill' });
  link.send({ protocol: 4, type: 'address', requestId: 3 });
  await settle();
  const responses = link.replies.filter(message => message.type === 'response');
  assert.deepEqual(responses.map(message => [message.requestId, message.reason]), [[1, 'site-excluded']]);
  assert.deepEqual([link.lookups.length, link.stops, link.invalidations], [0, 1, 1]);
});

for (const { kind, frame } of LOOKUP_KINDS) test(`a permission revoked during a ${kind} lookup discards the requests queued behind it`, async () => {
  let permitted = true;
  const link = connected({ permitted: () => permitted });
  link.send({ protocol: 4, ...frame, requestId: 1 });
  link.send({ protocol: 4, type: 'authorize', requestId: 2, operation: 'fill' });
  await settle();
  assert.equal(link.lookups.length, 1);
  permitted = false;
  link.lookups.shift()();
  await settle();
  const responses = link.replies.filter(message => message.type === 'response');
  assert.deepEqual(responses.map(message => [message.requestId, message.reason, message[kind]]), [[1, 'needs-permission', undefined]]);
  assert.deepEqual([link.stops, link.invalidations], [1, 1]);
});

test('a flood beyond the in-flight limit ends the session and runs nothing that was queued', async () => {
  const link = connected();
  let release;
  link.holdTabs(new Promise(resolve => { release = resolve; }));
  for (let requestId = 1; requestId <= 4; requestId += 1) link.send({ protocol: 4, type: 'authorize', requestId, operation: 'scan' });
  await settle();
  assert.equal(link.stops, 0, 'four requests are within the limit');
  link.send({ protocol: 4, type: 'authorize', requestId: 5, operation: 'scan' });
  await settle();
  assert.deepEqual([link.stops, link.invalidations], [1, 1]);
  release();
  await settle();
  assert.equal(link.tabReads, 1);
  assert.equal(link.replies.some(message => message.ok === true), false);
});

for (const [name, ids] of [['repeated', [1, 1]], ['descending', [5, 4]]]) test(`a ${name} request id ends the session`, async () => {
  const link = connected();
  for (const requestId of ids) { link.send({ protocol: 4, type: 'authorize', requestId, operation: 'scan' }); await settle(); }
  assert.deepEqual([link.replies.filter(message => message.type === 'response').length, link.stops, link.invalidations], [1, 1, 1]);
});

// Three cancelled lookups keep every wire slot busy, so later work queues inside the page session.
async function saturated(context, options) {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const link = connected(options);
  for (let turn = 0; turn < 3; turn += 1) {
    const cancellation = new AbortController();
    const pending = link.session.requestAddress({ signal: cancellation.signal });
    await settle();
    cancellation.abort();
    await assert.rejects(pending, /address-unavailable/);
  }
  const outcomes = [];
  link.session.authorize('scan').then(response => outcomes.push(['scan', response.reason]));
  link.session.requestAddress().catch(error => outcomes.push(['address', error.message]));
  link.session.authorize('fill').then(response => outcomes.push(['fill', response.reason]));
  await settle();
  assert.deepEqual([link.requests.length, outcomes], [3, []]);
  return { link, outcomes };
}

const UNAVAILABLE = [['scan', 'session-unavailable'], ['address', 'address-unavailable'], ['fill', 'session-unavailable']];
const sent = link => link.requests.map(message => message.type);
const LOOKUPS = ['address', 'address', 'address'];
const stop = { protocol: 4, type: 'stop', stopId: 'stop-1' };

// Releasing the abandoned lookups and passing every deadline must not wake anything up again.
async function assertQuiet(context, link, outcomes, expected, requests) {
  await settle();
  assert.deepEqual(outcomes, expected, 'settled before any lookup returned or deadline passed');
  for (let turn = 0; turn < 4; turn += 1) { link.lookups.shift()?.(); await settle(); }
  context.mock.timers.tick(30000);
  link.page.onMessage.emit(stop);
  link.page.onDisconnect.emit();
  link.session.close();
  await settle();
  assert.deepEqual([sent(link), link.invalidations], [requests, 1]);
  assert.deepEqual(await link.session.authorize('fill'), { ok: false, reason: 'session-unavailable' });
  assert.deepEqual(sent(link), requests);
}

test('a stop settles all queued work, invalidates once and is acknowledged once', async context => {
  const { link, outcomes } = await saturated(context);
  link.page.onMessage.emit(stop);
  link.page.onMessage.emit(stop);
  await assertQuiet(context, link, outcomes, UNAVAILABLE, [...LOOKUPS, 'stop-ack']);
  assert.deepEqual([link.requests.at(-1), link.disconnects], [{ protocol: 4, type: 'stop-ack', stopId: 'stop-1' }, 0]);
});

test('a port disconnect settles all queued work without any acknowledgement', async context => {
  const { link, outcomes } = await saturated(context);
  link.page.onDisconnect.emit();
  await assertQuiet(context, link, outcomes, UNAVAILABLE, LOOKUPS);
});

const MALFORMED_STOPS = {
  'no stop id': { protocol: 4, type: 'stop' }, 'an empty stop id': { ...stop, stopId: '' }, 'a numeric stop id': { ...stop, stopId: 1 },
  'an extra key': { ...stop, extra: true }, 'another protocol': { ...stop, protocol: 3 }, 'an unknown type': { ...stop, type: 'halt' }, 'no frame': null
};

for (const [name, frame] of Object.entries(MALFORMED_STOPS)) test(`a stop with ${name} disconnects instead of acknowledging`, async context => {
  const { link, outcomes } = await saturated(context);
  link.page.onMessage.emit(frame);
  await assertQuiet(context, link, outcomes, UNAVAILABLE, LOOKUPS);
  assert.equal(link.disconnects, 1);
});

test('a throwing invalidation still settles the queue and disconnects instead of acknowledging', async context => {
  const { link, outcomes } = await saturated(context, { onInvalidate: () => { throw new Error('teardown failed'); } });
  assert.doesNotThrow(() => link.page.onMessage.emit(stop));
  await assertQuiet(context, link, outcomes, UNAVAILABLE, LOOKUPS);
  assert.equal(link.disconnects, 1);
});

test('a transport that throws while acknowledging a stop leaves nothing hanging', async context => {
  const { link, outcomes } = await saturated(context);
  let attempts = 0;
  link.page.postMessage = () => { attempts += 1; throw new Error('port closed'); };
  assert.doesNotThrow(() => link.page.onMessage.emit(stop));
  await assertQuiet(context, link, outcomes, UNAVAILABLE, LOOKUPS);
  assert.equal(attempts, 1);
});

test('a transport that throws when queued work reaches the wire closes the session once', async context => {
  const { link, outcomes } = await saturated(context);
  let attempts = 0;
  link.page.postMessage = () => { attempts += 1; throw new Error('port closed'); };
  link.lookups.shift()();
  await assertQuiet(context, link, outcomes, [['scan', 'session-closed'], ...UNAVAILABLE.slice(1)], LOOKUPS);
  assert.deepEqual([attempts, link.disconnects], [1, 1]);
});
