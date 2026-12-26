import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { defaultSettings } from '../extension/src/site-settings.ts';
import { buildHmeScripts } from '../experimental/hme/build.ts';

const event = () => {
  const listeners = [];
  return { addListener: listener => listeners.push(listener), emit: async value => { for (const listener of listeners) await listener(value); } };
};
const revision = '11111111-1111-4111-8111-111111111111';
const policyRevision = '22222222-2222-4222-8222-222222222222';
const catalogRevision = '33333333-3333-4333-8333-333333333333';
const siteRulesRevision = '44444444-4444-4444-8444-444444444444';
const alias = 'fixture.alias@icloud.com';
const profile = { kind: 'permission-scoped-https' };

async function harness(options = {}) {
  const { installHmeBackground } = await import('../experimental/hme/selected-background.ts');
  const settings = defaultSettings();
  const preferences = { schemaVersion: 1, revision, enabled: true };
  const siteRules = { schemaVersion: 1, revision: siteRulesRevision, excludedOrigins: [] };
  const tabs = new Map([[1, { id: 1, url: 'https://one.example.org/register', active: true, incognito: false }],
    [2, { id: 2, url: 'https://two.example.org/register', active: true, incognito: false }]]);
  const browserApi = { runtime: { id: 'ours', onConnect: event() }, tabs: { get: async id => tabs.get(id), onUpdated: event(), onRemoved: event(),
    create: () => { throw new Error('Web broker prohibited'); }, remove: () => { throw new Error('Web broker prohibited'); } },
  permissions: { contains: async () => options.permission !== false }, scripting: new Proxy({}, { get: () => { throw new Error('Web broker prohibited'); } }) };
  let reads = 0, preferenceReads = 0, currentCatalog = catalogRevision;
  const context = { profileId: 'default' };
  const nativeClient = { readPreferences: async () => {
    preferenceReads++;
    if (options.finalAuthorizationChange && preferenceReads === 6) currentCatalog = crypto.randomUUID();
    return { context, preferences: { ...preferences }, siteRules: { ...siteRules } };
  }, readSelected: async () => {
    reads++;
    options.onRead?.({ reads, tabs, settings, preferences, siteRules });
    if (options.nativeError) throw new Error('native-unavailable');
    return { context, selection: { preferences: { ...preferences }, siteRules: { ...siteRules, ...options.selectedRules }, revision: options.changedCatalog && reads > 2 ? crypto.randomUUID() : currentCatalog, alias: options.noAlias ? null : alias } };
  } };
  installHmeBackground({ browserApi, profile, nativeClient, nativeSettings: { read: async () => ({ state: 'ok', settings, nativeRevision: options.policyRevision?.() || policyRevision }) } });
  async function open(id = 1, senderFields = {}) {
    const replies = [];
    const port = { name: 'ifakerx-hme-v1', sender: { id: 'ours', frameId: 0, tab: { id }, url: tabs.get(id).url, ...senderFields },
      onMessage: event(), onDisconnect: event(), postMessage: value => replies.push(value), disconnect: () => { port.disconnected = true; void port.onDisconnect.emit(); } };
    await browserApi.runtime.onConnect.emit(port);
    let requestId = 0;
    return { port, request: async type => { await port.onMessage.emit({ protocol: 1, type, requestId: ++requestId }); return replies.at(-1); } };
  }
  return { open, settings, tabs, preferences, siteRules };
}

test('selected alias works across two origins without any web broker', async () => {
  const unit = await harness();
  for (const id of [1, 2]) {
    const current = await unit.open(id);
    const eligible = await current.request('eligibility');
    assert.equal(eligible.ok, true);
    assert.equal(JSON.stringify(eligible).includes(alias), false);
    const filled = await current.request('selected-fill');
    assert.equal(filled.alias, alias);
    for (const reply of [eligible, filled]) assert.equal(JSON.stringify(reply).includes(siteRulesRevision) || 'siteRulesRevision' in reply, false, 'The page never sees the site rules');
  }
});

