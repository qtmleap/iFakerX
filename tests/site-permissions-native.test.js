import test from 'node:test';
import assert from 'node:assert/strict';
import { env, origin, confirmed, okReply, settle, POLICY_KEY, R1, R2 } from './helpers/native-settings-env.js';

const pageOf = (current, id) => {
  const page = current.port();
  Object.assign(page.sender, { tab: { id }, documentId: 'd' + id });
  return page;
};
const stopsOf = page => page.messages.filter(item => item.type === 'stop');
const busy = request => ({ protocol: 1, requestId: request.requestId, error: 'native-busy' });

async function twoTabs(replyWith) {
  const current = env({ native: request => replyWith(request) });
  const pages = [1, 2].map(id => pageOf(current, id));
  const contexts = pages.map(page => current.authority.bindDocument(page));
  return { current, pages, contexts };
}

// A busy host is reported as native-unavailable, the reason that the page and the popup know.
for (const [failure, fail, reason] of [['native-timeout', () => new Promise(() => {}), 'native-timeout'], ['native-busy', busy, 'native-unavailable']]) {
  test(`a single ${failure} during authorize denies only that request and every bound tab keeps working`, async context => {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    let respond = okReply;
    const { current, pages, contexts } = await twoTabs(request => respond(request));
    const [first, second] = contexts;
    const before = await current.authority.authorize(first, 'scan');
    assert.equal(before.ok, true);
    assert.equal((await current.authority.authorize(second, 'scan')).ok, true);

    respond = fail;
    const reads = current.calls.length;
    const pending = current.authority.authorize(first, 'fill');
    for (let index = 0; index < 20 && current.calls.length === reads; index += 1) await settle();
    context.mock.timers.tick(2000);
    assert.deepEqual(await pending, { ok: false, reason });
    for (let index = 0; index < 5; index += 1) await settle();
    assert.equal(current.calls.length, reads + 1, 'no reconcile reads the settings again');
    assert.deepEqual(pages.map(page => [stopsOf(page).length, page.closed]), [[0, 0], [0, 0]]);
    assert.deepEqual(contexts.map(item => [item.live, item.revoked]), [[true, false], [true, false]]);

    respond = okReply;
    for (const item of [second, first]) {
      const after = await current.authority.authorize(item, 'fill');
      assert.deepEqual([after.ok, after.revision], [true, before.revision], 'the revision did not move');
    }
  });
}

test('a changed policy, a new native revision and lasting native failures still halt every bound tab', async () => {
  const error = code => request => ({ protocol: 1, requestId: request.requestId, error: code });
  const cases = [['policy', request => okReply(request, confirmed({ excludedOrigins: [origin] }))],
    ['revision', request => okReply(request, confirmed(), R2)], ['absent', error('native-settings-absent')],
    ['unavailable', error('native-unavailable')], ['invalid', error('native-invalid-settings')]];
  for (const [name, changed] of cases) {
    let respond = request => okReply(request, confirmed(), R1);
    const { current, pages, contexts } = await twoTabs(request => respond(request));
    for (const item of contexts) assert.equal((await current.authority.authorize(item, 'scan')).ok, true, name);
    respond = changed;
    assert.deepEqual(await current.authority.authorize(contexts[0], 'fill'), { ok: false, reason: 'policy-changed' }, name);
    assert.deepEqual(pages.map(page => stopsOf(page).length), [1, 1], name);
    assert.deepEqual(contexts.map(item => item.live), [false, false], name);
    for (const item of contexts) for (const stop of stopsOf(item.port)) current.authority.acknowledgeStop(item, stop.stopId);
  }
});

const legacy = () => confirmed({ excludedOrigins: ['https://legacy.example'] });
const staging = offer => {
  const current = env({ stored: { [POLICY_KEY]: legacy() }, native: request => request.operation === 'stage-import'
    ? { protocol: 1, requestId: request.requestId, candidateId: R2, candidateHash: 'a'.repeat(64) }
    : { ...okReply(request), ...offer } });
  return { current, staged: () => current.calls.filter(request => request.operation === 'stage-import') };
};

test('stageLegacy offers stored legacy exclusions even when native state is already ok after host-first launch', async () => {
  const { current, staged } = staging({ canStageLegacy: true });
  await current.authority.reconcile();
  await current.authority.reconcile();
  assert.deepEqual(staged().map(request => request.policy), [legacy()]);
  assert.deepEqual(current.reads, [POLICY_KEY]);
});

test('a ready native store without canStageLegacy never reads browser storage or stages', async () => {
  for (const offer of [{}, { canStageLegacy: false }]) {
    const { current, staged } = staging(offer);
    await current.authority.reconcile();
    assert.equal((await current.authority.getState()).state, 'ok');
    assert.deepEqual([current.reads, staged()], [[], []]);
  }
});

test('a canStageLegacy that is not a boolean, or any other extra reply key, is rejected without reading storage', async () => {
  for (const offer of [{ canStageLegacy: 'true' }, { canStageLegacy: 1 }, { canStageLegacy: true, extra: true }]) {
    const { current, staged } = staging(offer);
    await current.authority.reconcile();
    assert.equal((await current.authority.getState()).nativeError, 'native-invalid-settings');
    assert.deepEqual([current.reads, staged()], [[], []]);
  }
});

const failures = [['native-timeout', () => new Promise(() => {}), 'native-timeout'], ['native-busy', busy, 'native-unavailable']];
/** Waits until the host was asked, then lets an unanswered request run into its timeout. */
async function answered(context, current, reads, pending) {
  for (let index = 0; index < 20 && current.calls.length === reads; index += 1) await settle();
  context.mock.timers.tick(2000);
  return pending;
}
const untouched = (pages, contexts) => {
  assert.deepEqual(pages.map(page => [stopsOf(page).length, page.closed]), [[0, 0], [0, 0]]);
  assert.deepEqual(contexts.map(item => item.live), [true, true]);
};

