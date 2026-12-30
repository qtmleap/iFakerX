// Pages that change their own address: the document goes on, the work for the old address does not.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as analyzer from '../extension/src/analyzer.ts';
import { generateCandidate, NAME_STYLES } from '../extension/src/generator.ts';
import { createInlineController } from '../extension/src/inline-controller.ts';
import { installPage } from '../extension/src/page-controller.ts';
import { origin, defaults, nextTurn, fixture as authorityFixture } from './helpers/excluded-sites-integration.js';
import { deferred, fixture, loadClock, MARKUP, mountLoadForm, POLICY, settle, VALUES } from './helpers/standard-confirm.js';

const turns = async () => { for (let turn = 0; turn < 25; turn += 1) await nextTurn(); };
const family = run => run.document.querySelector('#family').value;

/** Changes the address as a router does. Only a browser with the Navigation API tells the page script of it. */
function route(run, url, { method = 'pushState', event } = {}) {
  run.dom.window.history[method]({}, '', url);
  if (event) run.dom.window.dispatchEvent(new run.dom.window.Event(event));
  run.dom.window.navigation?.dispatchEvent(new run.dom.window.Event('currententrychange'));
}

const withNavigation = run => { Object.defineProperty(run.dom.window, 'navigation', { value: new run.dom.window.EventTarget() }); return run; };