for (const scenario of ['disabled', 'excluded', 'private', 'inactive', 'permission', 'noAlias', 'nativeError', 'changedCatalog', 'changedPolicy', 'changedPreferences', 'finalAuthorizationChange', 'excludedHere', 'changedSiteRules', 'foreign', 'frame']) {
  test(`selected alias fails closed: ${scenario}`, async () => {
    let policy = policyRevision;
    const options = { [scenario]: true, policyRevision: () => policy };
    if (scenario === 'permission') options.permission = false;
    const unit = await harness(options);
    const current = await unit.open(1, scenario === 'foreign' ? { id: 'foreign' } : scenario === 'frame' ? { frameId: 1 } : {});
    await current.request('eligibility');
    if (scenario === 'disabled') unit.preferences.enabled = false;
    if (scenario === 'excluded') unit.settings.excludedOrigins.push('https://one.example.org');
    if (scenario === 'private') unit.tabs.get(1).incognito = true;
    if (scenario === 'inactive') unit.tabs.get(1).active = false;
    if (scenario === 'changedPolicy') policy = crypto.randomUUID();
    if (scenario === 'changedPreferences') unit.preferences.revision = crypto.randomUUID();
    if (scenario === 'excludedHere') unit.siteRules.excludedOrigins = ['https://one.example.org'];
    if (scenario === 'changedSiteRules') unit.siteRules.revision = crypto.randomUUID();
    const reply = await current.request('selected-fill');
    assert.equal(reply?.alias, undefined);
    assert.notEqual(reply?.ok, true);
  });
}

test('a site exclusion stops the alias on that site only', async () => {
  const unit = await harness();
  unit.siteRules.excludedOrigins = ['https://one.example.org'];
  assert.equal((await (await unit.open(1)).request('eligibility')).ok, false);
  const other = await unit.open(2);
  assert.equal((await other.request('eligibility')).ok, true);
  assert.equal((await other.request('selected-fill')).alias, alias);
});

test('a selection carrying other site rules than the authorization is refused', async () => {
  for (const selectedRules of [{ revision: crypto.randomUUID() }, { excludedOrigins: ['https://one.example.org'] }]) {
    const unit = await harness({ selectedRules });
    assert.equal((await (await unit.open(1)).request('eligibility')).ok, false, JSON.stringify(selectedRules));
  }
});

test('an exclusion landing at any read of the fill never discloses the alias', async () => {
  // Reads 1 and 2 answer eligibility, 3 and 4 check the fill again, and 5 is the disclosing read.
  for (const at of [3, 4, 5]) for (const bump of [true, false]) {
    const seen = [];
    const unit = await harness({ onRead: ({ reads, siteRules }) => {
      seen.push(reads);
      if (reads !== at) return;
      siteRules.excludedOrigins = ['https://one.example.org'];
      if (bump) siteRules.revision = crypto.randomUUID();
    } });
    const page = await unit.open(1);
    assert.equal((await page.request('eligibility')).ok, true);
    const reply = await page.request('selected-fill');
    assert.deepEqual([reply.ok, 'alias' in reply, seen.includes(at)], [false, false, true], `read ${at}, new revision ${bump}`);
  }
});

test('selected native client rejects forged replies and never calls web APIs', async () => {
  const { createHmeSelectedClient } = await import('../experimental/hme/selected-client.ts');
  let bad = false;
  const client = createHmeSelectedClient({ browserApi: { runtime: { sendNativeMessage: async (application, message) => ({ protocol: 1, requestId: message.requestId, ok: true,
    context: { profileId: 'default' }, selection: { revision: catalogRevision, preferences: { schemaVersion: 1, revision, enabled: true }, siteRules: { schemaVersion: 1, revision: siteRulesRevision, excludedOrigins: [] }, alias: bad ? 'private@privaterelay.appleid.com' : alias } }) } } });
  assert.equal((await client.readSelected()).selection.alias, alias);
  bad = true;
  await assert.rejects(client.readSelected(), /invalid-reply/);
});

test('built HME runtime cannot create iCloud tabs or call private Web APIs', async () => {
  const job = await (await import('node:fs/promises')).readFile(new URL('../experimental/hme/icloud-job.ts', import.meta.url), 'utf8');
  for (const marker of ['maildomainws', 'reserve-dispatched']) assert.ok(job.includes(marker), `${marker} still marks the private job`);
  const bundles = buildHmeScripts({ profile });
  for (const script of Object.values(bundles)) assert.doesNotMatch(script, /https:\/\/www\.icloud\.com|maildomainws|startIcloudJob|function icloudJob|approve-create|needs-creation|reserve-dispatched/);
});

