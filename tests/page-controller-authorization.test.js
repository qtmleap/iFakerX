import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import * as analyzer from '../extension/src/analyzer.ts';
import { generateCandidate, NAME_STYLES } from '../extension/src/generator.ts';
import { generatePhoneCandidate } from '../extension/src/phone.ts';
import { PHONE_DATA } from '../extension/phone-data.js';
import { module, origin, MARKUP, settle, basePolicy, allowed, isAllowedLocation, stubAnalyzer, deferred, messages, features, open, stubSession } from './helpers/page-controller.js';

test('inline scans cannot replace the manual popup preview with another form', async context => {
  let inlineAnalyzer;
  const page = await open(context, { html: '<form id="first"><input id="first-user" autocomplete="username"><input type="password" autocomplete="new-password"></form>',
    session: stubSession(), loadFeatures: () => features({ createController: options => { inlineAnalyzer = options.analyzer; return { start() {}, destroy() {} }; },
      generateCandidate: () => ({ username: 'synthetic-user' }) }) });
  assert.equal((await page.run('generate')).ok, true);
  assert.equal((await page.run('scan')).form, 'first');
  page.document.body.innerHTML = '<form id="replacement"><input id="replacement-user" autocomplete="username"><input type="password" autocomplete="new-password"></form>';
  assert.equal(inlineAnalyzer.scanDocument(page.document).ok, true);
  assert.equal((await page.run('fill')).ok, false);
  assert.equal(page.document.getElementById('replacement-user').value, '');
});

test('only raw intent and lifecycle listeners exist before the initial authorization resolves', async context => {
  const gate = deferred();
  const reads = [];
  const events = [];
  const dom = new JSDOM(MARKUP, { url: origin + '/', pretendToBeVisual: true });
  context.after(() => dom.window.close());
  const original = dom.window.document.addEventListener.bind(dom.window.document);
  dom.window.document.addEventListener = (name, ...args) => { events.push(name); original(name, ...args); };
  Object.defineProperty(dom.window.document, 'forms', { get() { reads.push('forms'); return []; } });
  let loads = 0;
  const pending = module.installPage({ document: dom.window.document, browserApi: { runtime: { onMessage: messages() } }, isAllowedLocation,
    createSession: () => ({ authorize: () => gate.promise, requestAddress: async () => ({}), close() {} }),
    loadFeatures: () => { loads += 1; return features(); } });
  await settle();
  assert.equal(loads, 0);
  assert.deepEqual(reads, []);
  assert.equal(events.some(name => ['input', 'change'].includes(name)), false);
  gate.resolve(allowed(basePolicy()));
  await pending;
  assert.equal(loads, 1);
});

test('denied, excluded, malformed, wrong-origin, epoch-less and stale first responses never load features', async context => {
  const good = allowed(basePolicy());
  const responses = [{ ok: false, reason: 'site-excluded' }, { ok: false, reason: 'scope-unconfirmed' }, { ok: false }, null, undefined,
    { ...good, origin: 'https://other.org' }, { ...good, documentEpoch: undefined }, { ...good, documentEpoch: '' }, { ...good, documentEpoch: 3 }, { ...good, ok: 'true' }];
  for (const response of responses) {
    const page = await open(context, { session: stubSession(response) });
    assert.equal(page.counts.loads, 0, JSON.stringify(response));
    assert.equal(page.onMessage.registered, false);
    assert.equal(page.result, undefined);
    assert.equal(page.document.head.children.length, 0);
  }
  const hidden = new JSDOM(MARKUP, { url: origin + '/', pretendToBeVisual: true });
  context.after(() => hidden.window.close());
  Object.defineProperty(hidden.window.document, 'visibilityState', { configurable: true, value: 'hidden' });
  let loads = 0;
  let authorizations = 0;
  const waiting = await module.installPage({ document: hidden.window.document, browserApi: { runtime: { onMessage: messages() } }, isAllowedLocation,
    createSession: () => ({ ...stubSession()(), authorize: async () => { authorizations += 1; return good; } }),
    loadFeatures: () => { loads += 1; return features(); } });
  await settle();
  assert.deepEqual([loads, authorizations], [0, 0]);
  waiting.destroy();
});

test('an allowed first response loads features exactly once and registers one manual listener', async context => {
  const page = await open(context, { session: stubSession() });
  assert.equal(page.counts.loads, 1);
  assert.equal(page.counts.sessions, 1);
  assert.equal(page.onMessage.registered, true);
  assert.equal(typeof page.result.destroy, 'function');
});

test('non-top, unsupported and missing-thunk documents never connect', async context => {
  const unsupported = await open(context, { url: 'https://example.org/', session: stubSession() });
  assert.equal(unsupported.counts.sessions, 0);
  const local = await open(context, { url: 'http://example.org:8769/', session: stubSession() });
  assert.equal(local.counts.sessions, 0);
  const frameHost = new JSDOM('<iframe></iframe>', { url: origin });
  context.after(() => frameHost.window.close());
  let sessions = 0;
  await module.installPage({ document: frameHost.window.document.querySelector('iframe').contentDocument, browserApi: {}, isAllowedLocation,
    createSession: () => { sessions += 1; return stubSession()(); }, loadFeatures: () => features() });
  assert.equal(sessions, 0);
  const dom = new JSDOM(MARKUP, { url: origin });
  context.after(() => dom.window.close());
  await module.installPage({ document: dom.window.document, browserApi: {}, isAllowedLocation, createSession: () => { sessions += 1; return stubSession()(); } });
  assert.equal(sessions, 0);
});

