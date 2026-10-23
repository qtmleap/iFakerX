import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { buildHmeRegistrationInspector } from '../experimental/hme/build.mjs';
import * as locationProfile from '../release/location-profile.js';
import { installHmePage } from '../experimental/hme/page-controller.js';

const alias = 'sample@icloud.com';
const token = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const revision = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const analyzerScript = `const locationProfile = globalThis.testLocationProfile; globalThis.testAnalyzer = ${buildHmeRegistrationInspector()};`;
const settle = async () => { for (let index = 0; index < 12; index++) await new Promise(resolve => setImmediate(resolve)); };
const event = () => {
  const listeners = new Set();
  return { addListener: callback => listeners.add(callback), removeListener: callback => listeners.delete(callback), emit: value => { for (const callback of listeners) callback(value); } };
};

function fixture({ enabled = true, role = 'source', confirm = () => true, mutateFresh, brokerPhase = 'ready', textEmail = false, deferBegin = false, sourcePhases } = {}) {
  const dom = new JSDOM('<!doctype html><title>Create account</title><form><h1>Create account</h1><input id=email type=email><label for=confirmation>Confirm email</label><input id=confirmation type=email><input id=name autocomplete=name><input id=password type=password autocomplete=new-password><button>Create account</button></form>', {
    url: role === 'broker' ? 'https://www.icloud.com/' : 'https://signup.example.org/register', runScripts: 'outside-only', pretendToBeVisual: true,
  });
  const document = dom.window.document;
  if (textEmail) {
    document.querySelector('#email').type = 'text';
    document.querySelector('#email').insertAdjacentHTML('beforebegin', '<label for=email>Email address</label>');
  }
  let visible = true;
  Object.defineProperty(document, 'visibilityState', { get: () => visible ? 'visible' : 'hidden' });
  dom.window.HTMLElement.prototype.getClientRects = () => [{ x: 0, y: 0, width: 120, height: 24 }];
  dom.window.testLocationProfile = locationProfile;
  new vm.Script(analyzerScript).runInContext(dom.getInternalVMContext());
  const analyzer = dom.window.testAnalyzer;
  const requests = [], ports = [], confirmations = [];
  let finishBegin, now = 0;
  const browserApi = {
    i18n: { getUILanguage: () => 'en' },
    runtime: { connect: options => {
      assert.equal(options.name, 'ifakerx-hme-v1');
      const port = { onMessage: event(), onDisconnect: event(), disconnected: false };
      const epoch = `epoch-${ports.length}`;
      port.disconnect = () => { port.disconnected = true; port.onDisconnect.emit(); };
      port.postMessage = message => {
        requests.push(message);
        const reply = { protocol: 1, type: 'response', requestId: message.requestId, ok: true };
        if (!enabled) Object.assign(reply, { ok: false, reason: 'hme-disabled' });
        else if (message.type === 'eligibility') Object.assign(reply, { role, documentEpoch: epoch, revision, ...(role === 'broker' ? { origin: 'https://signup.example.org', expiresAt: 120000 } : {}) });
        else if (message.type === 'begin') Object.assign(reply, { phase: 'pending', ...(role === 'source' ? { token, expiresAt: 120000 } : {}) });
        else if (message.type === 'approve-create') Object.assign(reply, { phase: 'pending' });
        else if (message.type === 'poll') Object.assign(reply, { phase: (role === 'broker' && brokerPhase === 'needs-creation' && requests.some(m => m.type === 'approve-create')) ? 'ready' : brokerPhase });
        else if (message.type === 'fresh-fill') { mutateFresh?.(document); Object.assign(reply, { alias, documentEpoch: epoch, revision }); }
        else Object.assign(reply, { phase: 'failed' });
        const finish = () => { if (!port.disconnected) port.onMessage.emit(reply); };
        if (deferBegin && message.type === 'begin') finishBegin = finish;
        else queueMicrotask(finish);
      };
      ports.push(port);
      return port;
    } },
  };
  const page = installHmePage({ document, browserApi, inspectRegistration: analyzer.inspectRegistrationContext,
    confirmUse: message => { confirmations.push(message); return confirm(message, document); }, pollIntervalMs: 1, now: () => now });
  const fill = (values = { fullName: 'Dummy Name', password: 'Random-password-1' }) => {
    const captured = page.captureRegistration();
    analyzer.scanDocument(document);
    const result = analyzer.fillScanned(document, values, { fillPassword: true });
    page.notifyStandardFill(captured, result);
    return result;
  };
  const hide = () => { visible = false; document.dispatchEvent(new dom.window.Event('visibilitychange')); };
  const show = () => { visible = true; document.dispatchEvent(new dom.window.Event('visibilitychange')); };
  const destroy = () => { page.destroy(); dom.window.close(); };
  return { dom, document, analyzer, page, fill, hide, show, requests, ports, confirmations, destroy,
    finishBegin: () => finishBegin?.(), expire: () => { now = 120001; } };
}

