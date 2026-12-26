import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import * as builder from '../extension/build.ts';

const production = { kind: 'permission-scoped-https' };
const origin = 'https://demo.example';
const settle = async () => { for (let turn = 0; turn < 20; turn += 1) await new Promise(resolve => setImmediate(resolve)); };
const ARMED = ['forms', 'querySelector', 'querySelectorAll', 'getElementsByTagName'];
const RAW_EVENTS = ['focusin', 'focusout', 'keydown', 'pointerdown'];

function channel() {
  const listeners = new Set();
  return { addListener: value => listeners.add(value), removeListener: value => listeners.delete(value),
    emit: message => { for (const listener of [...listeners]) listener(message); }, get size() { return listeners.size; } };
}

function bundledPage(context, { url = origin + '/signup', answer } = {}) {
  const dom = new JSDOM('<form><label>Username<input autocomplete="username"></label><input type="password" autocomplete="new-password"></form><dialog></dialog>',
    { url, runScripts: 'outside-only', pretendToBeVisual: true });
  context.after(() => dom.window.close());
  const document = dom.window.document;
  const controls = [...document.querySelectorAll('input')];
  const label = document.querySelector('label');
  const dialog = document.querySelector('dialog');
  const boundary = { events: [], observers: [], deliveries: 0, accesses: { labels: 0, labelControls: 0, layout: 0, values: 0 } };
  const counts = { reads: 0, listeners: 0, observers: 0, styles: 0, random: 0, connects: 0, writes: 0 };
  for (const name of ARMED) {
    const descriptor = Object.getOwnPropertyDescriptor(dom.window.Document.prototype, name);
    if (descriptor.get) Object.defineProperty(document, name, { configurable: true, get() { counts.reads += 1; return descriptor.get.call(document); } });
    else Object.defineProperty(document, name, { configurable: true, value: (...args) => { counts.reads += 1; return descriptor.value.apply(document, args); } });
  }
  const add = document.addEventListener.bind(document);
  document.addEventListener = (type, ...rest) => {
    if (['pointerdown', 'focusin', 'keydown', 'input', 'change', 'DOMContentLoaded'].includes(type)) counts.listeners += 1;
    if ([...RAW_EVENTS, 'input', 'change', 'DOMContentLoaded'].includes(type)) boundary.events.push({ type, listener: rest[0], capture: rest[1], removed: false });
    return add(type, ...rest);
  };
  const remove = document.removeEventListener.bind(document);
  document.removeEventListener = (type, listener, capture) => {
    for (const registered of boundary.events) if (registered.type === type && registered.listener === listener && registered.capture === capture) registered.removed = true;
    return remove(type, listener, capture);
  };
  const Observer = dom.window.MutationObserver;
  dom.window.MutationObserver = class extends Observer {
    constructor(callback) {
      super(records => { boundary.deliveries++; callback(records); });
      counts.observers += 1;
      this.observation = { target: null, options: null, disconnected: false };
      boundary.observers.push(this.observation);
    }
    observe(target, options) { this.observation.target = target; this.observation.options = JSON.parse(JSON.stringify(options)); return super.observe(target, options); }
    disconnect() { this.observation.disconnected = true; return super.disconnect(); }
  };
  for (const [prototype, property, key] of [[dom.window.HTMLInputElement.prototype, 'labels', 'labels'], [dom.window.HTMLLabelElement.prototype, 'control', 'labelControls']]) {
    const descriptor = Object.getOwnPropertyDescriptor(prototype, property);
    Object.defineProperty(prototype, property, { ...descriptor, get() { boundary.accesses[key]++; return descriptor.get.call(this); } });
  }
  const computedStyle = dom.window.getComputedStyle.bind(dom.window);
  dom.window.getComputedStyle = (...args) => { boundary.accesses.layout++; return computedStyle(...args); };
  const bounds = dom.window.Element.prototype.getBoundingClientRect;
  dom.window.Element.prototype.getBoundingClientRect = function(...args) { boundary.accesses.layout++; return bounds.apply(this, args); };
  const createElement = document.createElement.bind(document);
  document.createElement = (...args) => { counts.styles += 1; return createElement(...args); };
  const random = dom.window.crypto.getRandomValues.bind(dom.window.crypto);
  dom.window.crypto.getRandomValues = values => { counts.random += 1; return random(values); };
  const valueSetter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value');
  Object.defineProperty(dom.window.HTMLInputElement.prototype, 'value', { ...valueSetter,
    get() { boundary.accesses.values++; return valueSetter.get.call(this); },
    set(value) { counts.writes += 1; valueSetter.set.call(this, value); } });
  const messages = channel();
  const disconnects = channel();
  const port = { posted: [], disconnects: 0, onMessage: messages, onDisconnect: disconnects, disconnect() { this.disconnects += 1; },
    postMessage(message) { this.posted.push(message); queueMicrotask(() => answer(message, port)); } };
  dom.window.browser = { runtime: { id: 'bundle', getURL: name => 'safari-web-extension://bundle/' + name, onMessage: channel(),
    connect({ name }) { counts.connects += 1; assert.equal(name, 'ifakerx-page-v4'); return port; } } };
  return { dom, document, controls, label, dialog, boundary, counts, port, messages, evaluate: source => dom.window.eval(source) };
}

