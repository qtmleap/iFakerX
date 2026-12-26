import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import * as analyzer from '../extension/src/analyzer.ts';
import { scanDocument, fillScanned } from '../extension/src/analyzer.ts';
import { generateCandidate, NAME_STYLES } from '../extension/src/generator.ts';
import { createInlineController } from '../extension/src/inline-controller.ts';
import { createPageSession } from '../extension/src/page-session.ts';
import { installPage } from '../extension/src/page-controller.ts';

test('an earlier input handler cannot cause later fields to be overwritten', () => {
  const page = new JSDOM('<form><input id="family" autocomplete="family-name"><input id="username" autocomplete="username"><input id="password" type="password" autocomplete="new-password"></form>', { url: 'http://localhost:8769/signup' });
  const document = page.window.document;
  document.querySelector('#family').addEventListener('input', () => {
    document.querySelector('#username').value = 'page-filled-value';
  });
  scanDocument(document);
  const outcome = fillScanned(document, { family: '検証', username: 'extension-candidate', password: 'Synthetic-Password-9!' }, { fillPassword: true });
  assert.equal(document.querySelector('#username').value, 'page-filled-value');
  assert.equal(document.querySelector('#password').value, '');
  assert.equal(outcome.ok, false);
  assert.equal(outcome.reason, 'stale');
  page.window.close();
});

test('a document whose URL embeds credentials is refused', () => {
  const page = new JSDOM('<form><input autocomplete="username"><input type="password" autocomplete="new-password"></form>', { url: 'http://fixture:synthetic@localhost:8769/signup' });
  assert.equal(scanDocument(page.window.document).ok, false);
  page.window.close();
});

test('exclude then remove while a broker answer is pending produces no write and no further generation or request', async context => {
  const origin = 'http://localhost:8769';
  const dom = new JSDOM('<form><input id="postal" autocomplete="postal-code"><input id="username" autocomplete="username"><input type="password" autocomplete="new-password"></form>',
    { url: origin + '/signup', pretendToBeVisual: true });
  context.after(() => dom.window.close());
  for (const control of dom.window.document.querySelectorAll('input')) control.getBoundingClientRect = () => ({ left: 1, top: 1, right: 100, bottom: 30, width: 99, height: 29 });
  let writes = 0;
  const descriptor = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value');
  Object.defineProperty(dom.window.HTMLInputElement.prototype, 'value', { ...descriptor, set(value) { writes += 1; descriptor.set.call(this, value); } });
  const handlers = { message: new Set(), disconnect: new Set() };
  const posted = [];
  let generations = 0;
  let confirmations = 0;
  dom.window.confirm = () => { confirmations += 1; return true; };
  const emit = message => { for (const handler of [...handlers.message]) handler(message); };
  const policy = { origin, enabled: true, excluded: false, trigger: 'load', mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any' };
  const port = { onMessage: { addListener: value => handlers.message.add(value), removeListener: value => handlers.message.delete(value) },
    onDisconnect: { addListener: value => handlers.disconnect.add(value), removeListener: value => handlers.disconnect.delete(value) }, disconnect() {},
    postMessage(message) {
      posted.push(message);
      if (message.type === 'authorize') queueMicrotask(() => emit({ protocol: 4, type: 'response', requestId: message.requestId, ok: true, origin, revision: 'r:1', documentEpoch: 'epoch-1', policy }));
    } };
  const browserApi = { runtime: { id: 'unit', getURL: name => 'safari-web-extension://unit/' + name, connect: () => port, onMessage: { addListener() {}, removeListener() {} } } };
  const installing = installPage({ document: dom.window.document, browserApi, isAllowedLocation: analyzer.isAllowedLocation, createSession: createPageSession,
    loadFeatures: () => ({ analyzer, NAME_STYLES, generateCandidate: options => { generations += 1; return generateCandidate(options); },
      createController: options => createInlineController({ ...options, isTrusted: () => true }) }) });
  for (let turn = 0; turn < 40 && !posted.some(message => message.type === 'address'); turn += 1) await new Promise(resolve => setImmediate(resolve));
  const address = posted.find(message => message.type === 'address');
  assert.ok(address, 'the address broker request is pending');
  const before = { generations, requests: posted.length };
  emit({ protocol: 4, type: 'stop', stopId: 'epoch:stop:1' });
  assert.deepEqual(posted.at(-1), { protocol: 4, type: 'stop-ack', stopId: 'epoch:stop:1' });
  emit({ protocol: 4, type: 'response', requestId: address.requestId, ok: true, address: { postalCode: '1000001', prefecture: '東京都', city: '千代田区', town: '千代田' } });
  emit({ protocol: 4, type: 'response', requestId: address.requestId + 1, ok: true, origin, revision: 'r:2', documentEpoch: 'epoch-1', policy });
  dom.window.dispatchEvent(new dom.window.PageTransitionEvent('pageshow', { persisted: true }));
  for (let turn = 0; turn < 20; turn += 1) await new Promise(resolve => setImmediate(resolve));
  await installing;
  assert.equal(writes, 0);
  assert.equal(confirmations, 0);
  assert.deepEqual({ generations, requests: posted.length }, { ...before, requests: before.requests + 1 });
});
