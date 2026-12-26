import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings } from '../extension/src/site-settings.ts';
import { ICLOUD, rig, install, connect, settleTo, ready } from './helpers/hme-background.js';

test('a second source tab cannot share the live profile and origin, even when begun simultaneously', async () => {
  const r = rig({ strict: true }); await install(r);
  const a = connect(r, { tab: 5 }), b = connect(r, { tab: 6 });
  const [first, second] = await Promise.all([a.call('begin'), b.call('begin')]);
  assert.deepEqual([first.ok, second.ok], [true, false]);
  assert.equal(r.log.filter(x => x === 'begin').length, 1);
  assert.equal(r.log.filter(x => x === 'create').length, 1);
  const broker = connect(r, { tab: 9, url: ICLOUD }); await broker.call('begin');
  for (let i = 0; i < 8; i++) await broker.call('poll');
  assert.equal((await b.call('begin')).ok, false);
  assert.ok(!r.log.some(x => x.startsWith('uncertain:')));
  assert.equal(r.log.filter(x => x === 'begin').length, 1);
});

test('only the true owner releases the profile and origin lock', async () => {
  const r = rig({ strict: true }); await install(r);
  const a = connect(r, { tab: 5 }), b = connect(r, { tab: 6 });
  const { token } = await a.call('begin');
  assert.equal((await b.call('begin')).ok, false);
  assert.equal((await b.call('cancel', { token })).ok, false);
  assert.equal((await b.call('begin')).ok, false);
  assert.equal((await a.call('poll', { token })).phase, 'pending');
  assert.equal((await a.call('cancel', { token })).phase, 'failed');
  assert.equal((await b.call('begin')).ok, true);
});

test('a definitely rejected claim does not mark the journal operation uncertain', async () => {
  const r = rig({ claimFails: 'generate' }); await install(r);
  await ready(r).catch(() => {});
  assert.ok(r.log.includes('claim:generate'));
  assert.ok(!r.log.some(x => x.startsWith('uncertain:')));
  assert.ok(!r.log.includes('main:generate'));
});

test('an ambiguous claim failure stays fail-closed and marks uncertain', async () => {
  const r = rig(); await install(r);
  r.nativeClient.claim = async (id, stage) => { r.log.push('claim:' + stage); throw new Error('native-timeout'); };
  await ready(r).catch(() => {});
  await new Promise(x => setTimeout(x, 10));
  assert.ok(r.log.includes('uncertain:generate'));
  assert.ok(!r.log.includes('main:generate'));
});

test('lookup pauses at needs-creation with no claim, generate or reserve before approval', async () => {
  const r = rig(); await install(r);
  const source = connect(r); await source.call('begin');
  const broker = connect(r, { tab: 9, url: ICLOUD }); await broker.call('begin');
  assert.equal((await settleTo(broker, ['needs-creation'])).phase, 'needs-creation');
  for (let i = 0; i < 5; i++) assert.equal((await broker.call('poll')).phase, 'needs-creation');
  assert.deepEqual(r.log.filter(x => /^(claim|record|confirmed|main:(generate|reserve|verify))/.test(x)), []);
  assert.ok(r.log.includes('main:list'));
});

test('approve-create is accepted only once, from the current broker at needs-creation', async () => {
  const r = rig(); await install(r);
  const source = connect(r); const { token } = await source.call('begin');
  const early = rig(); await install(early);
  await connect(early).call('begin');
  const earlyBroker = connect(early, { tab: 9, url: ICLOUD });
  assert.equal((await earlyBroker.call('approve-create')).ok, false);
  assert.ok(!early.log.some(x => x.startsWith('claim') || x.startsWith('main:')));
  const broker = connect(r, { tab: 9, url: ICLOUD });
  await broker.call('begin');
  await settleTo(broker, ['needs-creation']);
  const sourceTry = await source.call('approve-create');
  assert.equal(sourceTry.ok, false);
  assert.ok(!r.log.some(x => x.startsWith('claim')));
  const stranger = connect(r, { tab: 12, url: ICLOUD });
  await stranger.raw({ protocol: 1, type: 'approve-create', requestId: 1 });
  assert.equal(stranger.closed, true);
  assert.equal((await broker.call('approve-create')).ok, true);
  assert.equal((await broker.call('approve-create')).ok, false);
  assert.ok(r.log.filter(x => x === 'claim:generate').length <= 1);
  assert.ok(!r.log.includes('claim:reserve'));
  assert.equal((await source.call('poll', { token })).phase, 'failed');
});

