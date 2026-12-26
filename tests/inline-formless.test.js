import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { installHmePage } from '../experimental/hme/selected-page.ts';
import { MARKUP, fixture, loadClock, mountLoadForm } from './helpers/standard-confirm.js';

// Startup reads the policy once to initialize and once before the first look at the page.
const STARTUP_READS = 2;
const LIVE_PAGE = '<main><h2 id=headline>News</h2><p id=ticker class=a>0</p><ul id=feed></ul></main>';

async function start(markup) {
  const run = fixture({ markup, observe: true, policy: { trigger: 'load' } });
  const clock = loadClock(run);
  await run.controller.start();
  assert.equal(run.counts.policy, STARTUP_READS);
  return { run, clock };
}

async function churn({ run, clock }, change, times = 40) {
  for (let tick = 0; tick < times; tick++) { change(run.document, tick); await clock.advance(100); }
}

const UNRELATED = {
  'text updates': (document, tick) => { document.querySelector('#ticker').firstChild.data = String(tick); },
  'attribute updates': (document, tick) => { document.querySelector('#ticker').className = `tick-${tick}`; },
  'added and removed items': (document, tick) => { document.querySelector('#feed').innerHTML = `<li>${tick}</li>`; }
};

for (const [name, change] of Object.entries(UNRELATED)) {
  test(`${name} never cost a policy read without a form`, async () => {
    const page = await start(LIVE_PAGE);
    await churn(page, change);
    assert.deepEqual([page.run.counts.policy, page.run.counts.inspect], [STARTUP_READS, 1]);
  });

  test(`${name} beside an unusable form never cost a policy read`, async () => {
    const page = await start(LIVE_PAGE + '<form role=search><input name=q></form>');
    await churn(page, change);
    assert.deepEqual([page.run.counts.policy, page.run.counts.inspect], [STARTUP_READS, 1]);
  });
}

test('headings, controls outside a form and page-state changes stay bounded without a form', async () => {
  const page = await start(LIVE_PAGE);
  await churn(page, (document, tick) => {
    document.querySelector('#headline').textContent = `News ${tick}`;
    document.querySelector('#feed').innerHTML = `<li><input name=q${tick}></li>`;
    document.body.className = `scroll-${tick}`;
  });
  assert.equal(page.run.counts.policy, STARTUP_READS + 1, 'Only the first page-state change is checked');
});

test('a form that arrives after long churn is still found and filled once', async () => {
  const page = await start(LIVE_PAGE);
  await churn(page, UNRELATED['text updates'], 30);
  mountLoadForm(page.run);
  await page.clock.advance(500);
  assert.deepEqual([page.run.counts.confirm, page.run.counts.fill], [1, 1]);
});

const REVEALS = {
  'a hidden wrapper is shown': [MARKUP.replace('<form>', '<div id=wrap style="display:none"><form>') + '</div>',
    document => { document.querySelector('#wrap').removeAttribute('style'); }],
  'a hiding style sheet is removed': ['<style id=veil>form { display: none }</style>' + MARKUP, document => { document.querySelector('#veil').remove(); }],
  'a control changes': [MARKUP.replace('new-password', 'current-password'),
    document => { document.querySelector('#password').setAttribute('autocomplete', 'new-password'); }],
  'a second signup form is removed': [MARKUP + '<div id=other><form><input autocomplete=username><input type=password autocomplete=new-password></form></div>',
    document => { document.querySelector('#other').remove(); }]
};
for (const [name, [markup, reveal]] of Object.entries(REVEALS)) test(`the form is retried when ${name}`, async () => {
  const { run, clock } = await start(markup);
  assert.equal(run.counts.generate, 0);
  reveal(run.document);
  await clock.advance(500);
  assert.deepEqual([run.counts.confirm, run.counts.fill], [1, 1]);
});

const event = () => { const listeners = []; return { addListener: listener => listeners.push(listener), emit: value => listeners.forEach(listener => listener(value)) }; };
const BINDING = { documentEpoch: 'epoch', revision: '11111111-1111-4111-8111-111111111111',
  policyRevision: '22222222-2222-4222-8222-222222222222', catalogRevision: '33333333-3333-4333-8333-333333333333' };
