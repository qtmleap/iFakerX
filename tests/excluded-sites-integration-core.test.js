import test from 'node:test';
import assert from 'node:assert/strict';
import { installPage } from '../extension/src/page-controller.ts';
import { createInlineController } from '../extension/src/inline-controller.ts';
import * as analyzer from '../extension/src/analyzer.ts';
import { generateCandidate, NAME_STYLES } from '../extension/src/generator.ts';
import { origin, defaults, nextTurn, RAW_EVENTS, fixture } from './helpers/excluded-sites-integration.js';

for (const [name, options] of [
  ['excluded', { settings: { ...defaults(), excludedOrigins: [origin] } }],
  ['invalid', { settings: { version: 99 } }],
  ['unreadable', { readFailure: true }],
  ['denied', { grant: false }],
]) test(`built product and real authority remain inert when ${name}`, async context => {
  const page = await fixture(context, options);
  page.evaluate();
  for (const target of [page.controls[0], page.label]) for (const type of ['pointerdown', 'focusin']) {
    target.dispatchEvent(new page.dom.window.Event(type, { bubbles: true }));
  }
  page.controls[0].dispatchEvent(new page.dom.window.KeyboardEvent('keydown', { bubbles: true, key: 'Tab', code: 'Tab' }));
  page.dialog.setAttribute('open', '');
  page.dialog.removeAttribute('open');
  await page.settle();
  assert.equal(page.metrics.connects, 1);
  assert.deepEqual({ ...page.metrics, connects: 0 }, {
    queries: 0, formListeners: 3, observers: 1, randomCalls: 0, broker: 0, writes: 0, connects: 0,
  });
  assert.deepEqual(page.boundary.events.map(event => event.type).sort(), RAW_EVENTS);
  assert.ok(page.boundary.events.every(event => event.capture === true && event.removed));
  assert.equal(page.boundary.observers.length, 1);
  const observation = page.boundary.observers[0];
  assert.equal(observation.target, page.document);
  assert.deepEqual(observation.options, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
  assert.equal(observation.disconnected, true);
  assert.ok(page.boundary.deliveries > 0);
  assert.deepEqual(page.boundary.accesses, { labels: 0, labelControls: 0, layout: 0, values: 0 });
  const deliveries = page.boundary.deliveries;
  page.dialog.setAttribute('open', '');
  page.dialog.removeAttribute('open');
  page.controls[0].dispatchEvent(new page.dom.window.Event('pointerdown', { bubbles: true }));
  page.controls[0].dispatchEvent(new page.dom.window.Event('focusin', { bubbles: true }));
  await nextTurn();
  assert.equal(page.boundary.deliveries, deliveries);
  assert.deepEqual(page.boundary.accesses, { labels: 0, labelControls: 0, layout: 0, values: 0 });
  assert.equal((await page.action('generate')).ok, false);
  assert.ok(page.controls.every(input => input.value === ''));
  assert.equal(page.document.head.children.length, 0);
});

test('confirmed unlisted permitted site supports manual flow without passwords or submission', async context => {
  const page = await fixture(context);
  page.evaluate();
  page.evaluate();
  await page.settle();
  const generated = await page.action('generate');
  assert.equal(generated.ok, true);
  assert.equal(page.metrics.connects, 1);
  assert.equal(page.metrics.broker, 1);
  assert.ok(page.metrics.randomCalls > 0);
  assert.equal((await page.action('scan')).ok, true);
  assert.equal((await page.action('fill')).ok, true);
  assert.notEqual(page.controls[0].value, '');
  assert.notEqual(page.controls[1].value, '');
  assert.equal(page.controls[2].value, '');
});

for (const observed of [true, false]) for (const method of ['pushState', 'replaceState']) test(`${method} away and back drops the startup gesture but keeps the document (Navigation API ${observed})`, async context => {
  let release;
  const authorizationGate = new Promise(resolve => { release = resolve; });
  const settings = defaults();
  settings.siteOverrides.push({ origin, trigger: 'focus', mode: 'confirm', autoApproved: false,
    fillPassword: false, fillTel: false, nameStyle: 'any' });
  const page = await fixture(context, { settings, authorizationGate });
  const trusted = event => event?.testTrusted === true;
  const navigation = new page.dom.window.EventTarget();
  if (observed) Object.defineProperty(page.dom.window, 'navigation', { value: navigation });
  const installing = installPage({ document: page.document, browserApi: page.dom.window.browser,
    isAllowedLocation: analyzer.isAllowedLocation, isTrusted: trusted,
    loadFeatures: () => ({ analyzer, NAME_STYLES, generateCandidate: options => generateCandidate({ ...options, crypto: page.dom.window.crypto }),
      createController: options => createInlineController({ ...options, isTrusted: trusted }) }) });
  await page.initialAuthorization;
  const touch = () => {
    for (const type of ['pointerdown', 'focusin']) {
      const event = new page.dom.window.Event(type, { bubbles: true });
      Object.defineProperty(event, 'testTrusted', { value: true });
      page.controls[0].dispatchEvent(event);
      if (type === 'pointerdown') page.controls[0].focus();
    }
  };
  touch();
  for (const pathname of ['/other', '/signup']) {
    page.dom.window.history[method]({}, '', pathname);
    navigation.dispatchEvent(new page.dom.window.Event('currententrychange'));
    const tab = { id: 1, url: page.document.location.href };
    page.setTab(tab);
    page.browserApi.tabs.onUpdated.emit(1, { url: tab.url }, tab);
  }
  assert.equal(page.document.location.href, origin + '/signup');
  release();
  await page.settle();
  const installed = await installing;
  context.after(() => installed.destroy());
  await nextTurn();
  assert.equal(page.metrics.randomCalls, 0);
  assert.equal(page.metrics.broker, 0);
  assert.equal(page.metrics.writes, 0);
  touch();
  for (let turn = 0; turn < 20; turn += 1) await nextTurn();
  assert.notEqual(page.controls[0].value, '', 'a gesture made at the address that is shown still fills');
  assert.ok(page.boundary.events.every(event => event.removed));
  assert.equal(page.boundary.observers[0].disconnected, true);
});

for (const returned of [true, false]) test(`a startup gesture at another route ${returned ? 'is dropped once the page leaves that route and returns' : 'counts while the page stays there'} without the Navigation API`, async context => {
  let release, confirmations = 0;
  const authorizationGate = new Promise(resolve => { release = resolve; });
  const settings = { ...defaults(), siteOverrides: [{ origin, trigger: 'focus', mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any' }] };
  const page = await fixture(context, { settings, authorizationGate });
  page.dom.window.confirm = () => { confirmations += 1; return true; };
  assert.equal(page.dom.window.navigation, undefined);
  const isTrusted = event => event?.testTrusted === true;
  const installing = installPage({ document: page.document, browserApi: page.dom.window.browser, isAllowedLocation: analyzer.isAllowedLocation, isTrusted,
    loadFeatures: () => ({ analyzer, NAME_STYLES, generateCandidate: options => generateCandidate({ ...options, crypto: page.dom.window.crypto }),
      createController: options => createInlineController({ ...options, isTrusted }) }) });
  await page.initialAuthorization;
  const navigate = pathname => {
    page.dom.window.history.pushState({}, '', pathname);
    const tab = { id: 1, url: origin + pathname };
    page.setTab(tab);
    page.browserApi.tabs.onUpdated.emit(1, { url: tab.url }, tab);
  };
  const touch = () => {
    for (const type of ['pointerdown', 'focusin']) {
      const event = new page.dom.window.Event(type, { bubbles: true });
      Object.defineProperty(event, 'testTrusted', { value: true });
      page.controls[0].dispatchEvent(event);
      if (type === 'pointerdown') page.controls[0].focus();
    }
  };
  const turns = async () => { for (let turn = 0; turn < 25; turn += 1) await nextTurn(); };
  navigate('/join');
  touch();
  if (returned) for (const pathname of ['/other', '/join']) navigate(pathname);
  assert.equal(page.document.activeElement, page.controls[0]);
  release();
  const installed = await installing;
  context.after(() => installed.destroy());
  await turns();
  if (returned) {
    const { randomCalls, broker, writes } = page.metrics;
    assert.deepEqual({ randomCalls, broker, writes, confirmations }, { randomCalls: 0, broker: 0, writes: 0, confirmations: 0 });
    touch();
    await turns();
  }
  assert.equal(confirmations, 1);
  assert.notEqual(page.controls[0].value, '');
});

test('live exclusion acknowledges teardown, preserves values and removal cannot revive document', async context => {
  const page = await fixture(context);
  page.evaluate();
  await page.settle();
  const target = await page.authority.targetFor(1, page.popup);
  assert.equal(target.ok, true);
  assert.equal((await page.action('generate')).ok, true);
  assert.equal((await page.action('scan')).ok, true);
  page.controls[0].value = '既存値';
  const saved = await page.change({ type: 'exclude-add', origin });
  assert.equal(saved.saved, true);
  assert.deepEqual(saved.stop, { acknowledged: 1, reloadNeeded: 0 });
  assert.equal(page.controls[0].value, '既存値');
  const baseline = { ...page.metrics };
  await page.change({ type: 'exclude-remove', origin });
  assert.equal((await page.action('fill', {}, target.documentEpoch)).ok, false);
  page.dom.window.dispatchEvent(new page.dom.window.PageTransitionEvent('pageshow', { persisted: true }));
  page.evaluate();
  await nextTurn();
  assert.deepEqual(page.metrics, baseline);
});
