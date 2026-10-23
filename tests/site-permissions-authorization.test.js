import test from 'node:test';
import assert from 'node:assert/strict';
import { module, KEY, LEGACY_KEY, origin, confirmed, override, settle, legacyValue, fixture } from './helpers/site-permissions.js';

test('Safari-granted and unlisted authorizes without any confirmation while every unusable state fails closed', async () => {
  assert.equal(typeof module.createSiteAuthority, 'function');
  const allowed = fixture();
  const { context } = allowed.bind();
  const result = await allowed.authority.authorize(context, 'scan');
  assert.equal(result.ok, true);
  assert.equal(result.origin, origin);
  assert.equal(result.policy.enabled, true);
  assert.equal(result.policy.excluded, false);
  assert.equal(typeof result.documentEpoch, 'string');
  for (const [name, options] of [['excluded', { stored: confirmed({ excludedOrigins: [origin] }) }],
    ['invalid', { stored: { version: 3, extra: true } }], ['unknown version', { stored: { version: 4 } }],
    ['denied', { grants: [] }]]) {
    const current = fixture(options);
    const bound = current.bind();
    assert.equal((await current.authority.authorize(bound.context, 'fill')).ok, false, name);
  }
  const oldFalse = fixture({ stored: confirmed({ scopeConfirmed: false, siteOverrides: [override({ mode: 'auto', autoApproved: true, fillPassword: true, fillTel: true })] }) });
  const oldDecision = await oldFalse.authority.authorize(oldFalse.bind().context, 'scan');
  assert.equal(oldDecision.ok, true, 'a valid old false policy is effective without confirmation');
  assert.deepEqual([oldDecision.policy.mode, oldDecision.policy.autoApproved, oldDecision.policy.fillPassword, oldDecision.policy.fillTel], ['confirm', false, false, false]);
  const excludedFalse = fixture({ stored: confirmed({ scopeConfirmed: false, excludedOrigins: [origin] }) });
  assert.equal((await excludedFalse.authority.authorize(excludedFalse.bind().context, 'scan')).reason, 'site-excluded');
  const unreadable = fixture();
  unreadable.flags.failRead = true;
  assert.equal((await unreadable.authority.authorize(unreadable.bind().context, 'scan')).ok, false);
  const broken = fixture();
  broken.flags.contains = async () => { throw new Error('permission-api-failure'); };
  assert.equal((await broken.authority.authorize(broken.bind().context, 'scan')).ok, false);
  assert.equal(allowed.flags.requests, 0);
});

test('unreadable and invalid storage never become an empty active exclusion list', async () => {
  const absent = fixture({ stored: null });
  assert.equal((await absent.authority.getState()).state, 'absent');
  assert.equal((await absent.authority.authorize(absent.bind().context, 'scan')).ok, true, 'local debug store: nothing was ever lost');
  const unreadable = fixture();
  unreadable.flags.failRead = true;
  const state = await unreadable.authority.getState();
  assert.equal(state.state, 'unreadable');
  assert.equal(state.settings, null);
  const decision = await unreadable.authority.authorize(unreadable.bind().context, 'scan');
  assert.equal(decision.ok, false);
  assert.equal(decision.reason, 'settings-unavailable');
});

test('a broad allow with an exact-host deny stays denied and getAll is not an authorization source', async () => {
  const current = fixture({ grants: ['http://localhost/*'] });
  const seen = [];
  current.flags.contains = async origins => { seen.push(origins); return origins.every(pattern => pattern === 'http://127.0.0.1/*'); };
  assert.equal((await current.authority.authorize(current.bind().context, 'scan')).ok, false);
  assert.deepEqual(seen, [[origin + '/*']]);
});

test('permission expiry without a delivered event blocks every following operation', async () => {
  const current = fixture();
  const { context } = current.bind();
  assert.equal((await current.authority.authorize(context, 'scan')).ok, true);
  current.flags.contains = async () => false;
  const denied = await current.authority.authorize(context, 'fill');
  assert.deepEqual([denied.ok, denied.reason], [false, 'needs-permission']);
  current.flags.contains = null;
  assert.equal((await current.authority.authorize(context, 'fill')).ok, false);
});