test('HME waits for positive ordinary fill and preserves filled names/passwords on return', async () => {
  const run = fixture();
  try {
    await settle();
    assert.deepEqual(run.requests.map(request => request.type), ['eligibility']);
    assert.equal(run.fill().ok, true);
    await settle();
    assert.equal(run.requests.filter(request => request.type === 'begin').length, 1);
    run.hide(); run.show();
    await settle();
    assert.equal(run.document.querySelector('#email').value, alias);
    assert.equal(run.document.querySelector('#confirmation').value, alias);
    assert.equal(run.document.querySelector('#name').value, 'Dummy Name');
    assert.equal(run.document.querySelector('#password').value, 'Random-password-1');
    assert.equal(run.requests.filter(request => request.type === 'fresh-fill').length, 1);
    assert.ok(run.ports.length >= 2);
    assert.equal(run.confirmations.length, 2);
    assert.match(run.confirmations[0], /Use a Hide My Email/);
    assert.match(run.confirmations[1], /Fill with your/);
  } finally { run.destroy(); }
});

test('OFF and absent/declined/failed ordinary fill never begin HME or alter normal inputs', async () => {
  for (const kind of ['off', 'absent', 'failed', 'empty']) {
    const run = fixture({ enabled: kind !== 'off' });
    try {
      await settle();
      const captured = run.page.captureRegistration();
      if (kind === 'off') run.fill();
      if (kind === 'failed') run.page.notifyStandardFill(captured, { ok: false, filled: [{}] });
      if (kind === 'empty') run.page.notifyStandardFill(captured, { ok: true, filled: [] });
      await settle();
      assert.equal(run.requests.some(request => request.type === 'begin'), false, kind);
      assert.equal(run.document.querySelector('#email').value, '', kind);
      if (kind === 'off') assert.equal(run.document.querySelector('#name').value, 'Dummy Name');
    } finally { run.destroy(); }
  }
});

test('broker confirms from isolated context without inspecting registration forms', async () => {
  const run = fixture({ role: 'broker', confirm: () => false, brokerPhase: 'needs-creation' });
  try {
    await settle();
    assert.equal(run.requests.some(request => request.type === 'approve-create'), false);
    assert.equal(run.requests.some(request => request.type === 'cancel'), true);
    assert.match(run.confirmations[0], /https:\/\/signup.example.org/);
    assert.match(run.confirmations[0], /Apple/);
    assert.equal(run.document.querySelector('#name').value, '');
  } finally { run.destroy(); }
});

test('fresh authorization and a new scan refuse fields or DOM changed during confirmation/response', async () => {
  for (const timing of ['confirmation', 'response', 'hidden']) {
    const mutate = document => { document.querySelector('#confirmation').value = 'existing@example.org'; };
    const run = fixture({ confirm: (message, document) => { if (timing === 'confirmation') mutate(document); return true; }, mutateFresh: timing === 'response' ? mutate : undefined });
    try {
      await settle(); run.fill(); await settle(); run.hide();
      if (timing === 'hidden') run.document.querySelector('h1').textContent = 'Log in';
      run.show(); await settle();
      assert.equal(run.document.querySelector('#email').value, '', timing);
      assert.equal(run.document.querySelector('#name').value, 'Dummy Name', timing);
    } finally { run.destroy(); }
  }
});

