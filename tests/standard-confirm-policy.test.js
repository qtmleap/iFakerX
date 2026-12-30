import test from 'node:test';
import assert from 'node:assert/strict';
import * as analyzer from '../extension/src/analyzer.ts';
import { VALUES, MARKUP, POLICY, settle, deferred, fixture, loadClock, mountLoadForm, CUSTOM_PASSWORD_POLICY } from './helpers/standard-confirm.js';

test('input during preparation aborts instead of silently refreshing consent', async () => {
  const pending = deferred(); const run = fixture({ generate: () => pending.promise }); await run.controller.start(); await run.touch();
  run.document.querySelector('#given').dispatchEvent(run.event('input')); pending.resolve(VALUES); await settle(); await run.touch();
  assert.equal(run.counts.confirm, 0); assert.equal(run.counts.fill, 0);
});

test('addresses load only as needed; failures keep safe fields usable', async () => {
  const ordinary = fixture(); await ordinary.controller.start(); await ordinary.touch(); assert.equal(ordinary.counts.address, 0);
  const run = fixture({ markup: MARKUP.replace('</form>', '<input id="postal" autocomplete="postal-code"></form>'),
    address: () => { throw new Error('unavailable'); } }); await run.controller.start(); await run.touch();
  assert.equal(run.counts.fill, 1); assert.equal(run.document.querySelector('#postal').value, '');
});

test('final policy and partial write failures do not retry, and a failed generation only by another gesture', async () => {
  for (const failure of ['generate', 'policy', 'fill']) {
    const run = fixture({ ...(failure === 'generate' ? { generate: () => { throw new Error('failed'); } } : {}),
      ...(failure === 'policy' ? { readPolicy: current => current.counts.confirm ? Promise.reject(new Error('denied')) : POLICY } : {}),
      ...(failure === 'fill' ? { fill: () => ({ ok: false, reason: 'stale', filled: [] }) } : {}) });
    await run.controller.start(); await run.touch(); assert.equal(run.counts.generate, 1); await run.touch('#given');
    assert.equal(run.counts.generate, failure === 'generate' ? 2 : 1); assert.equal(run.counts.fill, failure === 'fill' ? 1 : 0);
  }
});

test('inline generation uses the authorized form snapshot options', async () => {
  const generationOptions = Object.freeze({ usernameSeparator: '_', passwordHint: 'ignored' });
  const run = fixture({ inspect: document => ({ ...analyzer.inspectDocument(document),
    formEvidenceKey: 'evidence-a', generationOptions }) });
  await run.controller.start();
  await run.touch();
  assert.deepEqual(run.generationOptions, [{ nameStyle: 'any', usernameSeparator: '_', passwordHint: 'ignored' }]);
  assert.equal(run.counts.fill, 1);
});

for (const moment of ['generation', 'confirmation']) test(`inline ${moment} evidence mutation discards the candidate`, async () => {
  const changeEvidence = current => { current.document.querySelector('form').setAttribute('data-evidence', 'changed'); };
  const run = fixture({ inspect: document => ({ ...analyzer.inspectDocument(document),
    formEvidenceKey: document.querySelector('form').getAttribute('data-evidence') || 'original', generationOptions: Object.freeze({}) }),
    ...(moment === 'generation' ? { generate: current => { changeEvidence(current); return VALUES; } } :
      { confirm: current => { changeEvidence(current); return true; } }) });
  await run.controller.start();
  await run.touch();
  assert.equal(run.counts.confirm, moment === 'generation' ? 0 : 1);
  assert.equal(run.counts.fill, 0);
  assert.equal(run.document.querySelector('#family').value, '');
});

for (const phase of ['authorizing', 'pending']) test(`unrelated focus or key events do not cancel load work while ${phase}`, async () => {
  const gate = deferred();
  const policy = { ...POLICY, trigger: 'load' };
  let reads = 0;
  const run = fixture({ policy, readPolicy: () => phase === 'authorizing' && ++reads === 2 ? gate.promise : policy,
    ...(phase === 'pending' ? { generate: () => gate.promise } : {}) });
  run.document.querySelector('#family').focus();
  const starting = run.controller.start();
  await settle();
  if (phase === 'authorizing') run.document.querySelector('#family').dispatchEvent(run.event('keydown', { key: 'a', code: 'KeyA' }));
  else run.document.querySelector('#family').blur();
  gate.resolve(phase === 'authorizing' ? policy : VALUES);
  await starting;
  await settle();
  assert.equal(run.counts.fill, 1);
});