const ZERO = { reads: 0, listeners: 0, observers: 0, styles: 0, random: 0, writes: 0 };
const allow = (changes = {}) => ({ ok: true, origin, revision: 'r:1', documentEpoch: 'epoch-a',
  policy: { origin, enabled: true, excluded: false, trigger: 'manual', mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any', ...changes } });
const withoutConnects = counts => { const { connects, ...rest } = counts; return rest; };

function assertRawBoundary(page, stopped) {
  assert.deepEqual(withoutConnects(page.counts), { ...ZERO, listeners: 3, observers: 1 });
  assert.deepEqual(page.boundary.events.map(event => event.type).sort(), RAW_EVENTS);
  assert.ok(page.boundary.events.every(event => event.capture === true && event.removed === stopped));
  assert.equal(page.boundary.observers.length, 1);
  const observation = page.boundary.observers[0];
  assert.equal(observation.target, page.document);
  assert.deepEqual(observation.options, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
  assert.equal(observation.disconnected, stopped);
  assert.deepEqual(page.boundary.accesses, { labels: 0, labelControls: 0, layout: 0, values: 0 });
}

function rawSignals(page) {
  for (const target of [page.controls[0], page.label]) for (const type of ['pointerdown', 'focusin']) {
    target.dispatchEvent(new page.dom.window.Event(type, { bubbles: true }));
  }
  page.controls[0].dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { bubbles: true, key: 'Tab', code: 'Tab' }));
  page.dialog.setAttribute('open', '');
  page.dialog.removeAttribute('open');
}

for (const [name, response] of [
  ['excluded', { ok: false, reason: 'site-excluded' }],
  ['unreadable', { ok: false, reason: 'settings-unavailable' }], ['denied', { ok: false, reason: 'needs-permission' }],
  ['malformed', { ...allow(), origin: 'https://other.example' }], ['epoch-less', { ...allow(), documentEpoch: undefined }],
]) test(`generated production bundle stays inert on ${name} contexts`, async context => {
  const source = builder.buildInlineScript({ profile: production });
  assert.doesNotMatch(source, /^\s*(import|export)\s/m);
  let answered;
  const delivered = new Promise(resolve => { answered = resolve; });
  let request;
  const page = bundledPage(context, { answer: message => { request = message; answered(); } });
  page.evaluate(source);
  await delivered;
  rawSignals(page);
  await settle();
  assertRawBoundary(page, false);
  assert.ok(page.boundary.deliveries > 0);
  page.messages.emit({ protocol: 4, type: 'response', requestId: request.requestId, ...response });
  await settle();
  assert.equal(page.counts.connects, 1);
  assert.equal(JSON.stringify(page.port.posted), JSON.stringify([{ protocol: 4, type: 'authorize', requestId: 1, operation: 'scan' }]));
  assertRawBoundary(page, true);
  const deliveries = page.boundary.deliveries;
  rawSignals(page);
  await settle();
  assertRawBoundary(page, true);
  assert.equal(page.boundary.deliveries, deliveries);
  assert.equal(page.document.head.children.length, 0);
  assert.equal(page.dom.window.browser.runtime.onMessage.size, 0);
});

test('feature evaluation and form work begin only after the first allow, and a stop is acknowledged after teardown', async context => {
  const source = builder.buildInlineScript({ profile: production });
  let page;
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const pendingRequests = [];
  page = bundledPage(context, { answer: message => {
    if (message.operation === 'scan' && message.requestId === 1) { pendingRequests.push(message); release(); return; }
    page.messages.emit({ protocol: 4, type: 'response', requestId: message.requestId, ...allow({ trigger: 'load' }) });
  } });
  for (const control of page.document.querySelectorAll('input')) control.getBoundingClientRect = () => ({ left: 1, top: 1, right: 100, bottom: 30, width: 99, height: 29 });
  page.dom.window.confirm = () => false;
  Object.assign(page.counts, ZERO);
  page.evaluate(source);
  await held;
  await settle();
  rawSignals(page);
  await settle();
  assertRawBoundary(page, false);
  assert.ok(page.boundary.deliveries > 0);
  assert.equal(page.dom.window.browser.runtime.onMessage.size, 0);
  page.messages.emit({ protocol: 4, type: 'response', requestId: pendingRequests[0].requestId, ...allow({ trigger: 'load' }) });
  await settle();
  assert.ok(page.counts.reads > 0);
  assert.ok(page.counts.listeners > 0);
  assert.equal(page.dom.window.browser.runtime.onMessage.size, 1);
  const reads = page.counts.reads;
  page.messages.emit({ protocol: 4, type: 'stop', stopId: 'epoch:stop:1' });
  assert.equal(JSON.stringify(page.port.posted.at(-1)), JSON.stringify({ protocol: 4, type: 'stop-ack', stopId: 'epoch:stop:1' }));
  assert.equal(page.port.disconnects, 0);
  assert.equal(page.dom.window.browser.runtime.onMessage.size, 0);
  await settle();
  assert.equal(page.counts.reads, reads);
  assert.equal(page.counts.writes, 0);
});

test('duplicate bundle evaluation never creates a second session and a non-top frame never connects', async context => {
  const source = builder.buildInlineScript({ profile: production });
  const page = bundledPage(context, { answer: () => {} });
  page.evaluate(source);
  page.evaluate(source);
  await settle();
  assert.equal(page.counts.connects, 1);
  const host = new JSDOM('<iframe></iframe>', { url: origin + '/', runScripts: 'outside-only' });
  context.after(() => host.window.close());
  let connects = 0;
  const frame = host.window.document.querySelector('iframe').contentWindow;
  frame.browser = { runtime: { connect() { connects += 1; throw new Error('frame-connected'); } } };
  frame.eval(source);
  await settle();
  assert.equal(connects, 0);
});

test('unsupported locations never reach the extension runtime in the production profile', async context => {
  const source = builder.buildInlineScript({ profile: production });
  for (const url of ['http://demo.example/signup', 'https://localhost/signup', 'https://192.168.0.1/', 'https://user:pass@demo.example/', 'https://demo.example./']) {
    const page = bundledPage(context, { url, answer: () => {} });
    page.evaluate(source);
    await settle();
    assert.equal(page.counts.connects, 0, url);
    assert.equal(page.dom.window.__iFakerXInlineStarted, undefined, url);
    assert.deepEqual(withoutConnects(page.counts), ZERO, url);
    assert.deepEqual(page.boundary.events, [], url);
    assert.deepEqual(page.boundary.observers, [], url);
  }
});

test('the production profile rejects the legacy name and unknown profiles; the background is independently bundled', () => {
  for (const profile of [{ kind: 'allowlisted-https' }, { kind: 'unknown' }, null]) {
    assert.throws(() => builder.buildInlineScript({ profile }), /Unknown build profile/);
  }
  const dom = new JSDOM('<form></form>', { url: 'https://example.org', runScripts: 'outside-only' });
  try {
    const source = builder.buildContentScript();
    assert.doesNotMatch(source, /^\s*(import|export)\s/m);
    dom.window.eval(source);
    assert.equal(dom.window.__iFakerXAnalyzer, undefined);
    const background = builder.buildBackgroundScript({ profile: production });
    assert.doesNotMatch(background, /^\s*(import|export)\s/m);
    assert.doesNotThrow(() => new vm.Script(background));
    assert.match(background, /ifakerx-page-v4/);
    assert.doesNotMatch(background, /debug-local|debug-lan/);
    assert.match(background, /permission-scoped-https/);
  } finally { dom.window.close(); }
});

test('the production background bundle is native-only, read-only and serves protocol 4 state', async context => {
  const source = builder.buildBackgroundScript({ profile: production });
  const dom = new JSDOM('', { url: 'safari-web-extension://bundle/background.html', runScripts: 'outside-only' });
  context.after(() => dom.window.close());
  const listeners = {};
  const channelFor = name => ({ addListener: value => { listeners[name] = value; } });
  const sent = [];
  const REVISION = '11111111-1111-4111-8111-111111111111';
  dom.window.browser = { runtime: { id: 'bundle', getURL: name => 'safari-web-extension://bundle/' + name, onMessage: channelFor('message'), onConnect: channelFor('connect'),
    onInstalled: channelFor('installed'), onStartup: channelFor('startup'),
    sendNativeMessage: async (...args) => { const request = args.at(-1); sent.push(request);
      return { protocol: 1, requestId: request.requestId, snapshot: { schemaVersion: 1, revision: REVISION, policy: { version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [] } } }; } },
  storage: { onChanged: channelFor('storage'), local: { get: async () => ({}), set: async () => { throw new Error('production must not write'); } } },
  permissions: { onAdded: channelFor('added'), onRemoved: channelFor('removed'), contains: async () => true },
  tabs: { get: async id => ({ id, url: origin + '/', active: true }), onUpdated: channelFor('updated'), onRemoved: channelFor('tabRemoved') },
  scripting: { getRegisteredContentScripts: async () => [], unregisterContentScripts: async () => {} } };
  dom.window.eval(source);
  const ui = { id: 'bundle', url: 'safari-web-extension://bundle/options.html' };
  const state = await listeners.message({ protocol: 4, type: 'ui-state' }, ui);
  assert.deepEqual([state.ok, state.state, state.readOnly, state.settings.scopeConfirmed], [true, 'ok', true, true]);
  assert.equal(JSON.stringify(state).includes(REVISION), false);
  assert.ok(sent.length > 0 && sent.every(request => request.protocol === 1 && ['get-settings', 'stage-import'].includes(request.operation)));
  const saved = await listeners.message({ protocol: 4, type: 'ui-change', command: { type: 'reset', expectedRevision: state.revision } }, ui);
  assert.equal(saved.ok, false);
  assert.notEqual(saved.saved, true);
  assert.equal((await listeners.message({ protocol: 3, type: 'ui-state' }, ui)).ok, false);
  for (const name of ['removed', 'updated', 'tabRemoved', 'connect', 'startup']) assert.equal(typeof listeners[name], 'function', name);
});

