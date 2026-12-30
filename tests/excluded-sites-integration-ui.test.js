import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { initializeOptions } from '../extension/src/options.ts';
import { catalogs } from './fixtures/locales.js';
import { origin, defaults, nextTurn, fixture } from './helpers/excluded-sites-integration.js';

test('permission expiry without event, a new route and same-tab navigation to another origin cannot reuse manual candidate', async context => {
  for (const condition of ['expiry', 'route', 'navigation']) {
    const page = await fixture(context);
    page.evaluate();
    await page.settle();
    const target = await page.authority.targetFor(1, page.popup);
    assert.equal((await page.action('generate')).ok, true);
    assert.equal((await page.action('scan')).ok, true);
    if (condition === 'expiry') page.setGrant(false);
    else if (condition === 'navigation') page.setTab({ id: 1, url: 'http://127.0.0.1/signup' });
    else {
      page.dom.window.history.pushState({}, '', '/other');
      page.setTab({ id: 1, url: origin + '/other' });
      page.browserApi.tabs.onUpdated.emit(1, { url: origin + '/other' });
    }
    const writes = page.metrics.writes;
    assert.equal((await page.action('fill', {}, target.documentEpoch)).ok, false);
    assert.equal(page.metrics.writes, writes);
  }
});

test('background disconnect and pagehide permanently disable old built controller', async context => {
  for (const condition of ['disconnect', 'pagehide']) {
    const page = await fixture(context, { settings: { ...defaults(), siteOverrides: [{ origin, trigger: 'focus', mode: 'confirm',
      autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any' }] } });
    page.evaluate();
    await page.settle();
    const target = await page.authority.targetFor(1, page.popup);
    assert.equal(target.ok, true);
    if (condition === 'disconnect') page.disconnect();
    else page.dom.window.dispatchEvent(new page.dom.window.PageTransitionEvent('pagehide', { persisted: true }));
    page.dom.window.dispatchEvent(new page.dom.window.PageTransitionEvent('pageshow', { persisted: true }));
    assert.equal((await page.action('generate', {}, target.documentEpoch)).ok, false);
    assert.equal(page.metrics.randomCalls, 0);
  }
});

test('exclusion while address is pending tears down before ACK and drops delayed completion after removal', async context => {
  let releaseAddress;
  const addressGate = new Promise(resolve => { releaseAddress = resolve; });
  const page = await fixture(context, { addressGate, settings: { ...defaults(), siteOverrides: [{ origin, trigger: 'focus', mode: 'confirm',
    autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any' }] } });
  page.evaluate();
  await page.settle();
  const generation = page.action('generate');
  await page.addressStarted;
  const saved = await page.change({ type: 'exclude-add', origin });
  assert.deepEqual(saved.stop, { acknowledged: 1, reloadNeeded: 0 });
  const stoppedMetrics = { ...page.metrics };
  await page.change({ type: 'exclude-remove', origin });
  releaseAddress();
  assert.equal((await generation).ok, false);
  await nextTurn();
  assert.deepEqual(page.metrics, stoppedMetrics);
  assert.equal(page.metrics.writes, 0);
});

test('failed exclusion persistence never revives an old authorized controller', async context => {
  const page = await fixture(context, { writeFailure: true, settings: { ...defaults(), siteOverrides: [{ origin, trigger: 'focus', mode: 'confirm',
    autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any' }] } });
  page.evaluate();
  await page.settle();
  const target = await page.authority.targetFor(1, page.popup);
  assert.equal((await page.action('generate')).ok, true);
  assert.equal((await page.action('scan')).ok, true);
  await assert.rejects(page.change({ type: 'exclude-add', origin }));
  assert.equal((await page.action('fill', {}, target.documentEpoch)).ok, false);
  assert.equal(page.metrics.writes, 0);
});

test('exclusion accepted at confirmation prevents the built controller from writing after OK', async context => {
  const settings = defaults();
  settings.siteOverrides.push({ origin, trigger: 'load', mode: 'confirm', autoApproved: false,
    fillPassword: false, fillTel: false, nameStyle: 'any' });
  const page = await fixture(context, { settings });
  const before = await page.authority.getState();
  let change;
  let confirmedResolve;
  const confirmed = new Promise(resolve => { confirmedResolve = resolve; });
  page.dom.window.confirm = () => {
    change = page.authority.changePolicy({ type: 'exclude-add', origin, expectedRevision: before.revision }, page.ui);
    confirmedResolve();
    return true;
  };
  page.evaluate();
  await confirmed;
  assert.equal((await change).saved, true);
  await nextTurn();
  assert.equal(page.metrics.writes, 0);
  assert.ok(page.controls.every(input => input.value === ''));
});

test('actual options commands persist exclusions through real background and report acknowledged teardown', async context => {
  const page = await fixture(context, { settings: { ...defaults(), siteOverrides: [{ origin, trigger: 'focus', mode: 'confirm',
    autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any' }] } });
  page.evaluate();
  await page.settle();
  const options = new JSDOM(fs.readFileSync(new URL('../extension/options.html', import.meta.url), 'utf8'));
  context.after(() => options.window.close());
  let pending = Promise.resolve();
  const browser = { runtime: { sendMessage(message) {
    assert.equal(message.protocol, 4);
    pending = Promise.resolve(page.browserApi.runtime.onMessage.emit(message, page.ui)[0]);
    return pending;
  } } };
  await initializeOptions({ document: options.window.document, browser, isTrusted: () => true, language: 'ja', catalogs });
  const document = options.window.document;
  document.getElementById('exclude-origin').value = origin + '/signup';
  document.getElementById('exclude-form').dispatchEvent(new options.window.Event('submit', { cancelable: true }));
  await pending;
  await nextTurn();
  assert.deepEqual((await page.authority.getState()).settings.excludedOrigins, [origin]);
  assert.match(document.getElementById('status').textContent, /保存済み.*停止を確認/);
  assert.equal((await page.action('generate')).ok, false);
  assert.equal(page.metrics.randomCalls, 0);
});