test('protocol 2, malformed ports, frames and forged contexts or senders are rejected', async () => {
  const current = fixture();
  for (const change of [{ name: 'ifakerx-page-v2' }, { name: 'ifakerx-page-v4 ' }]) {
    const page = Object.assign(current.port(), change);
    assert.equal(current.authority.bindDocument(page), null);
  }
  for (const sender of [{ frameId: 1 }, { id: 'another-extension' }, { url: 'http://example.org/' },
    { url: 'https://localhost/' }, { tab: { id: -1 } }, { tab: { id: 1.5 } }, { tab: undefined }]) {
    const page = current.port();
    Object.assign(page.sender, sender);
    assert.equal(current.authority.bindDocument(page), null, JSON.stringify(sender));
  }
  assert.equal(current.authority.bindDocument(undefined), null);
  const real = current.bind();
  const forged = { ...real.context };
  assert.equal((await current.authority.authorize(forged, 'scan')).ok, false);
  assert.equal((await current.authority.authorize({ sender: real.page.sender }, 'scan')).ok, false);
  assert.equal((await current.authority.authorize(real.context, 'delete')).ok, false);
  assert.equal(current.authority.isUiSender(real.page.sender), false);
  assert.equal(current.authority.isUiSender(current.ui), true);
  assert.equal(current.authority.isUiSender({ ...current.ui, url: 'https://example.org/options.html' }), false);
  assert.equal(current.authority.isUiSender({ ...current.ui, id: 'another-extension' }), false);
  assert.equal((await current.authority.targetFor(1, real.page.sender)).reason, 'invalid-ui-sender');
});

test('policy commands reject forged senders, stale revisions and malformed fields; confirm-scope no longer exists', async () => {
  const current = fixture({ stored: null, legacy: true });
  const before = await current.authority.getState();
  const send = (command, sender = current.ui) => current.authority.changePolicy(command, sender);
  await assert.rejects(send({ type: 'reset', expectedRevision: before.revision }, current.bind().page.sender), /invalid-ui-sender/);
  await assert.rejects(send({ type: 'confirm-scope', expectedRevision: before.revision }), /invalid-change/);
  await assert.rejects(send({ type: 'reset', expectedRevision: before.revision + 'x' }), /stale-settings/);
  await assert.rejects(send({ type: 'exclude-add', expectedRevision: before.revision }), /invalid-change/);
  await assert.rejects(send({ type: 'exclude-add', origin: 'http://*.localhost', expectedRevision: before.revision }), /invalid-change/);
  await assert.rejects(send({ type: 'exclude-add', origin: 'http://example.org', expectedRevision: before.revision }), /invalid-change/);
  await assert.rejects(send({ type: 'allow-site', expectedRevision: before.revision }), /invalid-change/);
  await assert.rejects(send({ type: 'toString', expectedRevision: before.revision }), /invalid-change/);
  await assert.rejects(send(null), /invalid-change/);
  assert.equal(current.flags.writes, 0);
  assert.equal((await current.authority.getState()).state, 'absent');
});

for (const [label, stored] of [['absent', null], ['old unconfirmed', confirmed({ scopeConfirmed: false, siteOverrides: [override({ mode: 'auto', autoApproved: true, fillPassword: true })] })]]) {
  test(`site edits need no confirmation when settings are ${label}; old opt-ins are cleared on write and exclusion still wins`, async () => {
    const current = fixture({ stored });
    await assert.rejects(current.change({ type: 'confirm-scope' }), /invalid-change/);
    await current.change({ type: 'exclude-add', origin });
    const written = current.read()[KEY];
    assert.equal(written.scopeConfirmed, true);
    assert.deepEqual(written.excludedOrigins, [origin]);
    for (const record of written.siteOverrides) assert.deepEqual([record.mode, record.autoApproved, record.fillPassword, record.fillTel], ['confirm', false, false, false]);
    const blocked = current.bind();
    assert.equal((await current.authority.authorize(blocked.context, 'scan')).reason, 'site-excluded');
    await current.change({ type: 'exclude-remove', origin });
    await current.change({ type: 'override-set', record: override() });
    assert.deepEqual(current.read()[KEY].siteOverrides.find(item => item.origin === origin), override());
  });
}