test('approval is refused after revision change, settings exclusion, source loss or expiry', async () => {
  const cases = [
    r => { r.prefs.revision = crypto.randomUUID(); },
    r => { r.nativeSettings.read = async () => ({ state: 'ok', settings: { ...defaultSettings(), excludedOrigins: ['https://signup.example.org'] } }); },
    r => { r.prefs.enabled = false; },
    r => { r.tabs.get(5).url = 'https://signup.example.org/other'; },
    () => 'expire'
  ];
  for (const mutate of cases) {
    const r = rig(); await install(r);
    const source = connect(r); await source.call('begin');
    const broker = connect(r, { tab: 9, url: ICLOUD }); await broker.call('begin');
    await settleTo(broker, ['needs-creation']);
    const real = Date.now;
    try {
      if (mutate(r) === 'expire') Date.now = () => real() + 130000;
      assert.equal((await broker.call('approve-create')).ok, false);
    } finally { Date.now = real; }
    assert.ok(!r.log.some(x => x.startsWith('claim') || /^main:(generate|reserve)/.test(x)));
    assert.equal((await broker.call('approve-create')).ok, false);
  }
});

test('approval racing a source change during its authorization never reaches a claim', async () => {
  const r = rig(); await install(r);
  const source = connect(r); await source.call('begin');
  const broker = connect(r, { tab: 9, url: ICLOUD }); await broker.call('begin');
  await settleTo(broker, ['needs-creation']);
  const original = r.nativeClient.readPreferences;
  let calls = 0;
  r.nativeClient.readPreferences = async () => { const reply = await original(); if (++calls === 2) r.prefs.revision = crypto.randomUUID(); return reply; };
  const approved = await broker.call('approve-create');
  r.nativeClient.readPreferences = original;
  assert.equal(approved.ok, false);
  for (let i = 0; i < 4; i++) await broker.call('poll');
  assert.ok(!r.log.some(x => x.startsWith('claim') || /^main:(generate|reserve)/.test(x)));
});

test('confirmed exact journal reuse skips approval, generate, reserve and every native claim', async () => {
  const r = rig({ confirmed: true }); await install(r);
  const { source, token, state } = await ready(r, { approve: false });
  assert.equal(state.phase, 'ready');
  assert.ok(!r.log.some(x => x.startsWith('claim') || x === 'record' || /^main:(generate|reserve)/.test(x)));
  assert.equal((await source.call('poll', { token })).phase, 'ready');
  assert.equal((await source.call('fresh-fill', { token })).alias, 'x@icloud.com');
});

test('lookup failure clears the alias and closes only the still-owned iCloud tab', async () => {
  const r = rig({ mainFails: 'list' }); await install(r);
  const { source, token, state } = await ready(r);
  assert.equal(state.ok === false || state.phase === 'failed', true);
  await new Promise(x => setTimeout(x, 5));
  assert.equal(r.log.filter(x => x === 'remove:9').length, 1);
  assert.ok(!r.log.some(x => x.startsWith('claim')));
  assert.equal((await source.call('fresh-fill', { token })).ok, false);
});

test('cleanup never closes an iCloud tab that navigated away, repeatedly or on disconnect', async () => {
  const r = rig({ mainFails: 'list' }); await install(r);
  const source = connect(r); await source.call('begin');
  const broker = connect(r, { tab: 9, url: ICLOUD }); await broker.call('begin');
  r.tabs.get(9).url = 'https://elsewhere.example.net/page';
  await broker.call('poll'); await broker.call('poll');
  broker.drop(); source.drop();
  await new Promise(x => setTimeout(x, 5));
  assert.equal(r.log.some(x => x.startsWith('remove:')), false);
});

