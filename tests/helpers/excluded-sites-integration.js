import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { buildInlineScript } from '../../extension/build.ts';
import { installBackground } from '../../extension/src/background.ts';
import { loadShippedName } from './name-reply.js';

export const origin = 'http://localhost';

export const profile = { kind: 'debug-local' };

export const settingKey = 'ifakerxSitePolicyV3';

export const defaults = () => ({ version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [] });

export const nextTurn = () => new Promise(resolve => setImmediate(resolve));

export const RAW_EVENTS = ['focusin', 'focusout', 'keydown', 'pointerdown'];

export function eventChannel() {
  const listeners = new Set();
  return {
    addListener: listener => listeners.add(listener),
    removeListener: listener => listeners.delete(listener),
    emit: (...args) => [...listeners].map(listener => listener(...args)),
    get size() { return listeners.size; },
  };
}

export async function fixture(context, { settings = defaults(), grant = true, readFailure = false, writeFailure = false, addressGate = null, authorizationGate = null } = {}) {
  const dom = new JSDOM('<form><label>姓<input autocomplete="family-name"></label><input autocomplete="username"><input type="password" autocomplete="new-password"></form><dialog></dialog>',
    { url: origin + '/signup', runScripts: 'outside-only', pretendToBeVisual: true });
  context.after(() => dom.window.close());
  const document = dom.window.document;
  const controls = [...document.querySelectorAll('input')];
  const label = document.querySelector('label');
  const dialog = document.querySelector('dialog');
  const boundary = { events: [], observers: [], deliveries: 0, accesses: { labels: 0, labelControls: 0, layout: 0, values: 0 } };
  for (const input of controls) input.getBoundingClientRect = () => ({ left: 10, top: 10, right: 180, bottom: 38, width: 170, height: 28 });
  const metrics = { queries: 0, formListeners: 0, observers: 0, randomCalls: 0, broker: 0, writes: 0, connects: 0 };
  for (const method of ['querySelector', 'querySelectorAll', 'getElementsByTagName']) {
    const original = document[method].bind(document);
    document[method] = (...args) => { metrics.queries++; return original(...args); };
  }
  const forms = Object.getOwnPropertyDescriptor(dom.window.Document.prototype, 'forms');
  Object.defineProperty(document, 'forms', { configurable: true, get() { metrics.queries++; return forms.get.call(document); } });
  const addListener = document.addEventListener.bind(document);
  document.addEventListener = (type, ...args) => {
    if (['focusin', 'pointerdown', 'keydown', 'input', 'change'].includes(type)) metrics.formListeners++;
    if ([...RAW_EVENTS, 'input', 'change', 'DOMContentLoaded'].includes(type)) boundary.events.push({ type, listener: args[0], capture: args[1], removed: false });
    return addListener(type, ...args);
  };
  const removeListener = document.removeEventListener.bind(document);
  document.removeEventListener = (type, listener, capture) => {
    for (const registered of boundary.events) if (registered.type === type && registered.listener === listener && registered.capture === capture) registered.removed = true;
    return removeListener(type, listener, capture);
  };
  const Observer = dom.window.MutationObserver;
  dom.window.MutationObserver = class extends Observer {
    constructor(callback) {
      super(records => { boundary.deliveries++; callback(records); });
      metrics.observers++;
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
  for (const control of controls) {
    const bounds = control.getBoundingClientRect;
    control.getBoundingClientRect = () => { boundary.accesses.layout++; return bounds(); };
  }
  const randomValues = dom.window.crypto.getRandomValues.bind(dom.window.crypto);
  dom.window.crypto.getRandomValues = values => { metrics.randomCalls++; return randomValues(values); };
  const valueDescriptor = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value');
  Object.defineProperty(dom.window.HTMLInputElement.prototype, 'value', {
    ...valueDescriptor, get() { boundary.accesses.values++; return valueDescriptor.get.call(this); },
    set(value) { metrics.writes++; valueDescriptor.set.call(this, value); },
  });
  const backgroundEvents = eventChannel();
  const pageEvents = eventChannel();
  const connections = eventChannel();
  const storageChanges = eventChannel();
  const removed = eventChannel();
  let stored = settings === undefined ? {} : { [settingKey]: structuredClone(settings) };
  let tab = { id: 1, url: origin + '/signup' };
  let granted = grant;
  let contentPort;
  let backgroundPort;
  let firstResponseResolve;
  const firstResponse = new Promise(resolve => { firstResponseResolve = resolve; });
  let initialAuthorizationResolve;
  const initialAuthorization = new Promise(resolve => { initialAuthorizationResolve = resolve; });
  let addressStartedResolve;
  const addressStarted = new Promise(resolve => { addressStartedResolve = resolve; });
  const browserApi = {
    runtime: { id: 'integration', getURL: name => 'safari-web-extension://integration/' + name,
      onConnect: connections, onMessage: backgroundEvents, onInstalled: eventChannel(), onStartup: eventChannel() },
    storage: { local: {
      get: async () => { if (readFailure) throw new Error('read-failed'); return structuredClone(stored); },
      set: async value => { if (writeFailure) throw new Error('write-failed'); stored = { ...stored, ...structuredClone(value) }; },
    }, onChanged: storageChanges },
    permissions: { contains: async ({ origins }) => {
      assert.deepEqual(origins, [origin + '/*']);
      return granted;
    }, onAdded: eventChannel(), onRemoved: removed },
    scripting: { getRegisteredContentScripts: async () => [], unregisterContentScripts: async () => {},
      registerContentScripts: () => assert.fail('no dynamic enabling'), executeScript: () => assert.fail('no injection') },
    tabs: { get: async () => ({ ...tab }), onUpdated: eventChannel(), onRemoved: eventChannel() },
  };
  const authority = installBackground({ browserApi, profile, loadNameCandidate: loadShippedName, loadAddressCandidate: async () => {
    metrics.broker++;
    addressStartedResolve();
    if (addressGate) await addressGate;
    return { postalCode: '1000001', prefecture: '東京都', city: '千代田区', town: '千代田' };
  } });
  const ui = { id: 'integration', url: browserApi.runtime.getURL('options.html') };
  const popup = { id: 'integration', url: browserApi.runtime.getURL('popup.html') };
  dom.window.browser = { runtime: { id: 'integration', getURL: browserApi.runtime.getURL,
    onMessage: pageEvents,
    connect({ name }) {
      metrics.connects++;
      let disconnected = false;
      const disconnect = () => {
        if (disconnected) return;
        disconnected = true;
        contentPort.onDisconnect.emit();
        backgroundPort.onDisconnect.emit();
      };
      contentPort = { name, onMessage: eventChannel(), onDisconnect: eventChannel(), disconnect,
        postMessage(message) { queueMicrotask(() => { if (!disconnected) backgroundPort.onMessage.emit(message); }); } };
      backgroundPort = { name, sender: { id: 'integration', frameId: 0, tab: { id: 1 }, url: tab.url },
        onMessage: eventChannel(), onDisconnect: eventChannel(), disconnect,
        postMessage(message) { queueMicrotask(async () => {
          if (disconnected) return;
          if (message.type === 'response' && message.requestId === 1) {
            initialAuthorizationResolve();
            if (authorizationGate) await authorizationGate;
          }
          if (disconnected) return;
          contentPort.onMessage.emit(message);
          if (message.type === 'response') firstResponseResolve(message);
        }); } };
      connections.emit(backgroundPort);
      return contentPort;
    } } };
  dom.window.confirm = () => true;
  const source = buildInlineScript({ profile });
  const evaluate = () => dom.window.eval(source);
  const settle = async () => { await firstResponse; await nextTurn(); };
  const change = async command => authority.changePolicy({ ...command, expectedRevision: (await authority.getState()).revision }, ui);
  const action = async (name, args = {}, epoch) => {
    const target = epoch ? { ok: true, documentEpoch: epoch } : await authority.targetFor(1, popup);
    if (!target.ok) return target;
    const results = pageEvents.emit({ protocol: 4, type: 'page-action', action: name, args, documentEpoch: target.documentEpoch }, popup);
    return results.length ? await results[0] : { ok: false, reason: 'no-controller' };
  };
  return { dom, document, controls, label, dialog, boundary, metrics, authority, browserApi, popup, ui, evaluate, settle, change, action, addressStarted, initialAuthorization,
    setGrant: value => { granted = value; },
    setTab: value => { tab = value; },
    disconnect: () => backgroundPort.disconnect(),
    replaceSettings: value => { stored = { [settingKey]: structuredClone(value) }; },
  };
}
