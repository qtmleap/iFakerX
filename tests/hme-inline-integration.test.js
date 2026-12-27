import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { JSDOM, ResourceLoader } from 'jsdom';
import { buildInlineScript } from '../extension/build.ts';
import { buildHmeScripts } from '../experimental/hme/build.ts';
import { findExperimentMarkers } from '../scripts/release/artifact-flavor.mjs';
import { nameReply } from './helpers/name-reply.js';

const event = () => {
  const listeners = new Set();
  return { addListener: listener => listeners.add(listener), removeListener: listener => listeners.delete(listener), emit: (...values) => [...listeners].map(listener => listener(...values)) };
};
const profile = { kind: 'permission-scoped-https' };
const origin = 'https://signup.example.org';
const policy = { origin, enabled: true, excluded: false, trigger: 'load', mode: 'confirm', autoApproved: false, nameStyle: 'any', fillPassword: true, fillTel: false };

async function run(script, { enabled = false, approved = true, prefilled = false, passwordAttributes = {}, language = 'en', mode = 'confirm', trigger = 'load', manual = false, validate = false, onConfirm, startHidden = false, holdEligibility = false, onWindow, scenario } = {}) {
  const dom = new JSDOM('<!doctype html><title>Create account</title><form><h1>Create account</h1><input id=email type=email><input id=name autocomplete=name><input id=password type=password autocomplete=new-password><button>Create account</button></form>', { url: origin + '/register', runScripts: 'outside-only', pretendToBeVisual: true });
  const window = dom.window;
  for (const [key, value] of Object.entries(passwordAttributes)) window.document.getElementById('password').setAttribute(key, value);
  if (prefilled) window.document.querySelector('#email').value = 'existing@example.org';
  onWindow?.(window);
  const requests = [], events = [], confirmations = [], held = [];
  const setVisibility = value => {
    Object.defineProperty(window.document, 'visibilityState', { configurable: true, value });
    window.document.dispatchEvent(new window.Event('visibilitychange'));
  };
  if (startHidden) setVisibility('hidden');
  if (validate) {
    const { document } = window, email = document.querySelector('#email'), button = document.querySelector('button');
    button.disabled = true;
    button.insertAdjacentHTML('beforebegin', '<p id=error>Email is required</p>');
    for (const type of ['input', 'change']) email.addEventListener(type, () => {
      email.setAttribute('aria-invalid', String(!email.value));
      document.querySelector('#error')?.remove();
      button.disabled = !email.value;
    });
  }
  window.HTMLElement.prototype.getClientRects = () => [{ x: 0, y: 0, width: 120, height: 24 }];
  window.HTMLElement.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, left: 0, right: 120, bottom: 24, width: 120, height: 24 });
  const ports = [];
  window.browser = { i18n: { getUILanguage: () => language }, runtime: { id: 'unit', getURL: value => `safari-web-extension://unit/${value}`, onMessage: event(), connect: ({ name }) => {
    const port = { onMessage: event(), onDisconnect: event(), disconnected: false };
    port.disconnect = () => { port.disconnected = true; port.onDisconnect.emit(); };
    port.postMessage = message => {
      requests.push({ name, type: message.type });
      let reply;
      if (name === 'ifakerx-page-v4') reply = { protocol: 4, type: 'response', requestId: message.requestId, ok: true, origin, policy: { ...policy, mode, trigger, autoApproved: mode === 'auto' }, revision: 'policy-revision', documentEpoch: 'core-epoch',
        ...(message.type === 'name' ? nameReply(message) : {}) };
      else if (!enabled) reply = { protocol: 1, type: 'response', requestId: message.requestId, ok: false, reason: 'hme-disabled' };
      else reply = { protocol: 1, type: 'response', requestId: message.requestId, ok: true, documentEpoch: 'hme-epoch', revision: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        policyRevision: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', catalogRevision: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        ...(message.type === 'selected-fill' ? { alias: 'fixture.alias@icloud.com' } : {}) };
      const deliver = () => { if (!port.disconnected) port.onMessage.emit(reply); };
      // A held reply is delivered even to a closed port, like one already in flight when the tab was hidden.
      if (holdEligibility && message.type === 'eligibility') held.push(() => port.onMessage.emit(reply));
      else queueMicrotask(deliver);
    };
    ports.push(port); return port;
  } } };
  window.confirm = message => { confirmations.push(message); onConfirm?.(window.document); return approved; };
  for (const element of window.document.querySelectorAll('input')) for (const type of ['input', 'change']) element.addEventListener(type, () => events.push(`${element.id}:${type}`));
  try {
    new vm.Script(script).runInContext(dom.getInternalVMContext());
    for (let index = 0; index < 30; index++) await new Promise(resolve => setImmediate(resolve));
    const values = () => ({ name: window.document.querySelector('#name').value, password: window.document.querySelector('#password').value, email: window.document.querySelector('#email').value });
    if (scenario) await scenario({ window, requests, confirmations, held, values, setVisibility,
      settle: async () => { for (let index = 0; index < 30; index++) await new Promise(resolve => setImmediate(resolve)); } });
    const replies = [];
    if (manual) for (const [action, args] of [['generate', {}], ['scan', {}], ['fill', { fillPassword: true }]]) {
      replies.push(...await Promise.all(window.browser.runtime.onMessage.emit({ protocol: 4, type: 'page-action', action, args, documentEpoch: 'core-epoch' },
        { id: 'unit', url: 'safari-web-extension://unit/popup.html' })));
      for (let index = 0; index < 30; index++) await new Promise(resolve => setImmediate(resolve));
    }
    return { replies, events, requests, confirmations, ...values() };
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

const DEFAULTS = { en: 'iFakerX: Fill the empty fields of this form with dummy data?', ja: 'iFakerX：このフォームの空欄にダミーデータを入力しますか？' };
const DISCLOSED = { en: 'iFakerX: Fill the empty fields of this form with dummy data and your selected anonymous email address?', ja: 'iFakerX：このフォームの空欄にダミーデータと選択済みの匿名メールアドレスを入力しますか？' };

test('production bundle keeps the alias when page validation reacts to it', async () => {
  const result = await run(buildHmeScripts({ profile }).inline, { enabled: true, validate: true });
  assert.equal(result.email, 'fixture.alias@icloud.com');
  assert.deepEqual(result.events.filter(entry => entry.startsWith('email:')), ['email:input', 'email:change']);
});

test('the confirmation discloses the anonymous email without revealing the address', async () => {
  const script = buildHmeScripts({ profile }).inline;
  for (const [language, expected] of [['en', 'en'], ['ja', 'ja'], ['ja-JP', 'ja'], ['fr', 'en']]) {
    const result = await run(script, { enabled: true, language });
    assert.deepEqual(result.confirmations, [DISCLOSED[expected]], language);
    assert.equal(result.confirmations[0].includes('@'), false);
    assert.equal(result.email, 'fixture.alias@icloud.com');
  }
});

test('the ordinary wording remains when the anonymous email will not be filled', async () => {
  const script = buildHmeScripts({ profile }).inline;
  for (const language of ['en', 'ja']) for (const options of [{ enabled: false }, { enabled: true, prefilled: true }]) {
    const result = await run(script, { ...options, language });
    assert.deepEqual(result.confirmations, [DEFAULTS[language]]);
  }
  const standard = await run(buildInlineScript({ profile }), { enabled: true });
  assert.deepEqual(standard.confirmations, [DEFAULTS.en]);
  assert.equal(standard.email, '');
});

// Holds the eligibility reply so that `whileHeld` runs while the wording is still unresolved, then releases it.
const runWithHeldEligibility = whileHeld => run(buildHmeScripts({ profile }).inline, { enabled: true, holdEligibility: true,
  scenario: async ({ window, requests, confirmations, held, settle }) => {
    assert.deepEqual(hmeRequests(requests), ['eligibility']);
    assert.equal(held.length, 1);
    assert.deepEqual(confirmations, [], 'The question waits for eligibility');
    whileHeld?.(window);
    await settle();
    for (const deliver of held) deliver();
    await settle();
  } });

test('slow eligibility is awaited before asking for consent', async () => {
  const result = await runWithHeldEligibility();
  assert.deepEqual(result.confirmations, [DISCLOSED.en]);
  assert.equal(result.email, 'fixture.alias@icloud.com');
});

test('changes made while the wording is resolved cancel the question', async () => {
  for (const change of [window => { window.document.querySelector('h1').textContent = 'Sign up'; },
    window => { window.document.querySelector('#name').dispatchEvent(new window.Event('input', { bubbles: true })); }]) {
    const result = await runWithHeldEligibility(change);
    assert.deepEqual(result.confirmations, []);
    assert.equal(result.name + result.email, '');
  }
});

test('approval of the ordinary wording never authorizes the anonymous email', async () => {
  const result = await run(buildHmeScripts({ profile }).inline, { enabled: true, prefilled: true,
    onConfirm: document => { document.querySelector('#email').value = ''; } });
  assert.deepEqual(result.confirmations, [DEFAULTS.en]);
  assert.notEqual(result.name, '');
  assert.equal(result.email, '');
  assert.equal(result.requests.some(request => request.type === 'selected-fill'), false);
});

test('automatic mode still fills the anonymous email without a dialog', async () => {
  const result = await run(buildHmeScripts({ profile }).inline, { enabled: true, mode: 'auto' });
  assert.deepEqual(result.confirmations, []);
  assert.equal(result.email, 'fixture.alias@icloud.com');
});

const hmeRequests = requests => requests.filter(request => request.name === 'ifakerx-hme-v1').map(request => request.type);
const EMPTY = { name: '', password: '', email: '' };

test('a tab opened in the background stays silent until it becomes visible, then asks and fills once', async () => {
  const result = await run(buildHmeScripts({ profile }).inline, { enabled: true, startHidden: true,
    scenario: async ({ requests, confirmations, values, setVisibility, settle }) => {
      assert.deepEqual(requests, []);
      assert.deepEqual(confirmations, []);
      assert.deepEqual(values(), EMPTY);
      setVisibility('visible');
      await settle();
    } });
  assert.deepEqual(result.confirmations, [DISCLOSED.en]);
  assert.deepEqual(hmeRequests(result.requests), ['eligibility', 'selected-fill']);
  assert.equal(result.email, 'fixture.alias@icloud.com');
  assert.ok(result.name && result.password);
});

test('hiding the tab while eligibility is pending never asks for consent or fills', async () => {
  const result = await run(buildHmeScripts({ profile }).inline, { enabled: true, holdEligibility: true,
    scenario: async ({ requests, confirmations, held, values, setVisibility, settle }) => {
      assert.deepEqual(hmeRequests(requests), ['eligibility'], 'The question is waiting for eligibility');
      assert.deepEqual(confirmations, []);
      setVisibility('hidden');
      for (const deliver of held) deliver();
      await settle();
      assert.deepEqual(confirmations, []);
      assert.deepEqual(values(), EMPTY);
      setVisibility('visible');
      await settle();
      for (const deliver of held) deliver();
      await settle();
    } });
  assert.deepEqual(result.confirmations, []);
  assert.deepEqual({ name: result.name, password: result.password, email: result.email }, EMPTY);
  assert.equal(hmeRequests(result.requests).includes('selected-fill'), false);
});

test('hiding the tab after an automatic fill drops the pending anonymous email', async () => {
  for (const hide of [true, false]) {
    const result = await run(buildHmeScripts({ profile }).inline, { enabled: true, mode: 'auto', holdEligibility: true,
      scenario: async ({ held, values, setVisibility, settle }) => {
        assert.ok(values().name, 'The ordinary fill never waits for eligibility');
        if (hide) setVisibility('hidden');
        for (const deliver of held) deliver();
        await settle();
        if (hide) setVisibility('visible');
        await settle();
        if (hide) for (const deliver of held) deliver();
        await settle();
      } });
    assert.equal(result.email, hide ? '' : 'fixture.alias@icloud.com');
    assert.equal(hmeRequests(result.requests).includes('selected-fill'), !hide);
  }
});

test('a manual popup fill never adds the undisclosed anonymous email', async () => {
  const script = buildHmeScripts({ profile }).inline;
  for (const options of [{ trigger: 'manual' }, { trigger: 'focus' }, { trigger: 'focus', mode: 'auto' }]) {
    const result = await run(script, { enabled: true, manual: true, ...options });
    assert.deepEqual(result.replies.map(reply => reply.ok), [true, true, true]);
    assert.ok(result.name && result.password);
    assert.deepEqual(result.confirmations, []);
    assert.deepEqual(result.requests.filter(request => request.name === 'ifakerx-hme-v1').map(request => request.type), ['eligibility']);
    assert.equal(result.email, '');
  }
});

test('the HME bundle holds one shared copy of the analyzer modules', () => {
  const standard = buildInlineScript({ profile }), experiment = buildHmeScripts({ profile }).inline;
  // One string each of the value, phone and role modules, which both parts of the HME script read.
  for (const text of ['$1-$2-$3', 'not-yet-valid', 'furigana kana']) {
    assert.deepEqual([standard.split(text).length - 1, experiment.split(text).length - 1], [1, 1], text);
  }
  assert.ok(Buffer.byteLength(experiment) <= 140_000);
});

// The analyzer compiles many patterns as its modules are evaluated, so a page without any has not evaluated it.
function countPatterns(window) {
  const counter = { count: 0 }, counted = kind => (...args) => { counter.count += 1; return Reflect[kind](...args); };
  window.RegExp = new Proxy(window.RegExp, { construct: counted('construct'), apply: counted('apply') });
  return counter;
}

test('a refused page never evaluates the analyzer of the HME bundle', async context => {
  const script = buildHmeScripts({ profile }).inline, form = '<form><input type=email><input type=password autocomplete=new-password></form>';
  const resources = Object.assign(new ResourceLoader(), { fetch: () => Promise.resolve(Buffer.from(form)) });
  const top = dom => dom.window;
  const subframe = async ({ window: { document } }) => {
    const frame = Object.assign(document.createElement('iframe'), { src: `${origin}/frame` });
    await new Promise(resolve => { frame.addEventListener('load', resolve); document.body.append(frame); });
    assert.equal(frame.contentWindow.location.href, `${origin}/frame`);
    return frame.contentWindow;
  };
  for (const [label, url, target] of [['not HTTPS', 'http://signup.example.org/', top], ['credentials', 'https://user:pass@signup.example.org/', top],
    ['a subframe', origin, subframe],
    ['started before', origin, dom => Object.assign(dom.window, { __iFakerXInlineStarted: true })]]) {
    const dom = new JSDOM(form, { url, resources, runScripts: 'outside-only', pretendToBeVisual: true });
    context.after(() => dom.window.close());
    const window = await target(dom), counter = countPatterns(window), started = window.__iFakerXInlineStarted, connected = [];
    // The script survives a failing connection, so a call is recorded instead of thrown.
    window.browser = { runtime: { id: 'unit', onMessage: event(), connect: ({ name }) => { connected.push(name); throw new Error('denied'); } } };
    window.eval(script);
    for (let index = 0; index < 5; index++) await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual([connected, counter.count, window.__iFakerXInlineStarted], [[], 0, started], label);
  }
});

test('an allowed page connects both ports before the analyzer is evaluated, then recognizes the registration', async () => {
  let counter;
  const connected = [];
  const result = await run(buildHmeScripts({ profile }).inline, { enabled: true, onWindow: window => {
    counter = countPatterns(window);
    let browser;
    Object.defineProperty(window, 'browser', { get: () => browser, set: value => {
      const { connect } = value.runtime;
      value.runtime.connect = options => { connected.push([options.name, counter.count]); return connect(options); };
      browser = value;
    } });
  } });
  assert.deepEqual(connected, [['ifakerx-hme-v1', 0], ['ifakerx-page-v4', 0]]);
  assert.ok(counter.count > 0, 'The counter sees the analyzer');
  assert.equal(result.email, 'fixture.alias@icloud.com');
  assert.ok(result.name && result.password);
});

test('the standard bundle carries no HME markers or wording', () => {
  const script = buildInlineScript({ profile });
  assert.deepEqual(findExperimentMarkers(script), []);
  // The hooks of the address keep their names as properties, so they would show.
  assert.doesNotMatch(script, /anonymous email|匿名メール|prepareConfirm|captureRegistration|notifyStandardFill/i);
  assert.match(buildHmeScripts({ profile }).inline, /captureRegistration[\s\S]*notifyStandardFill|notifyStandardFill[\s\S]*captureRegistration/);
});