for (const scenario of ['stable', 'dom-change', 'user-email', 'hidden', 'pagehide']) {
test(`selected page startup and asynchronous guard: ${scenario}`, async () => {
  const { installHmePage } = await import('../experimental/hme/selected-page.ts');
  const dom = new JSDOM('<form><input type=email><input autocomplete=name></form>', { url: 'https://one.example.org/register', pretendToBeVisual: true });
  const { window } = dom;
  window.HTMLElement.prototype.getClientRects = () => [{ width: 100, height: 20 }];
  window.confirm = () => { throw new Error('extra confirmation prohibited'); };
  const requests = [];
  const port = { onMessage: event(), onDisconnect: event(), disconnect: () => {}, postMessage: message => { requests.push(message); } };
  const controller = installHmePage({ document: window.document, browserApi: { runtime: { connect: () => port } },
    inspectRegistration: () => ({ ok: true, form: window.document.querySelector('form'), formEvidenceKey: 'stable' }) });
  const captured = controller.captureRegistration();
  window.document.querySelector('[autocomplete=name]').value = 'Test';
  controller.notifyStandardFill(captured, { ok: true, filled: ['name'] }, { source: 'automatic' });
  await port.onMessage.emit({ protocol: 1, type: 'response', requestId: requests[0].requestId, ok: true, documentEpoch: 'epoch', revision, policyRevision, catalogRevision });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.at(-1).type, 'selected-fill');
  if (scenario === 'dom-change') window.document.querySelector('form').append(window.document.createElement('input'));
  if (scenario === 'user-email') {
    window.document.querySelector('[type=email]').value = 'user@example.org';
    window.document.querySelector('[type=email]').dispatchEvent(new window.Event('input', { bubbles: true }));
  }
  if (scenario === 'hidden') {
    Object.defineProperty(window.document, 'visibilityState', { configurable: true, value: 'hidden' });
    window.document.dispatchEvent(new window.Event('visibilitychange'));
  }
  if (scenario === 'pagehide') window.dispatchEvent(new window.Event('pagehide'));
  await port.onMessage.emit({ protocol: 1, type: 'response', requestId: requests.at(-1).requestId, ok: true, documentEpoch: 'epoch', revision, policyRevision, catalogRevision, alias });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(window.document.querySelector('[type=email]').value, scenario === 'stable' ? alias : scenario === 'user-email' ? 'user@example.org' : '');
  controller.destroy();
  window.close();
});
}

test('legacy issuance commands are rejected by the selected-only runtime', async () => {
  const unit = await harness();
  for (const type of ['begin', 'poll', 'approve-create', 'fresh-fill']) {
    const current = await unit.open();
    await current.request('eligibility');
    await current.request(type);
    assert.equal(current.port.disconnected, true);
  }
});

async function pageFixture({ email = '' } = {}) {
  const { installHmePage } = await import('../experimental/hme/selected-page.ts');
  const dom = new JSDOM('<form><input type=email><input autocomplete=name></form>', { url: 'https://one.example.org/register', pretendToBeVisual: true });
  const { window } = dom, { document } = window;
  window.HTMLElement.prototype.getClientRects = () => [{ width: 100, height: 20 }];
  document.querySelector('[type=email]').value = email;
  const listeners = [];
  const add = document.addEventListener.bind(document), remove = document.removeEventListener.bind(document);
  document.addEventListener = (type, listener, capture) => { listeners.push([type, listener]); add(type, listener, capture); };
  document.removeEventListener = (type, listener, capture) => {
    const index = listeners.findIndex(entry => entry[0] === type && entry[1] === listener);
    if (index >= 0) listeners.splice(index, 1);
    remove(type, listener, capture);
  };
  const requests = [];
  const port = { onMessage: event(), onDisconnect: event(), disconnect: () => {}, postMessage: message => { requests.push(message); } };
  let registrationOk = true;
  const controller = installHmePage({ document, browserApi: { runtime: { connect: () => port } },
    inspectRegistration: () => registrationOk ? { ok: true, form: document.querySelector('form'), formEvidenceKey: 'stable' } : { ok: false } });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  return { document, controller, requests, settle, rejectRegistration: () => { registrationOk = false; },
    editListeners: () => listeners.filter(([type]) => ['input', 'change'].includes(type)).length,
    reply: async fields => { await port.onMessage.emit({ protocol: 1, type: 'response', requestId: requests.at(-1).requestId, ...fields }); await settle(); },
    fill: (source = 'automatic') => {
      const captured = controller.captureRegistration();
      document.querySelector('[autocomplete=name]').value = 'Test';
      controller.notifyStandardFill(captured, { ok: true, filled: ['name'] }, { source });
    },
    close: () => { controller.destroy(); window.close(); } };
}
const eligible = { ok: true, documentEpoch: 'epoch', revision, policyRevision, catalogRevision };
const refused = { ok: false, reason: 'selected-address-unavailable' };