for (const [failure, fail, reason] of failures) {
  test(`getState during a single ${failure} reports it and stops no bound tab`, async context => {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    let respond = okReply;
    const { current, pages, contexts } = await twoTabs(request => respond(request));
    const before = await current.authority.authorize(contexts[0], 'scan');

    respond = fail;
    const state = await answered(context, current, current.calls.length, current.authority.getState());
    assert.deepEqual([state.state, state.nativeError, state.settings, state.revision], ['unreadable', reason, null, before.revision]);
    untouched(pages, contexts);

    respond = okReply;
    assert.equal((await current.authority.getState()).state, 'ok');
    assert.equal((await current.authority.authorize(contexts[0], 'fill')).revision, before.revision);
    untouched(pages, contexts);
  });

  for (const next of ['authorize', 'reconcile']) {
    test(`a cold worker whose first read is ${failure} adopts the next ${next} read without stopping a tab`, async context => {
      context.mock.timers.enable({ apis: ['setTimeout'] });
      let respond = fail;
      const { current, pages, contexts } = await twoTabs(request => respond(request));
      // The read that the worker starts with is the transient one.
      for (let index = 0; index < 20 && current.calls.length === 0; index += 1) await settle();
      respond = okReply;
      context.mock.timers.tick(2000);
      if (next === 'reconcile') await current.authority.reconcile();
      for (const item of contexts) assert.equal((await current.authority.authorize(item, 'fill')).ok, true);
      untouched(pages, contexts);
    });
  }
}

/** A host-first install: the native defaults are offered the old policy until a candidate waits beside them. */
function hostFirst({ stored, stage = () => null, paused = true }) {
  let staged = false;
  const current = env({ stored, native: request => {
    if (request.operation === 'stage-import') {
      const failure = stage(request);
      if (failure) return failure;
      staged = true;
      return { protocol: 1, requestId: request.requestId, candidateId: R2, candidateHash: 'a'.repeat(64) };
    }
    return staged && paused ? { protocol: 1, requestId: request.requestId, error: 'migration-pending' }
      : { ...okReply(request), canStageLegacy: true };
  } });
  const pages = [1, 2].map(id => pageOf(current, id));
  const contexts = pages.map(page => current.authority.bindDocument(page));
  return { current, pages, contexts, staged: () => current.calls.filter(request => request.operation === 'stage-import') };
}
const excluding = () => ({ [POLICY_KEY]: confirmed({ excludedOrigins: [origin] }) });

for (const [name, stored] of [['an old exclusion', excluding()], ['no old policy', {}]]) {
  test(`host-first with a storage read error denies and reads again on the next call, then finds ${name}`, async () => {
    const { current, pages, contexts, staged } = hostFirst({ stored });
    const read = current.browserApi.storage.local.get;
    let attempts = 0;
    current.browserApi.storage.local.get = async () => { attempts += 1; throw new Error('storage'); };
    for (const expected of [2, 3]) {
      assert.deepEqual(await current.authority.authorize(contexts[0], 'fill'), { ok: false, reason: 'native-unavailable' });
      assert.equal(attempts, expected, 'read again by every call');
    }
    assert.equal(staged().length, 0);
    untouched(pages, contexts);

    current.browserApi.storage.local.get = read;
    const result = await current.authority.authorize(contexts[0], 'fill');
    assert.equal(result.ok, !stored[POLICY_KEY]);
    assert.equal(staged().length, stored[POLICY_KEY] ? 1 : 0);
    untouched(pages, contexts);
  });
}

test('host-first with a busy stageImport denies, stops nothing and retries until the candidate is staged', async () => {
  let failing = true;
  // The host still answers with the offer afterwards, as a read that was sent before the candidate would.
  const { current, pages, contexts, staged } = hostFirst({ stored: excluding(), stage: request => failing ? busy(request) : null, paused: false });
  const denied = { ok: false, reason: 'native-unavailable' };
  assert.deepEqual(await current.authority.authorize(contexts[0], 'fill'), denied);
  assert.equal((await current.authority.getState()).nativeError, 'native-unavailable');
  assert.equal(staged().length, 3);
  untouched(pages, contexts);

  failing = false;
  assert.deepEqual(await current.authority.authorize(contexts[0], 'fill'), denied);
  assert.equal(staged().length, 4);
  assert.equal((await current.authority.getState()).nativeError, 'migration-pending');
  assert.deepEqual(await current.authority.authorize(contexts[1], 'fill'), denied);
  assert.equal(staged().length, 4, 'a staged policy is not staged again');
  untouched(pages, contexts);
});

test('host-first with an old policy that does not validate denies and stages nothing', async () => {
  const { current, pages, contexts, staged } = hostFirst({ stored: { [POLICY_KEY]: { excludedOrigins: [origin] } } });
  assert.deepEqual(await current.authority.authorize(contexts[0], 'fill'), { ok: false, reason: 'native-unavailable' });
  assert.equal(staged().length, 0);
  untouched(pages, contexts);
});

test('host-first staging answered with native-already-active reads the chosen store again and is not repeated', async () => {
  const { current, contexts, staged } = hostFirst({ stored: excluding(),
    stage: request => ({ protocol: 1, requestId: request.requestId, error: 'native-already-active' }) });
  for (const item of contexts) assert.equal((await current.authority.authorize(item, 'fill')).ok, true);
  assert.equal(staged().length, 1);
});