test('a feature loader that throws or returns an incomplete set stops the page without a controller', async context => {
  for (const loadFeatures of [() => { throw new Error('load-failed'); }, () => ({}), () => features({ createController: undefined }), () => features({ NAME_STYLES: null })]) {
    let closed = 0;
    const page = await open(context, { loadFeatures, session: () => ({ authorize: async () => allowed(basePolicy()), requestAddress: async () => ({}), close() { closed += 1; } }) });
    assert.equal(page.onMessage.registered, false);
    assert.equal(closed, 1);
  }
});

test('manual content uses its own candidate, reauthorizes every operation and caps the password policy', async context => {
  let enabled = true;
  let authorizations = 0;
  let filled;
  const policy = basePolicy();
  const page = await open(context, { html: '<form></form>',
    session: () => ({ authorize: async () => { authorizations += 1; return enabled ? allowed(policy) : { ok: false, reason: 'site-excluded' }; }, requestAddress: async () => ({}), close() {} }),
    loadFeatures: () => features({ analyzer: stubAnalyzer({ scanDocument: () => ({ ok: true, fields: [], skipped: [] }),
      fillScanned: (_document, values, options) => { filled = { values, options }; return { ok: true, filled: [] }; } }) }) });
  assert.equal((await page.run('generate')).ok, true);
  assert.equal((await page.run('scan')).ok, true);
  assert.equal((await page.run('fill', { fillPassword: true, fillTel: true })).ok, true);
  assert.equal(filled.values.username, 'synthetic-user');
  assert.equal(filled.options.fillPassword, false);
  assert.equal(filled.values.password, undefined);
  assert.ok(authorizations >= 5);
  enabled = false;
  const denied = await page.run('generate');
  assert.deepEqual([denied.ok, denied.reason], [false, 'site-excluded']);
});

for (const availability of ['valid', 'unavailable', 'changed-policy']) test(`manual phone generation handles ${availability} without stale writes`, async context => {
  const originalNow = Date.now;
  Date.now = () => Date.parse(JSON.parse(PHONE_DATA.payload).asOf + 'T00:00:00+09:00') + 86_400_000;
  context.after(() => { Date.now = originalNow; });
  let revision = 'rev:1';
  let filled;
  const page = await open(context, { session: () => ({ authorize: async () => allowed(basePolicy({ fillTel: true }), 'epoch-1', revision), requestAddress: async () => ({}), close() {} }),
    loadFeatures: () => features({
      generatePhoneCandidate: async () => {
        if (availability === 'changed-policy') revision = 'rev:2';
        return availability === 'unavailable' ? null : generatePhoneCandidate();
      },
      analyzer: stubAnalyzer({ fillScanned: (_document, values) => { filled = values; return { ok: true, filled: [] }; } })
    }) });
  assert.ok((await page.run('generate')).ok);
  assert.ok((await page.run('scan')).ok);
  const result = await page.run('fill', { fillTel: true });
  if (availability === 'changed-policy') {
    assert.equal(result.ok, false);
    assert.equal(filled, undefined);
  } else {
    assert.equal(result.ok, true);
    assert.equal(filled.username, 'synthetic-user');
    if (availability === 'unavailable') assert.equal(filled.tel, undefined);
    else {
      assert.match(filled.tel, /^070[1-9][0-9]{7}$/);
      assert.ok(JSON.parse(PHONE_DATA.payload).prefixes.includes(filled.tel.slice(0, 6)));
    }
  }
});

test('manual generation inspects authorized form options and keeps evidence internal', async context => {
  const requested = [];
  const operations = [];
  const generationOptions = Object.freeze({ usernameSeparator: '_', passwordHint: 'ignored' });
  const page = await open(context, { session: () => ({ authorize: async operation => {
    operations.push(operation); return allowed(basePolicy());
  }, requestAddress: async () => ({}), close() {} }), loadFeatures: () => features({
    analyzer: stubAnalyzer({ inspectDocument: document => ({ ...analyzer.inspectDocument(document),
      formEvidenceKey: 'form-a', generationOptions }) }),
    generateCandidate: options => { requested.push(options); return { username: 'synthetic_user', password: 'SyntheticPassword9' }; }
  }) });
  const result = await page.run('generate');
  assert.equal(result.ok, true);
  assert.deepEqual(requested, [{ nameStyle: 'any', usernameSeparator: '_', passwordHint: 'ignored' }]);
  assert.equal(JSON.stringify(result).includes('generationOptions'), false);
  assert.equal(JSON.stringify(result).includes('formEvidenceKey'), false);
  assert.deepEqual(operations, ['scan', 'generate', 'generate']);
});
