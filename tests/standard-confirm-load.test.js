import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import * as analyzer from '../extension/src/analyzer.ts';
import { createInlineController } from '../extension/src/inline-controller.ts';
import { VALUES, MARKUP, POLICY, settle, deferred, fixture } from './helpers/standard-confirm.js';

test('unapproved URLs and subframes never read policy or forms', async () => {
  for (const url of ['http://example.com/signup', 'https://localhost/signup']) {
    const run = fixture({ url }); await run.controller.start(); assert.equal(run.counts.policy, 0); assert.equal(run.counts.inspect, 0);
  }
  const dom = new JSDOM('<iframe></iframe>', { url: POLICY.origin }); let reads = 0;
  const controller = createInlineController({ document: dom.window.document.querySelector('iframe').contentDocument, analyzer,
    readPolicy: async () => { reads++; return POLICY; } });
  await controller.start(); assert.equal(reads, 0); controller.destroy(); dom.window.close();
});

test('load waits for readiness and synthetic readiness cannot bypass it', async () => {
  const run = fixture({ loading: true, policy: { trigger: 'load' } }); await run.controller.start();
  run.document.dispatchEvent(run.event('DOMContentLoaded')); await settle(); assert.equal(run.counts.generate, 0);
  Object.defineProperty(run.document, 'readyState', { configurable: true, value: 'interactive' });
  run.document.dispatchEvent(run.event('DOMContentLoaded')); run.document.dispatchEvent(run.event('DOMContentLoaded')); await settle();
  assert.equal(run.counts.confirm, 1); assert.equal(run.counts.fill, 1);
});

test('open dialogs and hidden documents never prepare or prompt', async () => {
  for (const options of [{ hidden: true }, { markup: MARKUP + '<dialog open>Other</dialog>' }]) {
    const run = fixture({ ...options, policy: { trigger: 'load' } }); await run.controller.start();
    assert.equal(run.counts.generate, 0); assert.equal(run.counts.confirm, 0);
  }
});

test('hidden focus work is discarded and fresh foreground gesture wins over late generation', async () => {
  const pending = deferred(); let generations = 0;
  const run = fixture({ generate: () => ++generations === 1 ? pending.promise : { ...VALUES, family: '佐藤' } });
  await run.controller.start(); await run.touch(); await run.visibility('hidden'); await run.visibility('visible');
  run.document.querySelector('#given').focus(); await settle(); assert.equal(run.counts.generate, 1);
  await run.touch('#given'); pending.resolve(VALUES); await settle();
  assert.equal(run.document.querySelector('#family').value, '佐藤'); assert.equal(run.counts.confirm, 1);
});

test('initially hidden focus needs foreground policy and a new gesture', async () => {
  const run = fixture({ hidden: true }); await run.controller.start(); await run.touch(); assert.equal(run.counts.policy, 0);
  await run.visibility('visible'); assert.equal(run.counts.generate, 0); await run.touch('#given'); assert.equal(run.counts.fill, 1);
});

test('load never revives after hiding initially, during readiness or during address work', async () => {
  for (const moment of ['initial', 'readiness', 'address']) {
    const pending = deferred(); const run = fixture({ hidden: moment === 'initial', loading: moment === 'readiness',
      markup: MARKUP.replace('</form>', '<input autocomplete="postal-code"></form>'), policy: { trigger: 'load' }, address: () => pending.promise });
    const starting = run.controller.start(); await settle(); if (moment !== 'initial') await run.visibility('hidden');
    await run.visibility('visible'); Object.defineProperty(run.document, 'readyState', { configurable: true, value: 'complete' });
    run.document.dispatchEvent(run.event('DOMContentLoaded')); pending.resolve({}); await starting; await settle();
    assert.equal(run.counts.confirm, 0, moment); assert.equal(run.counts.fill, 0, moment);
  }
});

test('old initial authorization cannot replace foreground policy', async () => {
  const pending = deferred(); let reads = 0;
  const run = fixture({ readPolicy: () => ++reads === 1 ? pending.promise : { ...POLICY, nameStyle: 'female' } });
  const starting = run.controller.start(); await settle(); await run.visibility('hidden'); await run.visibility('visible');
  pending.resolve({ ...POLICY, trigger: 'load', mode: 'auto', autoApproved: true }); await starting; await run.touch();
  assert.deepEqual(run.generationOptions, [{ nameStyle: 'female' }]); assert.equal(run.counts.confirm, 1);
});

