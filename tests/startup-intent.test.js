import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import * as analyzer from '../extension/src/analyzer.ts';
import { createInlineController } from '../extension/src/inline-controller.ts';
import { installPage } from '../extension/src/page-controller.ts';

const ORIGIN = 'http://127.0.0.1:8769';
const POLICY = { origin: ORIGIN, enabled: true, trigger: 'focus', mode: 'confirm', autoApproved: false,
  fillPassword: false, fillTel: false, nameStyle: 'any' };
const MARKUP = '<form><label for="family">姓</label><input id="family" autocomplete="family-name"><input id="given" autocomplete="given-name"><input id="password" type="password" autocomplete="new-password"><button>登録</button></form>';
const VALUES = { family: '山田', given: '太郎', password: 'Synthetic9!Password' };
const settle = async () => { for (let turn = 0; turn < 50; turn++) await Promise.resolve(); };

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((complete, fail) => { resolve = complete; reject = fail; });
  return { promise, resolve, reject };
}

function fixture(context, { page = true, held = [], policy = POLICY, navigation = false } = {}) {
  const dom = new JSDOM(MARKUP, { url: ORIGIN + '/signup', pretendToBeVisual: true });
  const document = dom.window.document;
  if (navigation) Object.defineProperty(dom.window, 'navigation', { value: new dom.window.EventTarget() });
  let now = 0;
  Object.defineProperty(dom.window.performance, 'now', { value: () => now });
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  Object.defineProperty(document, 'readyState', { configurable: true, value: 'complete' });
  const counts = { reads: 0, inspect: 0, generate: 0, confirm: 0, fill: 0, loads: 0, closed: 0 };
  const gates = new Map(held.map(index => [index, deferred()]));
  const generated = [];
  let subscriber;
  let invalidate;
  let controller;
  let installation;
  let manual;
  let guarded = false;
  const bounds = () => {
    if (guarded) throw new Error('pre-authorization layout read');
    return { left: 10, top: 10, right: 180, bottom: 38, width: 170, height: 28 };
  };
  for (const control of document.querySelectorAll('input,button,label')) control.getBoundingClientRect = bounds;
  const read = () => {
    const index = ++counts.reads;
    return gates.has(index) ? gates.get(index).promise : Promise.resolve(policy);
  };
  const instrumented = { ...analyzer, inspectDocument: target => {
    counts.inspect++;
    if (guarded) throw new Error('pre-authorization inspection');
    return analyzer.inspectDocument(target);
  }, fillScanned: (...args) => { counts.fill++; return analyzer.fillScanned(...args); } };
  const createController = options => {
    controller = createInlineController({ ...options, analyzer: instrumented,
      confirmFill: () => { counts.confirm++; return true; }, isTrusted: event => event?.testTrusted === true });
    return controller;
  };
  const generateCandidate = options => { counts.generate++; generated.push(options); return { ...VALUES }; };
  const response = value => value && value.origin && !Object.hasOwn(value, 'ok') ?
    { ok: true, origin: ORIGIN, documentEpoch: 'epoch-1', revision: 'revision-1', routeGeneration: 0, routeMoved: false, policy: value } : value;
  const browserApi = { runtime: { id: 'unit', getURL: name => `safari-web-extension://unit/${name}`,
    onMessage: { addListener: listener => { manual = listener; }, removeListener: listener => { if (manual === listener) manual = null; } } } };
  const starting = page ? installPage({ document, browserApi, isAllowedLocation: analyzer.isAllowedLocation,
    isTrusted: event => event?.testTrusted === true,
    createSession: ({ onInvalidate }) => { invalidate = onInvalidate; return {
      authorize: async () => response(await read()), requestAddress: async () => ({}), close: () => { counts.closed++; }
    }; }, loadFeatures: () => { counts.loads++; return { analyzer: instrumented, createController,
      generateCandidate, NAME_STYLES: ['any', 'male', 'female', 'neutral'] }; } }) : (() => {
    controller = createController({ document, generateCandidate, loadAddressCandidate: async () => ({}), readPolicy: read,
      subscribeSettings: listener => { subscriber = listener; return () => { subscriber = null; }; } });
    return controller.start();
  })();
  starting.then(result => { installation = result; });
  context.after(() => { installation?.destroy(); controller?.destroy(); dom.window.close(); });
  const event = (type, extras = {}) => {
    const instance = type === 'keydown' ? new dom.window.KeyboardEvent(type, { bubbles: true, ...extras }) :
      new dom.window.Event(type, { bubbles: true });
    Object.defineProperty(instance, 'testTrusted', { value: extras.trusted !== false });
    return instance;
  };
  const touch = async (selector = '#family', source = selector) => {
    document.querySelector(source).dispatchEvent(event('pointerdown'));
    document.querySelector(selector).focus();
    document.querySelector(selector).dispatchEvent(event('focusin'));
    await settle();
  };
  const visibility = async state => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
    document.dispatchEvent(event('visibilitychange'));
    await settle();
  };
  return { dom, document, counts, generated, starting, gates, touch, event, visibility,
    setTime: value => { now = value; }, guard: value => { guarded = value; },
    invalidate: () => { invalidate?.(); subscriber?.(); }, get manual() { return manual; } };
}