for (const readiness of ['complete', 'loading']) test(`load waits for a late form after ${readiness} readiness and asks once`, async () => {
  let clock;
  const run = fixture({ markup: '<main>Loading</main>', loading: readiness === 'loading', observe: true, policy: { trigger: 'load' },
    confirm: current => {
      assert.ok(current.observers.filter(observer => observer.configuration?.characterData).every(observer => observer.disconnected));
      assert.equal(clock.pending, 0);
      return true;
    } });
  clock = loadClock(run);
  await run.controller.start();
  if (readiness === 'loading') {
    Object.defineProperty(run.document, 'readyState', { configurable: true, value: 'interactive' });
    run.document.dispatchEvent(run.event('DOMContentLoaded'));
    await settle();
  }
  assert.equal(run.counts.generate, 0);
  assert.equal(run.observers.length, 2);
  mountLoadForm(run);
  await clock.advance(500);
  assert.equal(run.counts.confirm, 1);
  assert.equal(run.counts.fill, 1);
  assert.equal(run.document.querySelector('#family').value, VALUES.family);
  assert.equal(run.counts.submit, 0);
  assert.ok(run.observers.every(observer => observer.disconnected));
  mountLoadForm(run);
  await clock.advance(6000);
  assert.equal(run.counts.generate, 1);
});

test('load retries when an existing form becomes eligible through attributes', async () => {
  const run = fixture({ markup: MARKUP.replace('autocomplete="new-password"', 'autocomplete="current-password"'), observe: true,
    policy: { trigger: 'load' } });
  const clock = loadClock(run);
  await run.controller.start();
  run.document.querySelector('#password').setAttribute('autocomplete', 'new-password');
  await clock.advance(500);
  assert.equal(run.counts.confirm, 1);
  assert.equal(run.counts.fill, 1);
});

test('canceling the late-form question leaves every field unchanged and never retries', async () => {
  const run = fixture({ markup: '<main>Loading</main>', observe: true, policy: { trigger: 'load' }, confirm: () => false });
  const clock = loadClock(run);
  await run.controller.start();
  mountLoadForm(run);
  await clock.advance(500);
  assert.equal(run.counts.confirm, 1);
  assert.equal(run.counts.fill, 0);
  assert.ok([...run.document.querySelectorAll('input')].every(control => control.value === ''));
  mountLoadForm(run);
  await clock.advance(6000);
  assert.equal(run.counts.confirm, 1);
  assert.equal(run.counts.generate, 1);
  assert.equal(clock.pending, 0);
  assert.ok(run.observers.every(observer => observer.disconnected));
});

test('load availability observation has one fixed deadline and bounded retry count during DOM churn', async () => {
  const run = fixture({ markup: '<main>Loading</main>', observe: true, policy: { trigger: 'load' } });
  const clock = loadClock(run);
  await run.controller.start();
  for (let iteration = 0; iteration < 60; iteration++) {
    run.document.body.dataset.tick = String(iteration);
    await clock.advance(100);
  }
  assert.ok(run.counts.inspect > 1);
  assert.ok(run.counts.inspect <= 11);
  assert.ok(run.counts.policy <= 12);
  const inspections = run.counts.inspect;
  mountLoadForm(run);
  await clock.advance(500);
  assert.equal(run.counts.inspect, inspections);
  assert.equal(run.counts.generate, 0);
  assert.equal(clock.pending, 0);
  assert.ok(run.observers.every(observer => observer.disconnected));
});

for (const action of ['input', 'change', 'hidden', 'settings', 'pagehide', 'hashchange', 'dialog', 'destroy']) {
  test(`waiting load work is permanently canceled by ${action}`, async () => {
    const run = fixture({ markup: '<input id="editing"><main>Loading</main>', observe: true, policy: { trigger: 'load' } });
    const clock = loadClock(run);
    await run.controller.start();
    assert.equal(run.observers.length, 2);
    if (['input', 'change'].includes(action)) run.document.querySelector('#editing').dispatchEvent(run.event(action));
    if (action === 'hidden') { await run.visibility('hidden'); await run.visibility('visible'); }
    if (action === 'settings') run.notifySettings();
    if (['pagehide', 'hashchange'].includes(action)) run.dom.window.dispatchEvent(run.event(action));
    if (action === 'dialog') run.document.body.insertAdjacentHTML('beforeend', '<dialog open>Other</dialog>');
    if (action === 'destroy') run.controller.destroy();
    await settle();
    mountLoadForm(run);
    await clock.advance(6000);
    assert.equal(run.counts.generate, 0);
    assert.equal(run.counts.address, 0);
    assert.equal(run.counts.confirm, 0);
    assert.equal(clock.pending, 0);
    assert.ok(run.observers.every(observer => observer.disconnected));
  });
}

