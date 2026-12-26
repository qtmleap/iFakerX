import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { defaultSettings } from '../extension/src/site-settings.ts';

const alias = 'fixture.alias@icloud.com';
const revision = '11111111-1111-4111-8111-111111111111';
const policyRevision = '22222222-2222-4222-8222-222222222222';
const catalogRevision = '33333333-3333-4333-8333-333333333333';
const siteRulesRevision = '44444444-4444-4444-8444-444444444444';
const url = 'https://one.example.org/register';
const settle = () => new Promise(resolve => setImmediate(resolve));

const event = () => {
  const listeners = [];
  return { addListener: listener => listeners.push(listener), emit: (...values) => Promise.all(listeners.map(listener => listener(...values))) };
};

function gate() {
  let reach, release;
  const reached = new Promise(resolve => { reach = resolve; });
  const released = new Promise(resolve => { release = resolve; });
  // Fails at once, rather than hanging, when the operation settles without ever reaching the gate.
  const reachedBy = operation => Promise.race([reached, operation.then(() => assert.fail('The gated native read was never reached'))]);
  return { reached, reachedBy, release, wait: () => { reach(); return released; } };
}

async function harness() {
  const { installHmeBackground } = await import('../experimental/hme/selected-background.ts');
  const settings = defaultSettings();
  const tabs = new Map([[1, { id: 1, url, active: true, incognito: false }]]);
  const gates = { pinned: null, preferences: null };
  const pinnedReads = [];
  const context = { profileId: 'default' };
  const preferences = { schemaVersion: 1, revision, enabled: true };
  const siteRules = { schemaVersion: 1, revision: siteRulesRevision, excludedOrigins: [] };
  const browserApi = { runtime: { id: 'ours', onConnect: event() }, permissions: { contains: async () => true },
    tabs: { get: async id => ({ ...tabs.get(id) }), onUpdated: event(), onRemoved: event() } };
  const nativeClient = {
    readPreferences: async () => { await gates.preferences?.wait(); return { context, preferences: { ...preferences }, siteRules }; },
    readSelected: async (...args) => {
      if (args.length) { pinnedReads.push(args); await gates.pinned?.wait(); }
      return { context, selection: { revision: catalogRevision, preferences: { ...preferences }, siteRules, alias } };
    }
  };
  installHmeBackground({ browserApi, profile: { kind: 'permission-scoped-https' }, nativeClient,
    nativeSettings: { read: async () => ({ state: 'ok', settings, nativeRevision: policyRevision }) } });
  function open() {
    // Posting to a closed port is still recorded, so a late disclosure cannot hide behind the disconnect.
    const posted = [];
    let requestId = 0;
    const port = { name: 'ifakerx-hme-v1', sender: { id: 'ours', frameId: 0, tab: { id: 1 }, url: tabs.get(1).url }, disconnects: 0,
      onMessage: event(), onDisconnect: event(), postMessage: value => { posted.push(value); }, disconnect: () => { port.disconnects++; } };
    void browserApi.runtime.onConnect.emit(port);
    return { port, posted, send: type => port.onMessage.emit({ protocol: 1, type, requestId: ++requestId }),
      request: async type => { const before = posted.length; await port.onMessage.emit({ protocol: 1, type, requestId: ++requestId }); return posted[before]; } };
  }
  // Mirrors the browser: the tab already reports the new URL when the update event arrives.
  function update(change) {
    if (change.url) tabs.get(1).url = change.url;
    void browserApi.tabs.onUpdated.emit(1, change);
  }
  function remove() { tabs.delete(1); void browserApi.tabs.onRemoved.emit(1); }
  return { open, update, remove, gates, pinnedReads };
}

test('the disclosing native read is pinned to all three revisions and delivers once', async () => {
  const unit = await harness();
  const page = unit.open();
  const eligible = await page.request('eligibility');
  assert.equal(eligible.ok, true);
  assert.equal(JSON.stringify(eligible).includes(alias), false);
  assert.deepEqual(unit.pinnedReads, [], 'Eligibility never performs the disclosing read');
  unit.gates.pinned = gate();
  const filling = page.request('selected-fill');
  await unit.gates.pinned.reachedBy(filling);
  assert.equal(page.posted.length, 1, 'Nothing is disclosed before the pinned read returns');
  unit.gates.pinned.release();
  assert.equal((await filling).alias, alias);
  assert.deepEqual(unit.pinnedReads, [[{ catalogRevision, preferencesRevision: revision, siteRulesRevision }]]);
  unit.gates.pinned = null;
  const repeated = await page.request('selected-fill');
  assert.deepEqual([repeated.ok, 'alias' in repeated], [false, false]);
  assert.equal(unit.pinnedReads.length, 1, 'A repeated fill never reaches the disclosing read');
  assert.equal(page.posted.filter(message => message.alias).length, 1);
});

test('fragment-only tab updates keep the document eligible and fillable', async () => {
  for (const change of [{ url: `${url}#step-2` }, { status: 'loading', url: `${url}#step-2` }, { url }, { status: 'complete' }]) {
    const label = JSON.stringify(change);
    const before = await harness();
    const page = before.open();
    before.update(change);
    assert.equal((await page.request('eligibility')).ok, true, label);
    // Loading the same fragment URL twice is a reload, so a repeated load moves on to another fragment.
    before.update(change.status === 'loading' ? { ...change, url: `${url}#step-3` } : change);
    assert.equal((await page.request('selected-fill')).alias, alias, label);
    assert.equal(page.port.disconnects, 0, label);

    const during = await harness();
    const busy = during.open();
    await busy.request('eligibility');
    during.gates.pinned = gate();
    const filling = busy.request('selected-fill');
    await during.gates.pinned.reachedBy(filling);
    during.update(change);
    during.gates.pinned.release();
    assert.equal((await filling).alias, alias, label);
  }
});