for (const scenario of ['success', 'refused', 'scan-failure', 'ineligible', 'after-ineligible']) {
  test(`registration witness and listeners are released: ${scenario}`, async () => {
    const run = await pageFixture();
    try {
      if (scenario === 'after-ineligible') await run.reply(refused);
      run.fill();
      if (scenario === 'after-ineligible') { await run.settle(); assert.equal(run.editListeners(), 0); return; }
      assert.equal(run.editListeners(), 2);
      if (scenario === 'scan-failure') run.rejectRegistration();
      await run.reply(scenario === 'ineligible' ? refused : eligible);
      if (['success', 'refused'].includes(scenario)) {
        assert.equal(run.requests.at(-1).type, 'selected-fill');
        await run.reply(scenario === 'success' ? { ...eligible, alias } : refused);
      } else assert.equal(run.requests.length, 1);
      assert.equal(run.editListeners(), 0);
      assert.equal(run.document.querySelector('[type=email]').value, scenario === 'success' ? alias : '');
    } finally { run.close(); }
  });
}

test('confirmation wording is resolved only for a fillable email and binds the later fill', async () => {
  const ask = (run, options) => run.controller.prepareConfirm({ language: 'en', defaultMessage: 'default', ...options });
  const occupied = await pageFixture({ email: 'user@example.org' });
  try { assert.equal(await ask(occupied), 'default'); } finally { occupied.close(); }
  for (const [reply, disclosed] of [[eligible, true], [refused, false]]) {
    const run = await pageFixture();
    try {
      const asked = ask(run);
      await run.reply(reply);
      const message = await asked;
      assert.equal(message !== 'default', disclosed);
      assert.equal(message.includes(alias), false);
      run.fill('confirmed');
      await run.settle();
      assert.equal(run.requests.some(request => request.type === 'selected-fill'), disclosed);
    } finally { run.close(); }
  }
});

test('aborted or skipped disclosure suppresses late eligibility', async () => {
  const run = await pageFixture();
  try {
    const cancellation = new AbortController();
    const asked = run.controller.prepareConfirm({ language: 'en', defaultMessage: 'default', signal: cancellation.signal });
    cancellation.abort();
    assert.equal(await asked, 'default');
    run.fill('confirmed');
    await run.reply(eligible);
    assert.equal(run.requests.length, 1);
    assert.equal(run.editListeners(), 0);
    assert.equal(run.document.querySelector('[type=email]').value, '');
  } finally { run.close(); }
});

test('manual and unspecified fills never authorize the anonymous email, even after a disclosure', async () => {
  for (const source of ['manual', null, 'other']) {
    const run = await pageFixture();
    try {
      const asked = run.controller.prepareConfirm({ language: 'en', defaultMessage: 'default' });
      await run.reply(eligible);
      assert.notEqual(await asked, 'default');
      run.fill(source);
      await run.settle();
      assert.deepEqual(run.requests.map(request => request.type), ['eligibility']);
      assert.equal(run.editListeners(), 0);
      assert.equal(run.document.querySelector('[type=email]').value, '');
    } finally { run.close(); }
  }
});