const ALIAS = 'fixture.alias@icloud.com';
const FORM = '<form><input type=email><input autocomplete=name></form>';

async function hmePage(context, { markup = '<main>News</main>', connect } = {}) {
  const dom = new JSDOM(markup, { url: 'https://one.example.org/register', pretendToBeVisual: true });
  const { window } = dom, { document } = window;
  // jsdom reports readiness on its own a little later; the tests decide when that happens.
  await new Promise(resolve => window.addEventListener('load', resolve));
  window.HTMLElement.prototype.getClientRects = () => [{ width: 100, height: 20 }];
  const requests = [];
  let connects = 0;
  const browserApi = { runtime: { connect: () => {
    connects++;
    if (connect) return connect();
    const port = { onMessage: event(), onDisconnect: event(), disconnect() {}, postMessage: message => {
      requests.push(message.type);
      queueMicrotask(() => port.onMessage.emit({ protocol: 1, type: 'response', requestId: message.requestId, ok: true, ...BINDING,
        ...(message.type === 'selected-fill' ? { alias: ALIAS } : {}) }));
    } };
    return port;
  } } };
  const controller = installHmePage({ document, browserApi,
    inspectRegistration: () => document.querySelector('form') ? { ok: true, form: document.querySelector('form'), formEvidenceKey: 'stable' } : { ok: false } });
  context.after(() => { controller.destroy(); window.close(); });
  return { window, document, controller, requests, connects: () => connects, settle: () => new Promise(resolve => setImmediate(resolve)),
    visibility: value => { Object.defineProperty(document, 'visibilityState', { configurable: true, value }); document.dispatchEvent(new window.Event('visibilitychange')); },
    fill: source => {
      const captured = controller.captureRegistration();
      document.querySelector('[autocomplete=name]').value = 'Test';
      controller.notifyStandardFill(captured, { ok: true, filled: ['name'] }, { source });
    } };
}

test('a page without a form never opens an HME port, even after tab switches', async context => {
  const page = await hmePage(context);
  page.document.dispatchEvent(new page.window.Event('DOMContentLoaded'));
  page.visibility('hidden');
  page.visibility('visible');
  assert.equal(await page.controller.prepareConfirm({ language: 'en', defaultMessage: 'default' }), 'default');
  assert.equal(page.connects(), 0);
});

test('a form parsed after document start opens the port once', async context => {
  const page = await hmePage(context, { markup: '' });
  assert.equal(page.connects(), 0);
  page.document.body.innerHTML = FORM;
  for (let repeat = 0; repeat < 2; repeat++) page.document.dispatchEvent(new page.window.Event('DOMContentLoaded'));
  await page.settle();
  assert.deepEqual([page.connects(), page.requests], [1, ['eligibility']]);
});

test('a late form connects on demand for the disclosure and for an automatic fill', async context => {
  for (const source of ['confirmed', 'automatic']) {
    const page = await hmePage(context);
    page.document.body.innerHTML = FORM;
    if (source === 'confirmed') assert.notEqual(await page.controller.prepareConfirm({ language: 'en', defaultMessage: 'default' }), 'default');
    page.fill(source);
    await page.settle();
    assert.deepEqual([page.connects(), page.requests], [1, ['eligibility', 'selected-fill']], source);
    assert.equal(page.document.querySelector('[type=email]').value, ALIAS, source);
  }
});

test('a manual fill on a late form never opens a port, and a failed connection is not repeated', async context => {
  const manual = await hmePage(context);
  manual.document.body.innerHTML = FORM;
  manual.fill('manual');
  await manual.settle();
  assert.equal(manual.connects(), 0);
  const failing = await hmePage(context, { connect: () => { throw new Error('no extension'); } });
  failing.document.body.innerHTML = FORM;
  for (let repeat = 0; repeat < 2; repeat++) { failing.fill('automatic'); await failing.settle(); }
  assert.equal(failing.connects(), 1);
  assert.equal(failing.document.querySelector('[type=email]').value, '');
});