test('pagehide discards RAM token and cannot resume after reload with the same URL', async () => {
  const run = fixture();
  try {
    await settle(); run.fill(); await settle();
    run.dom.window.dispatchEvent(new run.dom.window.Event('pagehide'));
    run.hide(); run.show(); await settle();
    assert.equal(run.document.querySelector('#email').value, '');
    assert.equal(run.ports.every(port => port.disconnected), true);
  } finally { run.destroy(); }
});

test('post-fill registration witness refuses replacement, changed attributes or changed non-email values', async () => {
  for (const mutate of [document => { document.querySelector('#name').value = 'User'; }, document => { document.querySelector('form').action = '/login'; }, document => { const element = document.querySelector('#email'); element.replaceWith(element.cloneNode()); }]) {
    const run = fixture();
    try {
      await settle(); run.fill(); await settle(); run.hide(); mutate(run.document); run.show(); await settle();
      assert.equal(run.requests.some(request => request.type === 'fresh-fill'), false);
      assert.equal(run.document.querySelector('#email').value, '');
    } finally { run.destroy(); }
  }
});

test('post-fill adapter allows a label-identified text email with its confirmation', async () => {
  const run = fixture({ textEmail: true });
  try {
    await settle(); run.fill(); await settle(); run.hide(); run.show(); await settle();
    assert.equal(run.document.querySelector('#email').value, alias);
    assert.equal(run.document.querySelector('#confirmation').value, alias);
  } finally { run.destroy(); }
});

test('declining the pre-use confirmation is terminal: no broker request and no further prompts', async () => {
  const run = fixture({ confirm: () => false });
  try {
    await settle(); run.fill(); await settle(); run.hide(); run.show(); await settle();
    run.hide(); run.show(); await settle(); run.fill(); await settle();
    assert.equal(run.confirmations.length, 1);
    assert.match(run.confirmations[0], /Use a Hide My Email/);
    assert.equal(run.requests.some(request => ['begin', 'cancel', 'poll'].includes(request.type)), false);
    assert.equal(run.document.querySelector('#email').value, '');
  } finally { run.destroy(); }
});

test('returning before begin reply preserves its one response without repeating begin', async () => {
  const run = fixture({ deferBegin: true });
  try {
    await settle(); run.fill(); await settle(); run.hide(); run.show(); await settle();
    run.finishBegin(); await settle();
    assert.equal(run.requests.filter(request => request.type === 'begin').length, 1);
    assert.equal(run.document.querySelector('#email').value, alias);
  } finally { run.destroy(); }
});

test('a fresh-fill response arriving after the page deadline never fills email', async () => {
  const run = fixture({ mutateFresh: () => run.expire() });
  try {
    await settle(); run.fill(); await settle(); run.hide(); run.show(); await settle();
    assert.equal(run.requests.filter(request => request.type === 'fresh-fill').length, 1);
    assert.equal(run.document.querySelector('#email').value, '');
    assert.equal(run.document.querySelector('#confirmation').value, '');
  } finally { run.destroy(); }
});

test('OFF closes the HME port and pending operation polling stops at its deadline', async () => {
  const off = fixture({ enabled: false });
  try { await settle(); assert.equal(off.ports.every(port => port.disconnected), true); }
  finally { off.destroy(); }
  const run = fixture({ brokerPhase: 'pending' });
  try {
    await settle(); run.fill(); await settle(); run.hide(); run.expire(); run.show(); await settle();
    const count = run.requests.filter(request => request.type === 'poll').length;
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.equal(run.requests.filter(request => request.type === 'poll').length, count);
    assert.equal(run.requests.some(request => request.type === 'fresh-fill'), false);
  } finally { run.destroy(); }
});

test('declining the fill confirmation cancels once and never prompts again on tab switches', async () => {
  const run = fixture({ confirm: message => !/Fill with/.test(message) });
  try {
    await settle(); run.fill(); await settle(); run.hide(); run.show(); await settle();
    run.hide(); run.show(); await settle();
    assert.equal(run.confirmations.length, 2);
    assert.equal(run.requests.filter(request => request.type === 'cancel').length, 1);
    assert.equal(run.document.querySelector('#email').value, '');
  } finally { run.destroy(); }
});

