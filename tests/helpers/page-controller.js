import { JSDOM } from 'jsdom';
import * as analyzer from '../../extension/src/analyzer.ts';
import { generateCandidate, NAME_STYLES } from '../../extension/src/generator.ts';
import { createInlineController } from '../../extension/src/inline-controller.ts';
import { createPageSession } from '../../extension/src/page-session.ts';
import { nameReply } from './name-reply.js';

export const module = await import('../../extension/src/page-controller.ts').catch(() => ({}));

export const origin = 'http://localhost:8769';

export const MARKUP = '<form><input id="family" autocomplete="family-name"><input id="username" autocomplete="username"><input id="password" type="password" autocomplete="new-password"></form>';

export const settle = async () => { for (let turn = 0; turn < 30; turn += 1) await new Promise(resolve => setImmediate(resolve)); };

export const basePolicy = (changes = {}) => ({ origin, enabled: true, excluded: false, trigger: 'manual', mode: 'confirm', autoApproved: false,
  fillPassword: false, fillTel: false, nameStyle: 'any', ...changes });

export const allowed = (policy, documentEpoch = 'epoch-1', revision = 'rev:1') => ({ ok: true, origin: policy.origin, policy, revision, documentEpoch });

export const isAllowedLocation = location => analyzer.isAllowedLocation(location);

export const stubAnalyzer = (overrides) => { const { createAnalyzerSession, ...rest } = analyzer; return { ...rest, ...overrides }; };

export const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

export function messages() {
  let listener;
  return { addListener: value => { listener = value; }, removeListener: value => { if (listener === value) listener = undefined; },
    get registered() { return listener !== undefined; }, call: (...args) => listener(...args) };
}

export function features(extra = {}) {
  return { analyzer, generateCandidate: () => ({ family: '検証', username: 'synthetic-user', password: 'not-persisted' }), NAME_STYLES,
    createController: () => ({ start() {}, destroy() {} }), ...extra };
}

export async function open(context, { html = MARKUP, url = origin + '/signup', session, loadFeatures = () => features(), location = isAllowedLocation } = {}) {
  const dom = new JSDOM(html, { url, pretendToBeVisual: true });
  context.after(() => dom.window.close());
  const onMessage = messages();
  const browserApi = { runtime: { id: 'unit', getURL: name => `safari-web-extension://unit/${name}`, onMessage } };
  const counts = { sessions: 0, loads: 0 };
  const result = await module.installPage({ document: dom.window.document, browserApi, isAllowedLocation: location,
    createSession: options => { counts.sessions += 1; return session(options); },
    loadFeatures: () => { counts.loads += 1; return loadFeatures(); } });
  const sender = { id: 'unit', url: browserApi.runtime.getURL('popup.html') };
  const run = (action, args = {}, documentEpoch = 'epoch-1', extra = {}) => onMessage.call({ protocol: 4, type: 'page-action', action, args, documentEpoch, ...extra }, sender);
  return { dom, document: dom.window.document, onMessage, counts, result, sender, run, browserApi };
}

export const stubSession = (...given) => () => ({ authorize: async () => (given.length ? given[0] : allowed(basePolicy())), requestAddress: async () => ({}), close() {} });

export function connectedPage(context, { policy = basePolicy({ trigger: 'load' }), confirm, markup = MARKUP } = {}) {
  const dom = new JSDOM(markup, { url: origin + '/signup', pretendToBeVisual: true });
  context.after(() => dom.window.close());
  for (const control of dom.window.document.querySelectorAll('input')) control.getBoundingClientRect = () => ({ left: 10, top: 10, right: 180, bottom: 38, width: 170, height: 28 });
  const log = [];
  const writes = [];
  const descriptor = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value');
  Object.defineProperty(dom.window.HTMLInputElement.prototype, 'value', { ...descriptor, set(value) { writes.push(value); descriptor.set.call(this, value); } });
  const port = { listeners: { message: new Set(), disconnect: new Set() }, posted: [],
    onMessage: { addListener: value => port.listeners.message.add(value), removeListener: value => port.listeners.message.delete(value) },
    onDisconnect: { addListener: value => port.listeners.disconnect.add(value), removeListener: value => port.listeners.disconnect.delete(value) },
    disconnect() { log.push('disconnect'); }, postMessage(message) { port.posted.push(message); log.push(message.type); } };
  const emit = message => { for (const listener of [...port.listeners.message]) listener(message); };
  const answer = message => emit({ protocol: 4, type: 'response', requestId: message.requestId, ...(message.type === 'address' ? { ok: false } : message.type === 'name' ? nameReply(message) : allowed(policy)) });
  port.postMessage = message => {
    port.posted.push(message);
    log.push(message.type);
    if (['authorize', 'address', 'name'].includes(message.type)) queueMicrotask(() => port.hold || port.holdRequest?.(message) ? port.held.push(message) : answer(message));
  };
  port.held = [];
  dom.window.confirm = message => { log.push('confirm'); return confirm ? confirm({ port, emit, dom, log }) : true; };
  const browserApi = { runtime: { id: 'unit', getURL: name => 'safari-web-extension://unit/' + name, connect: () => port, onMessage: messages() } };
  return { dom, port, emit, answer, log, writes, browserApi, document: dom.window.document };
}

export async function install(page, extra = {}) {
  let controllerDestroyed = 0;
  const result = await module.installPage({ document: page.document, browserApi: page.browserApi, isAllowedLocation, createSession: createPageSession,
    isTrusted: event => event?.testTrusted === true,
    loadFeatures: () => features({ generateCandidate: () => { page.log.push('generate'); return { family: '検証', username: 'synthetic-user', password: 'x' }; },
      createController: options => {
        const controller = createInlineController({ ...options, isTrusted: event => event?.isTrusted === true || event?.testTrusted === true });
        return { start: () => controller.start(), destroy: () => { controllerDestroyed += 1; page.log.push('controller-destroy'); controller.destroy(); } };
      }, ...extra }) });
  return { result, destroyed: () => controllerDestroyed };
}

export async function trustedPageTouch(page, selector) {
  const target = page.document.querySelector(selector);
  for (const type of ['pointerdown', 'focusin']) {
    const event = new page.dom.window.Event(type, { bubbles: true });
    Object.defineProperty(event, 'testTrusted', { value: true });
    target.dispatchEvent(event);
    if (type === 'pointerdown') target.focus();
  }
  await settle();
}
