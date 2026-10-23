import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { buildInlineScript } from '../extension/build.js';
import { buildHmeScripts } from '../experimental/hme/build.mjs';

const event = () => {
  const listeners = new Set();
  return { addListener: listener => listeners.add(listener), removeListener: listener => listeners.delete(listener), emit: value => { for (const listener of listeners) listener(value); } };
};
const profile = { kind: 'permission-scoped-https' };
const origin = 'https://signup.example.org';
const policy = { origin, enabled: true, excluded: false, trigger: 'load', mode: 'confirm', autoApproved: false, nameStyle: 'any', fillPassword: true, fillTel: false };

async function run(script, { enabled = false, approved = true, prefilled = false, passwordAttributes = {} } = {}) {
  const dom = new JSDOM('<!doctype html><title>Create account</title><form><h1>Create account</h1><input id=email type=email><input id=name autocomplete=name><input id=password type=password autocomplete=new-password><button>Create account</button></form>', { url: origin + '/register', runScripts: 'outside-only', pretendToBeVisual: true });
  const window = dom.window;
  for (const [key, value] of Object.entries(passwordAttributes)) window.document.getElementById('password').setAttribute(key, value);
  if (prefilled) window.document.querySelector('#email').value = 'existing@example.org';
  const requests = [], events = [], confirmations = [];
  window.HTMLElement.prototype.getClientRects = () => [{ x: 0, y: 0, width: 120, height: 24 }];
  window.HTMLElement.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, left: 0, right: 120, bottom: 24, width: 120, height: 24 });
  const ports = [];
  window.browser = { i18n: { getUILanguage: () => 'en' }, runtime: { id: 'unit', getURL: value => `safari-web-extension://unit/${value}`, onMessage: event(), connect: ({ name }) => {
    const port = { onMessage: event(), onDisconnect: event(), disconnected: false };
    port.disconnect = () => { port.disconnected = true; port.onDisconnect.emit(); };
    port.postMessage = message => {
      requests.push({ name, type: message.type });
      let reply;
      if (name === 'ifakerx-page-v4') reply = { protocol: 4, type: 'response', requestId: message.requestId, ok: true, origin, policy, revision: 'policy-revision', documentEpoch: 'core-epoch' };
      else if (!enabled) reply = { protocol: 1, type: 'response', requestId: message.requestId, ok: false, reason: 'hme-disabled' };
      else reply = { protocol: 1, type: 'response', requestId: message.requestId, ok: true, documentEpoch: 'hme-epoch', revision: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        policyRevision: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', catalogRevision: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        ...(message.type === 'selected-fill' ? { alias: 'fixture.alias@icloud.com' } : {}) };
      queueMicrotask(() => { if (!port.disconnected) port.onMessage.emit(reply); });
    };
    ports.push(port); return port;
  } } };
  window.confirm = message => { confirmations.push(message); return approved; };
  for (const element of window.document.querySelectorAll('input')) for (const type of ['input', 'change']) element.addEventListener(type, () => events.push(`${element.id}:${type}`));
  try {
    new vm.Script(script).runInContext(dom.getInternalVMContext());
    for (let index = 0; index < 30; index++) await new Promise(resolve => setImmediate(resolve));
    return { events, requests, confirmations, name: window.document.querySelector('#name').value, password: window.document.querySelector('#password').value, email: window.document.querySelector('#email').value };
  } finally {
    window.dispatchEvent(new window.Event('pagehide'));
    for (const port of ports) port.disconnect();
    window.close();
  }
}

test('standard and HME production bundles generate for known form restrictions', async () => {
  for (const script of [buildInlineScript({ profile }), buildHmeScripts({ profile }).inline]) {
    const result = await run(script, { passwordAttributes: { pattern: '[A-Za-z0-9]{12,20}' } });
    assert.equal(result.password.length, 20);
    assert.match(result.password, /^[A-Za-z0-9]+$/);
    assert.notEqual(result.name, '');
    assert.equal(result.confirmations.length, 1);
  }
});

test('real experimental inline preserves standard ordinary-fill events when HME is OFF', async () => {
  const standard = await run(buildInlineScript({ profile }));
  const experiment = await run(buildHmeScripts({ profile }).inline);
  assert.ok(standard.name && standard.password);
  assert.ok(experiment.name && experiment.password);
  assert.deepEqual(experiment.events, standard.events);
  assert.deepEqual(experiment.confirmations, standard.confirmations);
  assert.equal(experiment.email, '');
  assert.equal(experiment.requests.some(request => request.name === 'ifakerx-hme-v1' && request.type === 'begin'), false);
});

test('real experimental inline fills selected email only after the ordinary approval', async () => {
  const script = buildHmeScripts({ profile }).inline;
  for (const approved of [true, false]) {
    const result = await run(script, { enabled: true, approved });
    assert.equal(result.requests.filter(request => request.name === 'ifakerx-hme-v1' && request.type === 'selected-fill').length, approved ? 1 : 0);
    assert.equal(result.email, approved ? 'fixture.alias@icloud.com' : '');
    assert.equal(result.confirmations.length, 1);
    assert.equal(Boolean(result.name), approved);
  }
});

test('real experimental inline never overwrites an existing email address', async () => {
  const result = await run(buildHmeScripts({ profile }).inline, { enabled: true, prefilled: true });
  assert.equal(result.email, 'existing@example.org');
  assert.equal(result.requests.some(request => request.type === 'selected-fill'), false);
});