for (const action of ['settings', 'pagehide', 'destroy', 'replace']) test(`pending generation cannot revive after ${action}`, async () => {
  const pending = deferred(); const run = fixture({ generate: () => pending.promise }); await run.controller.start(); await run.touch();
  if (action === 'settings') run.notifySettings(); if (action === 'pagehide') run.dom.window.dispatchEvent(run.event('pagehide'));
  if (action === 'destroy') run.controller.destroy(); if (action === 'replace') run.document.querySelector('form').outerHTML = MARKUP;
  pending.resolve(VALUES); await settle(); await run.touch('#given'); assert.equal(run.counts.confirm, 0); assert.equal(run.counts.fill, 0);
});

test('missed revocation is rejected after preparation before form reread or dialog', async () => {
  let inspections;
  const run = fixture({ generate: current => { inspections = current.counts.inspect; current.changePolicy(null); return VALUES; } });
  await run.controller.start(); await run.touch(); assert.equal(run.counts.inspect, inspections);
  assert.equal(run.counts.confirm, 0); assert.equal(run.counts.fill, 0);
});

for (const action of ['revoke', 'revision', 'style', 'href', 'origin', 'hidden', 'settings', 'pagehide', 'replace', 'value', 'structure', 'label', 'dialog']) {
  test(`OK does not authorize ${action} changes during the modal`, async () => {
    const run = fixture({ confirm: current => {
      if (action === 'revoke') current.changePolicy(null);
      if (action === 'revision') current.changePolicy({ ...POLICY, authorityRevision: 'new' });
      if (action === 'style') current.changePolicy({ ...POLICY, nameStyle: 'female' });
      if (action === 'href') current.dom.reconfigure({ url: `${POLICY.origin}/other` });
      if (action === 'origin') current.dom.reconfigure({ url: 'http://localhost:8769/signup' });
      if (action === 'hidden') void current.visibility('hidden'); if (action === 'settings') current.notifySettings();
      if (action === 'pagehide') current.dom.window.dispatchEvent(current.event('pagehide'));
      if (action === 'replace') current.document.querySelector('form').outerHTML = MARKUP;
      if (action === 'value') current.document.querySelector('#family').value = 'keep';
      if (action === 'structure') current.document.querySelector('#given').remove();
      if (action === 'label') current.document.querySelector('label').textContent = 'Other';
      if (action === 'dialog') current.document.body.insertAdjacentHTML('beforeend', '<dialog open>Other</dialog>'); return true;
    } });
    await run.controller.start(); await run.touch(); await run.touch('#username');
    assert.equal(run.counts.confirm, 1); assert.equal(run.counts.fill, 0); assert.equal(run.document.querySelector('#username').value, '');
  });
}

test('OK awaits fresh authorization and rechecks changes after it resolves', async () => {
  const pending = deferred(); const run = fixture({ readPolicy: current => current.counts.confirm ? pending.promise : POLICY });
  await run.controller.start(); await run.touch(); assert.equal(run.counts.fill, 0);
  run.document.querySelector('#family').value = 'keep'; pending.resolve(POLICY); await settle(); assert.equal(run.counts.fill, 0);
});

test('queued focus cannot repeat and native modal focus loss does not reject OK', async () => {
  const run = fixture({ confirm: current => { const target = current.document.querySelector('#given');
    current.dom.window.dispatchEvent(current.event('blur'));
    target.dispatchEvent(current.event('pointerdown')); target.focus(); return true; } });
  await run.controller.start(); await run.touch(); await run.touch('#given'); assert.equal(run.counts.confirm, 1); assert.equal(run.counts.fill, 1);
});

test('hiding after a dialog was shown consumes the attempt even after returning to foreground', async () => {
  const run = fixture({ confirm: current => { void current.visibility('hidden'); return true; } });
  await run.controller.start(); await run.touch(); await run.visibility('visible'); await run.touch('#given');
  assert.equal(run.counts.confirm, 1); assert.equal(run.counts.fill, 0);
});