for (const [gap, index] of [['initial page authorization', 1], ['controller policy', 2], ['begin authorization', 3]]) {
  test(`first trusted focus survives ${gap}`, async context => {
    const run = fixture(context, { held: [index] });
    await settle();
    await run.touch();
    assert.equal(run.counts.generate, 0);
    run.gates.get(index).resolve(POLICY);
    await run.starting;
    await settle();
    assert.equal(run.counts.generate, 1);
    assert.equal(run.counts.confirm, 1);
    assert.equal(run.document.querySelector('#family').value, VALUES.family);
  });
}

test('standalone controller records its first gesture while its initial policy is pending', async context => {
  const run = fixture(context, { page: false, held: [1] });
  await run.touch();
  run.gates.get(1).resolve(POLICY);
  await run.starting;
  await settle();
  assert.equal(run.counts.fill, 1);
});

test('startup records raw label and Tab references without reading controls or layout', async context => {
  for (const kind of ['label', 'tab']) {
    const run = fixture(context, { held: [1] });
    const label = run.document.querySelector('label');
    const labelControl = Object.getOwnPropertyDescriptor(run.dom.window.HTMLLabelElement.prototype, 'control');
    Object.defineProperty(label, 'control', { get() {
      assert.ok(run.counts.loads > 0, 'label.control was read before approval');
      return labelControl.get.call(this);
    } });
    run.guard(true);
    if (kind === 'label') await run.touch('#family', 'label');
    else {
      run.document.querySelector('#family').focus();
      run.document.querySelector('#family').dispatchEvent(run.event('keydown', { key: 'Tab', code: 'Tab' }));
      run.document.querySelector('#given').focus();
      run.document.querySelector('#given').dispatchEvent(run.event('focusin'));
    }
    assert.equal(run.counts.inspect, 0);
    assert.equal(run.counts.loads, 0);
    run.guard(false);
    run.gates.get(1).resolve(POLICY);
    await run.starting;
    await settle();
    assert.equal(run.counts.fill, 1, kind);
  }
});

for (const age of [1000, 1001]) test(`startup intent keeps cumulative age ${age}ms across all waits`, async context => {
  const run = fixture(context, { held: [1, 2, 3] });
  await run.touch();
  run.setTime(400);
  run.gates.get(1).resolve(POLICY);
  await settle();
  run.setTime(800);
  run.gates.get(2).resolve(POLICY);
  await settle();
  run.setTime(age);
  run.gates.get(3).resolve(POLICY);
  await run.starting;
  await settle();
  assert.equal(run.counts.fill, age === 1000 ? 1 : 0);
  assert.equal(run.counts.generate, age === 1000 ? 1 : 0);
});

test('latest trusted intent replaces the original field during begin authorization', async context => {
  const run = fixture(context, { held: [3] });
  await run.starting;
  await run.touch();
  await run.touch('#given');
  run.document.querySelector('#family').value = 'keep';
  run.gates.get(3).resolve(POLICY);
  await settle();
  assert.equal(run.counts.generate, 1);
  assert.equal(run.document.querySelector('#family').value, 'keep');
  assert.equal(run.document.querySelector('#given').value, VALUES.given);
});

for (const action of ['blur', 'focusout', 'hide', 'dialog', 'hashchange', 'popstate']) {
  test(`queued startup intent is irreversibly canceled by ${action}`, async context => {
    const run = fixture(context, { held: [1] });
    await run.touch();
    if (action === 'blur') run.dom.window.dispatchEvent(run.event('blur'));
    if (action === 'focusout') { run.document.querySelector('#family').blur(); run.document.querySelector('#family').focus(); }
    if (action === 'hide') { await run.visibility('hidden'); await run.visibility('visible'); }
    if (action === 'dialog') {
      const dialog = run.document.createElement('dialog');
      run.document.body.append(dialog);
      dialog.setAttribute('open', '');
      dialog.removeAttribute('open');
    }
    if (['hashchange', 'popstate'].includes(action)) run.dom.window.dispatchEvent(run.event(action));
    await settle();
    run.gates.get(1).resolve(POLICY);
    await run.starting;
    await settle();
    assert.equal(run.counts.generate, 0);
    await run.touch('#given');
    assert.equal(run.counts.fill, 1);
  });
}

for (const failure of ['denied', 'malformed', 'rejected']) for (const index of [1, 2]) {
  test(`old ${index === 1 ? 'initial policy' : 'begin'} ${failure} cannot stop renewed foreground work`, async context => {
    const run = fixture(context, { page: false, held: [index] });
    await settle();
    if (index === 2) await run.touch();
    await run.visibility('hidden');
    await run.visibility('visible');
    if (failure === 'rejected') run.gates.get(index).reject(new Error('late failure'));
    else run.gates.get(index).resolve(failure === 'denied' ? null : { enabled: true });
    await run.starting;
    await run.touch('#given');
    assert.equal(run.counts.fill, 1);
    assert.equal(run.counts.generate, 1);
  });
}