async function installed(context, { trigger = 'focus', navigation = false, generate = options => generateCandidate(options), confirm = () => true } = {}) {
  const settings = { ...defaults(), siteOverrides: [{ origin, trigger, mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any' }] };
  const page = await authorityFixture(context, { settings });
  if (navigation) withNavigation(page);
  const report = url => { page.setTab({ id: 1, url }); page.browserApi.tabs.onUpdated.emit(1, { url }); };
  const awayAndBack = () => { for (const url of ['/other', '/signup']) { route(page, url); report(origin + url); } };
  page.dom.window.confirm = () => confirm(awayAndBack);
  const isTrusted = event => event?.testTrusted === true;
  const result = await installPage({ document: page.document, browserApi: page.dom.window.browser, isAllowedLocation: analyzer.isAllowedLocation, isTrusted,
    loadFeatures: () => ({ analyzer, NAME_STYLES, generateCandidate: options => generate(options, awayAndBack),
      createController: options => createInlineController({ ...options, isTrusted }) }) });
  context.after(() => result.destroy());
  await turns();
  const touch = async selector => {
    const target = page.document.querySelector(selector);
    for (const type of ['pointerdown', 'focusin']) {
      const event = new page.dom.window.Event(type, { bubbles: true });
      Object.defineProperty(event, 'testTrusted', { value: true });
      target.dispatchEvent(event);
      if (type === 'pointerdown') target.focus();
    }
    await turns();
  };
  return { page, touch, report, awayAndBack };
}

for (const navigation of [true, false]) for (const trigger of ['focus', 'load']) for (const reported of ['before', 'after']) {
  test(`real authority fills the form of a new route (${trigger}, Navigation API ${navigation}, tab update ${reported} the first gesture)`, async context => {
    const { page, touch, report } = await installed(context, { trigger, navigation });
    if (trigger === 'focus') await touch('input');
    assert.notEqual(page.controls[0].value, '');
    page.document.querySelector('form').remove();
    route(page, '/join?step=1');
    if (reported === 'before') report(origin + '/join?step=1'); else page.setTab({ id: 1, url: origin + '/join?step=1' });
    mountLoadForm(page);
    await touch('#family');
    if (reported === 'after') report(origin + '/join?step=1');
    await turns();
    assert.notEqual(family(page), '');
    assert.equal(page.document.querySelector('#password').value, '');
    assert.equal(page.metrics.connects, 1);
    assert.equal((await page.action('generate')).ok, true);
  });
}

test('a tab that leaves the origin stops the document for good, also when it seems to return', async context => {
  const { page, touch, report } = await installed(context, { navigation: true });
  const target = await page.authority.targetFor(1, page.popup);
  report('http://127.0.0.1/signup');
  await turns();
  report(origin + '/signup');
  route(page, '/join');
  await touch('input');
  assert.equal(page.metrics.writes, 0);
  assert.equal(page.metrics.randomCalls, 0);
  assert.equal((await page.action('generate', {}, target.documentEpoch)).ok, false);
  assert.equal((await page.authority.targetFor(1, page.popup)).ok, false);
});

for (const navigation of [true, false]) test(`a prepared popup candidate does not survive a new route (Navigation API ${navigation})`, async context => {
  for (const away of [['/join'], ['/join', '/signup']]) {
    const { page, report } = await installed(context, { trigger: 'manual', navigation });
    assert.equal((await page.action('generate')).ok, true);
    assert.equal((await page.action('scan')).ok, true);
    const writes = page.metrics.writes;
    for (const url of away) { route(page, url); report(origin + url); }
    assert.deepEqual(await page.action('fill'), { ok: false, reason: 'stale' });
    assert.equal(page.metrics.writes, writes);
    assert.equal((await page.action('generate')).ok, true);
    assert.equal((await page.action('scan')).ok, true);
    assert.equal((await page.action('fill')).ok, true);
    assert.ok(page.metrics.writes > writes);
  }
});

for (const trigger of ['focus', 'load']) for (const gap of ['generation', 'confirmation']) {
  test(`leaving and returning during ${gap} ends that ${trigger} attempt without the Navigation API, and the next one fills`, async context => {
    let generated = 0, confirmed = 0;
    const { page, touch } = await installed(context, { trigger,
      generate: async (options, leave) => {
        const family = ++generated > 1 ? '新' : '旧';
        await nextTurn();
        if (generated === 1 && gap === 'generation') leave();
        return { ...VALUES, family };
      },
      confirm: leave => { if (++confirmed === 1 && gap === 'confirmation') leave(); return true; } });
    const asked = gap === 'confirmation' ? 1 : 0;
    if (trigger === 'focus') await touch('input');
    if (trigger === 'focus') {
      assert.deepEqual([generated, confirmed, page.metrics.writes], [1, asked, 0]);
      await touch('input');
    }
    assert.deepEqual([generated, confirmed, page.controls[0].value], [2, asked + 1, '新']);
    assert.equal(page.metrics.connects, 1);
  });
}

test('without the Navigation API a gesture counts only when it was made after the page returned', async context => {
  const { page, touch, awayAndBack } = await installed(context);
  const gate = deferred(), { contains } = page.browserApi.permissions;
  page.browserApi.permissions.contains = async query => { await gate.promise; return contains(query); };
  await touch('input');
  awayAndBack();
  gate.resolve();
  await turns();
  assert.deepEqual([page.metrics.randomCalls, page.metrics.writes], [0, 0]);
  await touch('input');
  assert.notEqual(page.controls[0].value, '');

  const idle = await installed(context);
  idle.awayAndBack();
  await idle.touch('input');
  assert.notEqual(idle.page.controls[0].value, '');
});

test('leaving and returning while the popup generates makes that candidate stale without the Navigation API', async context => {
  const gate = deferred();
  let generated = 0;
  const { page, awayAndBack } = await installed(context, { trigger: 'manual', generate: () => ++generated > 1 ? VALUES : gate.promise });
  const pending = page.action('generate');
  await turns();
  awayAndBack();
  gate.resolve(VALUES);
  assert.deepEqual(await pending, { ok: false, reason: 'stale' });
  assert.deepEqual(await page.action('fill'), { ok: false, reason: 'stale' });
  assert.equal((await page.action('generate')).ok, true);
  awayAndBack();
  assert.deepEqual(await page.action('scan'), { ok: false, reason: 'stale' });
  assert.equal(page.metrics.writes, 0);
  for (const action of ['generate', 'scan', 'fill']) assert.equal((await page.action(action)).ok, true, action);
  assert.equal(page.controls[0].value, VALUES.family);
});

for (const change of [{ method: 'pushState' }, { method: 'replaceState' }, { event: 'popstate' }, { url: '/signup#/join', event: 'hashchange' }]) {
  test(`a new route after a finished fill starts anew by ${JSON.stringify(change)}`, async () => {
    const run = fixture();
    await run.controller.start(); await run.touch();
    assert.equal(run.counts.fill, 1);
    route(run, change.url ?? '/join', change);
    mountLoadForm(run);
    await run.touch();
    assert.deepEqual([run.counts.confirm, run.counts.fill, family(run)], [2, 2, VALUES.family]);
    await run.touch('#given');
    assert.equal(run.counts.confirm, 2, 'and is finished in its turn');
  });
}

for (const gap of ['generation', 'policy', 'confirmation']) for (const navigation of [true, false]) {
  test(`a route change during ${gap} cancels the fill (Navigation API ${navigation})`, async () => {
    const gate = deferred();
    let held = true;
    const run = fixture({
      ...(gap === 'generation' ? { generate: () => held ? gate.promise : VALUES } : {}),
      ...(gap === 'policy' ? { readPolicy: current => held && current.counts.generate ? gate.promise : Promise.resolve(POLICY) } : {}),
      ...(gap === 'confirmation' ? { confirm: current => { if (held) route(current, '/join'); return true; } } : {}) });
    if (navigation) withNavigation(run);
    await run.controller.start(); await run.touch();
    if (gap !== 'confirmation') route(run, '/join');
    gate.resolve(gap === 'policy' ? POLICY : VALUES);
    await settle();
    held = false;
    await run.touch('#given');
    const asked = gap === 'confirmation' ? 1 : 0;
    assert.deepEqual([run.counts.confirm, run.counts.fill, family(run)], [asked, 0, ''], 'the form it was meant for is left alone');
    mountLoadForm(run);
    await run.touch();
    assert.deepEqual([run.counts.confirm, run.counts.fill, family(run)], [asked + 1, 1, VALUES.family]);
  });
}

test('a form that was declined or typed into is not offered again when only the address changes', async () => {
  const declined = withNavigation(fixture({ confirm: () => false }));
  await declined.controller.start(); await declined.touch();
  route(declined, '#terms');
  await declined.touch('#given');
  assert.equal(declined.counts.confirm, 1);

  const typed = withNavigation(fixture({ policy: { trigger: 'load' }, generate: () => new Promise(() => {}) }));
  void typed.controller.start(); await settle();
  typed.document.querySelector('#family').dispatchEvent(typed.event('input'));
  route(typed, '?family=a', { method: 'replaceState' });
  await settle();
  assert.deepEqual([typed.counts.generate, typed.counts.confirm], [1, 0]);
});

/** Replaces the controls of the form and keeps the form itself, as a router does that renders the next step into it. */
function replaceControls(run) {
  const form = run.document.querySelector('form'), next = run.document.createElement('div');
  next.innerHTML = MARKUP;
  form.replaceChildren(...next.firstElementChild.childNodes);
  for (const control of form.querySelectorAll('input,button,label')) {
    control.getBoundingClientRect = () => ({ left: 10, top: 10, right: 180, bottom: 38, width: 170, height: 28 });
  }
}

for (const trigger of ['focus', 'load']) for (const gap of ['generation', 'confirmation']) {
  test(`controls that replace others in the same form during ${gap} are offered at the new route (${trigger})`, async () => {
    const gate = deferred();
    const run = withNavigation(fixture({ policy: { trigger }, generate: ({ counts }) => gap === 'generation' && counts.generate === 1 ? gate.promise : VALUES,
      confirm: ({ counts }) => { if (gap === 'generation' || counts.confirm > 1) return true; replaceControls(run); return false; } }));
    const form = run.document.querySelector('form');
    void run.controller.start(); await settle();
    if (trigger === 'focus') await run.touch();
    assert.equal(run.counts.generate, 1);
    if (gap === 'generation') replaceControls(run);
    route(run, '/join');
    gate.resolve(VALUES);
    await settle();
    if (trigger === 'focus') { assert.equal(run.counts.fill, 0); await run.touch(); }
    assert.deepEqual([run.counts.fill, family(run), run.document.querySelector('form') === form], [1, VALUES.family, true]);
    const { confirm } = run.counts;
    route(run, '#terms');
    await run.touch('#given');
    assert.deepEqual([run.counts.confirm, run.counts.fill], [confirm, 1], 'and are finished in their turn');
  });

  if (gap === 'confirmation') test(`unchanged controls of a declined or finished fill stay left alone at a new route (${trigger})`, async () => {
    for (const approve of [true, false]) {
      const run = withNavigation(fixture({ policy: { trigger }, confirm: () => approve }));
      await run.controller.start();
      if (trigger === 'focus') await run.touch();
      for (const control of run.document.querySelectorAll('input')) control.value = '';
      route(run, '/join');
      await run.touch('#given');
      assert.deepEqual([run.counts.confirm, run.counts.fill, family(run)], [1, approve ? 1 : 0, '']);
    }
  });
}

test('a load attempt waits for the form of the new route', async () => {
  const run = withNavigation(fixture({ policy: { trigger: 'load' } })), clock = loadClock(run);
  await run.controller.start();
  assert.equal(run.counts.fill, 1);
  route(run, '/join');
  await clock.advance(1000);
  assert.equal(run.counts.fill, 1);
  mountLoadForm(run);
  await clock.advance(1000);
  assert.deepEqual([run.counts.fill, family(run), clock.pending], [2, VALUES.family, 0]);
});

test('another origin, new settings, pagehide and destroy end every route', async () => {
  for (const end of ['origin', 'settings', 'pagehide', 'destroy']) for (const finished of [false, true]) {
    const run = withNavigation(fixture());
    await run.controller.start();
    if (finished) await run.touch();
    const { confirm } = run.counts;
    if (end === 'origin') { run.dom.reconfigure({ url: 'http://localhost:8769/signup' }); await run.touch('#given'); }
    if (end === 'settings') run.notifySettings();
    if (end === 'pagehide') run.dom.window.dispatchEvent(run.event('pagehide'));
    if (end === 'destroy') run.controller.destroy();
    if (end === 'origin') run.dom.reconfigure({ url: `${POLICY.origin}/signup` });
    const { policy } = run.counts;
    route(run, '/join');
    mountLoadForm(run, MARKUP);
    await run.touch();
    assert.deepEqual([run.counts.confirm, run.counts.policy], [confirm, policy], `${end} ${finished}`);
  }
});

test('a page hidden while its route changes starts anew once it is shown', async () => {
  const run = withNavigation(fixture());
  await run.controller.start(); await run.touch();
  await run.visibility('hidden');
  route(run, '/join');
  mountLoadForm(run);
  await settle();
  const { policy } = run.counts;
  await run.visibility('visible');
  assert.ok(run.counts.policy > policy);
  await run.touch();
  assert.equal(run.counts.fill, 2);
});