for (const approved of [false, true]) test(`late-form retry waits for fresh authorization (${approved}) before inspection`, async () => {
  const gate = deferred();
  const policy = { ...POLICY, trigger: 'load' };
  const run = fixture({ markup: '<main>Loading</main>', observe: true, policy,
    readPolicy: current => current.counts.policy === 3 ? gate.promise : policy });
  const clock = loadClock(run);
  await run.controller.start();
  mountLoadForm(run);
  await clock.advance(500);
  assert.equal(run.counts.policy, 3);
  assert.equal(run.counts.inspect, 1);
  assert.equal(run.counts.generate, 0);
  for (let iteration = 0; iteration < 8; iteration++) run.document.body.dataset.tick = String(iteration);
  await clock.advance(500);
  assert.equal(run.counts.policy, 3);
  gate.resolve(approved ? policy : null);
  await settle();
  assert.equal(run.counts.fill, approved ? 1 : 0);
  assert.equal(run.counts.generate, approved ? 1 : 0);
  assert.equal(clock.pending, 0);
});

test('a retry authorization that resolves after the load deadline cannot revive work', async () => {
  const gate = deferred();
  const policy = { ...POLICY, trigger: 'load' };
  const run = fixture({ markup: '<main>Loading</main>', observe: true, policy,
    readPolicy: current => current.counts.policy === 3 ? gate.promise : policy });
  const clock = loadClock(run);
  await run.controller.start();
  mountLoadForm(run);
  await clock.advance(500);
  await clock.advance(5000);
  gate.resolve(policy);
  await settle();
  assert.equal(run.counts.inspect, 1);
  assert.equal(run.counts.generate, 0);
  assert.equal(clock.pending, 0);
  assert.ok(run.observers.every(observer => observer.disconnected));
});

for (const trigger of ['focus', 'manual']) test(`${trigger} mode never observes late form availability`, async () => {
  const run = fixture({ markup: '<main>Loading</main>', observe: true, policy: { trigger } });
  const clock = loadClock(run);
  await run.controller.start();
  mountLoadForm(run);
  await clock.advance(6000);
  assert.equal(run.counts.inspect, 0);
  assert.equal(run.counts.generate, 0);
  assert.equal(run.observers.length, 1);
  await run.touch();
  assert.equal(run.counts.fill, trigger === 'focus' ? 1 : 0);
});

test('load availability never observes forms or scans before initial policy authorization', async () => {
  const gate = deferred();
  const policy = { ...POLICY, trigger: 'load' };
  const run = fixture({ markup: '<main>Loading</main>', observe: true, policy,
    readPolicy: current => current.counts.policy === 1 ? gate.promise : policy });
  const clock = loadClock(run);
  const starting = run.controller.start();
  mountLoadForm(run);
  await clock.advance(1000);
  assert.equal(run.counts.inspect, 0);
  assert.equal(run.counts.generate, 0);
  assert.equal(run.observers.length, 1);
  assert.equal(clock.pending, 0);
  gate.resolve(policy);
  await starting;
  assert.equal(run.counts.fill, 1);
});

test('editing during the initial load action authorization consumes the attempt', async () => {
  const gate = deferred();
  const policy = { ...POLICY, trigger: 'load' };
  const run = fixture({ policy, observe: true, readPolicy: current => current.counts.policy === 2 ? gate.promise : policy });
  const clock = loadClock(run);
  const starting = run.controller.start();
  await settle();
  run.document.querySelector('#family').value = 'keep';
  run.document.querySelector('#family').dispatchEvent(run.event('input'));
  gate.resolve(policy);
  await starting;
  assert.equal(run.counts.generate, 0);
  assert.equal(run.document.querySelector('#family').value, 'keep');
  assert.equal(clock.pending, 0);
  assert.ok(run.observers.every(observer => observer.disconnected));
});

test('inline generation passes the approved policy after form hints so hints cannot override it', async () => {
  const run = fixture({ policy: { passwordPolicy: CUSTOM_PASSWORD_POLICY },
    inspect: document => ({ ...analyzer.inspectDocument(document), formEvidenceKey: 'e', generationOptions: Object.freeze({ usernameSeparator: '_', passwordPolicy: { length: 8 } }) }) });
  await run.controller.start(); await run.touch();
  assert.deepEqual(run.generationOptions, [{ nameStyle: 'any', usernameSeparator: '_', passwordPolicy: CUSTOM_PASSWORD_POLICY }]);
});

test('a malformed explicit policy stops the inline controller before generation', async () => {
  const run = fixture({ policy: { passwordPolicy: { ...CUSTOM_PASSWORD_POLICY, length: 7 } } });
  await run.controller.start(); await run.touch();
  assert.equal(run.counts.generate, 0); assert.equal(run.counts.fill, 0);
});

test('a nested policy change during generation discards the pending fill', async () => {
  const run = fixture({ policy: { passwordPolicy: CUSTOM_PASSWORD_POLICY },
    generate: current => { current.changePolicy({ ...POLICY, passwordPolicy: { ...CUSTOM_PASSWORD_POLICY, length: 13 } }); return { ...VALUES }; } });
  await run.controller.start(); await run.touch();
  assert.equal(run.counts.generate, 1); assert.equal(run.counts.fill, 0);
});