const INVALIDATIONS = {
  'path navigation': unit => unit.update({ url: 'https://one.example.org/other' }),
  'query navigation': unit => unit.update({ url: `${url}?step=2` }),
  'path navigation with a fragment': unit => unit.update({ status: 'loading', url: 'https://one.example.org/other#step-2' }),
  'origin navigation': unit => unit.update({ url: 'https://two.example.org/register' }),
  'unparsable navigation': unit => unit.update({ url: 'not a url' }),
  'document load': unit => unit.update({ status: 'loading' }),
  'same-URL reload': unit => unit.update({ status: 'loading', url }),
  'reload after a fragment change': (unit, page) => {
    unit.update({ status: 'loading', url: `${url}#step-2` });
    assert.equal(page.port.disconnects, 0, 'The fragment change itself keeps the document');
    unit.update({ status: 'loading', url: `${url}#step-2` });
  },
  'tab removal': unit => unit.remove(),
  'port disconnect': (unit, page) => { void page.port.onDisconnect.emit(page.port); },
  'replacement document': unit => { unit.replacement = unit.open(); }
};

for (const [name, invalidate] of Object.entries(INVALIDATIONS)) {
  test(`a delayed native read never discloses after ${name}`, async () => {
    const unit = await harness();
    const page = unit.open();
    assert.equal((await page.request('eligibility')).ok, true);
    unit.gates.pinned = gate();
    const filling = page.send('selected-fill');
    await unit.gates.pinned.reachedBy(filling);
    invalidate(unit, page);
    assert.equal(page.port.disconnects, 1, 'The retired port closes without waiting for the native read');
    unit.gates.pinned.release();
    await filling;
    assert.deepEqual(page.posted.map(message => message.requestId), [1], 'Only the eligibility reply was ever posted');
    await page.send('selected-fill');
    await page.send('eligibility');
    assert.equal(page.posted.length, 1, 'A retired port stays silent');
    assert.equal(unit.pinnedReads.length, 1);
  });

  test(`a pending eligibility closes promptly after ${name}`, async () => {
    const unit = await harness();
    const page = unit.open();
    unit.gates.preferences = gate();
    const asking = page.send('eligibility');
    await unit.gates.preferences.reachedBy(asking);
    invalidate(unit, page);
    assert.equal(page.port.disconnects, 1);
    unit.gates.preferences.release();
    await asking;
    assert.deepEqual(page.posted, []);
  });
}

test('a replacement document must establish its own eligibility', async () => {
  const unit = await harness();
  const retired = unit.open();
  const first = await retired.request('eligibility');
  unit.gates.pinned = gate();
  const filling = retired.send('selected-fill');
  await unit.gates.pinned.reachedBy(filling);
  const replacement = unit.open();
  unit.gates.pinned.release();
  await filling;
  const refused = await replacement.request('selected-fill');
  assert.deepEqual([refused.ok, 'alias' in refused], [false, false], 'Eligibility is never inherited');
  assert.equal(unit.pinnedReads.length, 1);
  const eligible = await replacement.request('eligibility');
  assert.equal(eligible.ok, true);
  assert.notEqual(eligible.documentEpoch, first.documentEpoch);
  assert.equal((await replacement.request('selected-fill')).alias, alias);
  // The retired port reporting its own disconnect late must not retire the replacement.
  await retired.port.onDisconnect.emit(retired.port);
  assert.equal(replacement.port.disconnects, 0);
  assert.equal(retired.posted.length, 1);
});

test('an overlapping fill closes the port and discloses nothing', async () => {
  const unit = await harness();
  const page = unit.open();
  await page.request('eligibility');
  unit.gates.pinned = gate();
  const filling = page.send('selected-fill');
  await unit.gates.pinned.reachedBy(filling);
  await page.send('selected-fill');
  assert.ok(page.port.disconnects >= 1);
  unit.gates.pinned.release();
  await filling;
  assert.equal(page.posted.length, 1);
  assert.equal(unit.pinnedReads.length, 1);
});

test('the real page stops waiting as soon as the background retires its document', { timeout: 5000 }, async () => {
  const { installHmePage } = await import('../experimental/hme/selected-page.ts');
  const unit = await harness();
  unit.gates.preferences = gate();
  const dom = new JSDOM('<form><input type=email><input autocomplete=name></form>', { url, pretendToBeVisual: true });
  const { document, HTMLElement } = dom.window;
  HTMLElement.prototype.getClientRects = () => [{ width: 100, height: 20 }];
  const near = { onMessage: event(), onDisconnect: event() };
  const connect = () => {
    const far = unit.open();
    far.port.disconnect = () => { void near.onDisconnect.emit(near); };
    return { ...near, postMessage: message => { void far.port.onMessage.emit(message); }, disconnect: () => {} };
  };
  const controller = installHmePage({ document, browserApi: { runtime: { connect } },
    inspectRegistration: () => ({ ok: true, form: document.querySelector('form'), formEvidenceKey: 'stable' }) });
  try {
    await unit.gates.preferences.reached;
    let message;
    void controller.prepareConfirm({ language: 'en', defaultMessage: 'default' }).then(value => { message = value; });
    await settle();
    assert.equal(message, undefined, 'The wording waits for eligibility');
    unit.update({ url: 'https://one.example.org/other' });
    await settle();
    assert.equal(message, 'default');
  } finally {
    unit.gates.preferences.release();
    controller.destroy();
    dom.window.close();
  }
});