test('cleanup after failure is idempotent and does not steal focus from another active tab', async () => {
  const r = rig({ mainFails: 'list' }); await install(r);
  const source = connect(r); await source.call('begin');
  const broker = connect(r, { tab: 9, url: ICLOUD }); await broker.call('begin');
  r.tabs.get(9).active = false; r.tabs.get(6).active = true;
  await broker.call('poll'); await broker.call('poll');
  broker.drop(); source.drop(); for (const l of r.removed) l(9);
  await new Promise(x => setTimeout(x, 5));
  assert.equal(r.log.filter(x => x === 'remove:9').length, 1);
  assert.equal(r.log.some(x => x.startsWith('update:')), false);
});

test('completion does not refocus the source when the iCloud tab is no longer active', async () => {
  const r = rig({ confirmed: true }); await install(r);
  const original = r.nativeClient.markConfirmed;
  r.nativeClient.markConfirmed = async (...args) => { r.tabs.get(9).active = false; return original(...args); };
  const { state } = await ready(r, { approve: false });
  assert.equal(state.phase, 'ready');
  assert.equal(r.log.some(x => x.startsWith('update:')), false);
});

test('cleanup preserves a broker navigated to another iCloud page', async () => {
  const run = rig(); await install(run);
  const source = connect(run);
  const { token } = await source.call('begin');
  run.tabs.get(9).url = ICLOUD + 'photos/';
  await source.call('cancel', { token });
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(run.log.includes('remove:9'), false);
});

test('cleanup accepts a browser-proven pending broker and retries only an uncommitted blank', async () => {
  for (const pending of [true, false]) {
    const run = rig(); await install(run);
    const source = connect(run);
    const { token } = await source.call('begin');
    Object.assign(run.tabs.get(9), { url: 'about:blank', ...(pending ? { pendingUrl: ICLOUD } : {}) });
    await source.call('cancel', { token });
    await new Promise(resolve => setTimeout(resolve, 5));
    if (!pending) {
      assert.equal(run.log.includes('remove:9'), false);
      run.tabs.get(9).url = ICLOUD;
      await new Promise(resolve => setTimeout(resolve, 220));
    }
    assert.equal(run.log.filter(value => value === 'remove:9').length, 1);
    assert.equal(run.log.some(value => value.startsWith('update:')), false);
  }
});

test('completion rechecks broker focus after reading the source tab', async () => {
  const run = rig({ confirmed: true }); await install(run);
  const originalConfirmed = run.nativeClient.markConfirmed;
  const originalGet = run.browserApi.tabs.get;
  let confirmed = false, sourceReads = 0;
  run.nativeClient.markConfirmed = async (...args) => { const result = await originalConfirmed(...args); confirmed = true; return result; };
  run.browserApi.tabs.get = async identifier => {
    if (identifier === 5 && confirmed && ++sourceReads === 3) run.tabs.get(9).active = false;
    return originalGet(identifier);
  };
  const { state } = await ready(run, { approve: false });
  assert.equal(state.phase, 'ready');
  assert.equal(run.log.some(value => value.startsWith('update:')), false);
});

test('broker reconnect at the creation pause fails without any Apple write', async () => {
  const run = rig(); await install(run);
  const source = connect(run); const { token } = await source.call('begin');
  const broker = connect(run, { tab: 9, url: ICLOUD }); await broker.call('begin');
  await settleTo(broker, ['needs-creation']);
  const reconnected = connect(run, { tab: 9, url: ICLOUD });
  assert.equal(reconnected.closed, true);
  assert.equal((await source.call('poll', { token })).phase, 'failed');
  assert.equal(run.log.some(value => value.startsWith('claim:') || /^main:(generate|reserve)/.test(value)), false);
});

test('source disconnect between approval authorization awaits cannot consume a claim', async () => {
  const run = rig(); await install(run);
  const source = connect(run); await source.call('begin');
  const broker = connect(run, { tab: 9, url: ICLOUD }); await broker.call('begin');
  await settleTo(broker, ['needs-creation']);
  const original = run.nativeClient.readPreferences;
  let calls = 0;
  run.nativeClient.readPreferences = async () => { const reply = await original(); if (++calls === 2) source.drop(); return reply; };
  assert.equal((await broker.call('approve-create')).ok, false);
  assert.equal(run.log.some(value => value.startsWith('claim:') || /^main:(generate|reserve)/.test(value)), false);
});