test('the source asks for use once before the first begin and reuse survives a fresh fill', async () => {
  const run = fixture();
  try {
    await settle(); run.fill();
    assert.equal(run.requests.some(request => request.type === 'begin'), false);
    await settle();
    assert.equal(run.requests.filter(request => request.type === 'begin').length, 1);
    assert.ok(run.requests.findIndex(request => request.type === 'begin') > -1);
    assert.equal(run.confirmations[0].includes('Use a Hide My Email'), true);
    run.hide(); run.show(); await settle();
    assert.equal(run.confirmations.filter(message => /Use a Hide My Email/.test(message)).length, 1);
    assert.equal(run.document.querySelector('#email').value, alias);
  } finally { run.destroy(); }
});

test('broker approves creation once only after the create prompt and keeps polling', async () => {
  const run = fixture({ role: 'broker', brokerPhase: 'needs-creation' });
  try {
    await settle();
    const types = run.requests.map(request => request.type);
    assert.deepEqual(types.slice(0, 3), ['eligibility', 'begin', 'poll']);
    assert.equal(types.filter(type => type === 'approve-create').length, 1);
    assert.ok(types.indexOf('approve-create') > types.indexOf('poll'));
    assert.equal(run.confirmations.length, 1);
    assert.match(run.confirmations[0], /signup.example.org/);
  } finally { run.destroy(); }
});

test('broker with an already ready lookup never prompts or approves creation', async () => {
  const run = fixture({ role: 'broker', brokerPhase: 'ready' });
  try {
    await settle();
    assert.equal(run.confirmations.length, 0);
    assert.equal(run.requests.some(request => request.type === 'approve-create'), false);
  } finally { run.destroy(); }
});

test('strict wire shapes reject a missing or invalid deadline and unknown phases', async () => {
  for (const mutate of [reply => { delete reply.expiresAt; }, reply => { reply.expiresAt = 'soon'; }, reply => { reply.extra = 1; }]) {
    const run = fixture({ confirm: () => true });
    const original = run.ports.length;
    try {
      const port = run.ports[0];
      const post = port.postMessage;
      port.postMessage = message => {
        if (message.type !== 'begin') return post(message);
        run.requests.push(message);
        const reply = { protocol: 1, type: 'response', requestId: message.requestId, ok: true, phase: 'pending', token, expiresAt: 120000 };
        mutate(reply); queueMicrotask(() => port.onMessage.emit(reply));
      };
      await settle(); run.fill(); await settle(); await settle();
      assert.equal(run.requests.some(request => request.type === 'poll'), false);
      assert.ok(run.ports.length >= original);
    } finally { run.destroy(); }
  }
});

test('unavailable lookup leaves the ordinary generated fields intact and email blank', async () => {
  const run = fixture({ brokerPhase: 'failed' });
  try {
    await settle(); run.fill(); await settle(); run.hide(); run.show(); await settle();
    assert.equal(run.document.querySelector('#email').value, '');
    assert.equal(run.document.querySelector('#confirmation').value, '');
    assert.equal(run.document.querySelector('#name').value, 'Dummy Name');
    assert.equal(run.document.querySelector('#password').value, 'Random-password-1');
    assert.equal(run.requests.some(request => request.type === 'fresh-fill'), false);
  } finally { run.destroy(); }
});

test('begin refusal skips email while the normal fill remains', async () => {
  const run = fixture({ enabled: true });
  try {
    await settle();
    const original = run.ports[0].postMessage;
    run.ports[0].postMessage = message => {
      if (message.type !== 'begin') return original(message);
      queueMicrotask(() => run.ports[0].onMessage.emit({ protocol: 1, type: 'response', requestId: message.requestId, ok: false, reason: 'broker-unavailable' }));
    };
    run.fill(); await settle();
    assert.equal(run.document.querySelector('#email').value, '');
    assert.equal(run.document.querySelector('#name').value, 'Dummy Name');
  } finally { run.destroy(); }
});