for (const failure of ['valid', 'denied', 'malformed', 'rejected']) {
  test(`old page startup ${failure} cannot terminate a foreground installation`, async context => {
    const run = fixture(context, { held: [1] });
    await run.touch();
    await run.visibility('hidden');
    await run.visibility('visible');
    await run.starting;
    if (failure === 'rejected') run.gates.get(1).reject(new Error('old page failure'));
    else run.gates.get(1).resolve(failure === 'valid' ? POLICY : failure === 'denied' ? { ok: false } : { ok: true });
    await settle();
    await run.touch('#given');
    assert.equal(run.counts.loads, 1);
    assert.equal(run.counts.fill, 1);
  });
}

for (const index of [2, 3]) for (const failure of ['origin', 'epoch', 'rejected']) {
  test(`stale page-backed ${index === 2 ? 'policy' : 'begin'} ${failure} cannot stop a renewed controller`, async context => {
    const run = fixture(context, { held: [index] });
    await settle();
    if (index === 3) await run.touch();
    await run.visibility('hidden');
    await run.visibility('visible');
    if (failure === 'rejected') run.gates.get(index).reject(new Error('old page-backed failure'));
    else run.gates.get(index).resolve({ ok: true, origin: failure === 'origin' ? 'https://other.example' : ORIGIN,
      documentEpoch: failure === 'epoch' ? 'epoch-old' : 'epoch-1', revision: 'revision-1', policy: POLICY });
    await run.starting;
    await run.touch('#given');
    assert.equal(run.counts.fill, 1);
    assert.equal(run.counts.closed, 0);
  });
}

test('startup handoff does not focus controls or redispatch gesture events', async context => {
  const run = fixture(context, { held: [1] });
  const events = [];
  for (const type of ['pointerdown', 'focusin', 'keydown']) {
    run.document.addEventListener(type, event => { events.push([event.type, event.target]); }, true);
  }
  await run.touch();
  const before = events.slice();
  const focus = run.dom.window.HTMLElement.prototype.focus;
  let focusCalls = 0;
  run.dom.window.HTMLElement.prototype.focus = function(...args) { focusCalls++; return focus.apply(this, args); };
  run.gates.get(1).resolve(POLICY);
  await run.starting;
  await settle();
  assert.equal(run.counts.fill, 1);
  assert.equal(focusCalls, 0);
  assert.deepEqual(events, before);
});

test('startup refuses synthetic gestures and focus that no longer matches its raw reference', async context => {
  for (const action of ['synthetic', 'moved', 'typed']) {
    const run = fixture(context, { held: [1] });
    const family = run.document.querySelector('#family');
    if (action === 'synthetic') {
      family.dispatchEvent(run.event('pointerdown', { trusted: false }));
      family.focus();
      family.dispatchEvent(run.event('focusin', { trusted: false }));
    } else {
      await run.touch();
      if (action === 'moved') run.document.querySelector('#given').focus();
      else family.value = 'keep';
    }
    run.gates.get(1).resolve(POLICY);
    await run.starting;
    await settle();
    assert.equal(run.counts.generate, 0, action);
    assert.equal(run.counts.fill, 0, action);
  }
});

test('denial and document invalidation discard startup gestures without loading features', async context => {
  for (const action of ['denial', 'invalidation']) {
    const run = fixture(context, { held: [1] });
    await run.touch();
    if (action === 'invalidation') run.invalidate();
    run.gates.get(1).resolve(action === 'denial' ? { ok: false, reason: 'site-excluded' } : POLICY);
    await run.starting;
    assert.equal(run.counts.loads, 0);
    assert.equal(run.counts.generate, 0);
  }
});

for (const method of ['pushState', 'replaceState']) test(`capture-time URL rejects a one-way ${method} before initial approval`, async context => {
  const run = fixture(context, { held: [1] });
  await run.touch();
  run.dom.window.history[method]({}, '', '/other');
  run.gates.get(1).resolve(POLICY);
  await run.starting;
  await settle();
  assert.equal(run.counts.generate, 0);
  assert.equal(run.counts.fill, 0);
});

for (const type of ['navigate', 'currententrychange']) test(`available Navigation API ${type} cancels a startup gesture`, async context => {
  const run = fixture(context, { held: [1], navigation: true });
  await run.touch();
  run.dom.window.navigation.dispatchEvent(new run.dom.window.Event(type));
  run.gates.get(1).resolve(POLICY);
  await run.starting;
  await settle();
  assert.equal(run.counts.generate, 0);
  await run.touch('#given');
  assert.equal(run.counts.fill, 1);
});

test('manual preview generation does not invalidate an independent inline policy read', async context => {
  const run = fixture(context, { held: [3] });
  await run.starting;
  await run.touch();
  const result = await run.manual({ protocol: 4, type: 'page-action', action: 'generate', args: {}, documentEpoch: 'epoch-1' },
    { id: 'unit', url: 'safari-web-extension://unit/popup.html' });
  assert.equal(result.ok, true);
  run.gates.get(3).resolve(POLICY);
  await settle();
  assert.equal(run.counts.generate, 2);
  assert.equal(run.counts.fill, 1);
});