test('reset writes defaults beside an untouched legacy key and never grants Safari access', async () => {
  const current = fixture({ stored: null, legacy: true });
  await current.change({ type: 'exclude-add', origin });
  await current.change({ type: 'override-set', record: override({ origin: 'http://127.0.0.1', mode: 'auto', autoApproved: true }) });
  assert.deepEqual(current.read()[LEGACY_KEY], legacyValue);
  assert.equal((await current.authority.getState()).legacyPresent, true);
  const reset = await current.change({ type: 'reset' });
  assert.equal(reset.saved, true);
  assert.deepEqual(current.read()[KEY], { version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [] });
  assert.deepEqual(current.read()[LEGACY_KEY], legacyValue);
  assert.equal(current.flags.requests, 0);
  assert.equal((await current.authority.authorize(current.bind().context, 'scan')).ok, true);
});

test('exclusion add and remove normalize origins, report duplicates and keep overrides separate', async () => {
  const current = fixture();
  await current.change({ type: 'exclude-add', origin: 'HTTP://LOCALHOST:80/signup?x=1#y' });
  assert.deepEqual(current.read()[KEY].excludedOrigins, [origin]);
  await assert.rejects(current.change({ type: 'exclude-add', origin }), /site-conflict/);
  await assert.rejects(current.change({ type: 'exclude-remove', origin: 'http://localhost:8443' }), /site-conflict/);
  await current.change({ type: 'override-set', record: override({ mode: 'auto', autoApproved: true }) });
  await current.change({ type: 'exclude-remove', origin });
  assert.deepEqual(current.read()[KEY].excludedOrigins, []);
  assert.equal(current.read()[KEY].siteOverrides.length, 1);
  await assert.rejects(current.change({ type: 'override-set', record: override({ mode: 'auto', autoApproved: false }) }), /invalid-change/);
  await current.change({ type: 'override-remove', origin });
  assert.deepEqual(current.read()[KEY].siteOverrides, []);
});

test('exclude-add closes authorization and stops the target while the write is held, then reads back before saved:true', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const current = fixture();
  const first = current.bind();
  const approved = await current.authority.authorize(first.context, 'scan');
  assert.equal(approved.ok, true);
  const second = current.bind(2, origin + '/other');
  let release;
  current.flags.hold = new Promise(resolve => { release = resolve; });
  const before = await current.authority.getState();
  let finished = false;
  const pending = current.authority.changePolicy({ type: 'exclude-add', origin, expectedRevision: before.revision }, current.ui).then(value => { finished = true; return value; });
  await settle();
  assert.equal(current.flags.writes, 1);
  assert.equal(current.stopsOf(first.page).length, 1);
  assert.equal(current.stopsOf(second.page).length, 1);
  const freshTab = current.bind(2, origin + '/other');
  assert.equal((await current.authority.authorize(freshTab.context, 'scan')).ok, false);
  assert.equal((await current.authority.authorize(first.context, 'fill')).ok, false);
  assert.equal(current.authority.acknowledgeStop(first.context, current.stopsOf(first.page)[0].stopId), true);
  assert.equal(current.authority.acknowledgeStop(second.context, current.stopsOf(second.page)[0].stopId), true);
  assert.equal(finished, false);
  release();
  const saved = await pending;
  assert.equal(saved.ok, true);
  assert.equal(saved.saved, true);
  assert.equal(typeof saved.revision, 'string');
  assert.deepEqual(saved.stop, { acknowledged: 2, reloadNeeded: 0 });
  assert.deepEqual(current.read()[KEY].excludedOrigins, [origin]);
  assert.notEqual(saved.revision, approved.revision);
});

test('a failed, rejected or reordered write never reports saved and never lets stale contexts resume', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  for (const flag of ['failWrite', 'mismatchWrite']) {
    const current = fixture();
    const old = current.bind();
    assert.equal((await current.authority.authorize(old.context, 'scan')).ok, true);
    current.flags[flag] = true;
    const before = await current.authority.getState();
    await assert.rejects(current.authority.changePolicy({ type: 'exclude-add', origin, expectedRevision: before.revision }, current.ui), /persistence-failed/);
    assert.equal(current.stopsOf(old.page).length, 1);
    assert.equal((await current.authority.authorize(old.context, 'fill')).ok, false);
    current.replace(confirmed({ excludedOrigins: [origin] }));
    current.flags[flag] = false;
    assert.equal((await current.authority.authorize(old.context, 'fill')).ok, false);
    assert.equal(current.authority.acknowledgeStop(old.context, current.stopsOf(old.page)[0].stopId), true);
  }
  const reordered = fixture();
  const first = reordered.bind();
  const before = await reordered.authority.getState();
  const stale = reordered.authority.changePolicy({ type: 'exclude-add', origin, expectedRevision: before.revision }, reordered.ui);
  const racing = reordered.authority.changePolicy({ type: 'exclude-add', origin: 'http://127.0.0.1', expectedRevision: before.revision }, reordered.ui);
  const results = Promise.allSettled([stale, racing]);
  await settle();
  context.mock.timers.tick(2000);
  const outcomes = await results;
  assert.equal(outcomes[0].status, 'fulfilled');
  assert.equal(outcomes[1].status, 'rejected');
  assert.match(outcomes[1].reason.message, /stale-settings/);
  assert.deepEqual(reordered.read()[KEY].excludedOrigins, [origin]);
  assert.equal((await reordered.authority.authorize(first.context, 'scan')).ok, false);
});

test('a matching acknowledgement counts as stopped; silent, wrong or late acknowledgements need a reload', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const run = async (respond) => {
    const current = fixture();
    const bound = current.bind();
    const before = await current.authority.getState();
    const pending = current.authority.changePolicy({ type: 'exclude-add', origin, expectedRevision: before.revision }, current.ui);
    await settle();
    const stop = current.stopsOf(bound.page)[0];
    assert.deepEqual(Object.keys(stop).sort(), ['protocol', 'stopId', 'type']);
    assert.equal(stop.protocol, 4);
    await respond(current, bound, stop);
    const result = await pending;
    return { current, bound, stop, result };
  };
  const matching = await run((current, bound, stop) => { assert.equal(current.authority.acknowledgeStop(bound.context, stop.stopId), true); });
  assert.deepEqual(matching.result.stop, { acknowledged: 1, reloadNeeded: 0 });
  assert.equal(matching.bound.page.closed, 1);
  const silent = await run(() => { context.mock.timers.tick(1999); context.mock.timers.tick(1); });
  assert.equal(silent.result.saved, true);
  assert.deepEqual(silent.result.stop, { acknowledged: 0, reloadNeeded: 1 });
  const wrong = await run((current, bound) => {
    assert.equal(current.authority.acknowledgeStop(bound.context, 'another-stop'), false);
    assert.equal(bound.page.closed, 0);
    context.mock.timers.tick(2000);
  });
  assert.deepEqual(wrong.result.stop, { acknowledged: 0, reloadNeeded: 1 });
  const late = await run((current, bound, stop) => {
    context.mock.timers.tick(2000);
    assert.equal(current.authority.acknowledgeStop(bound.context, stop.stopId), false);
  });
  assert.deepEqual(late.result.stop, { acknowledged: 0, reloadNeeded: 1 });
  const totals = await late.current.authority.getState();
  assert.deepEqual(totals.stops, { acknowledged: 0, reloadNeeded: 1 });
});

test('the stop timeout is injectable and a failed stop post is reload-needed immediately', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const current = fixture();
  const quick = current.create({ stopTimeoutMs: 50 });
  const page = current.port();
  const bound = quick.bindDocument(page);
  const pending = quick.stopOrigin(origin);
  context.mock.timers.tick(49);
  context.mock.timers.tick(1);
  assert.deepEqual(await pending, { acknowledged: 0, reloadNeeded: 1 });
  assert.equal(page.closed, 1);
  assert.equal(bound.live, false);
  const broken = current.port(2, origin + '/other');
  broken.postMessage = () => { throw new Error('port-closed'); };
  quick.bindDocument(broken);
  assert.deepEqual(await quick.stopOrigin(origin), { acknowledged: 0, reloadNeeded: 1 });
});
