import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { origin, settle, message, cancellablePageSession } from './helpers/native-settings-env.js';

test('page authorization cancellation frees the request tail and ignores the obsolete malformed response', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const page = cancellablePageSession(context);
  const cancellation = new AbortController();
  let canceled;
  page.session.authorize('fill', { signal: cancellation.signal }).then(result => { canceled = result; });
  await settle();
  assert.equal(page.posted.length, 1);
  cancellation.abort();
  await settle();
  assert.deepEqual(canceled, { ok: false, reason: 'cancelled' });
  const replacement = page.session.authorize('fill');
  await settle();
  assert.deepEqual(page.posted.map(request => request.requestId), [1, 2]);
  page.respond(1, { origin: 'https://other.example', documentEpoch: '' });
  assert.equal(page.invalidations, 0);
  page.respond(2);
  assert.equal((await replacement).ok, true);
  context.mock.timers.tick(10000);
  assert.equal(page.invalidations, 0);
  assert.deepEqual(page.posted, [
    { protocol: 4, type: 'authorize', requestId: 1, operation: 'fill' },
    { protocol: 4, type: 'authorize', requestId: 2, operation: 'fill' }
  ]);
});

test('an already canceled authorization is never posted', async context => {
  const page = cancellablePageSession(context);
  const cancellation = new AbortController();
  cancellation.abort();
  let canceled;
  page.session.authorize('scan', { signal: cancellation.signal }).then(result => { canceled = result; });
  await settle();
  assert.deepEqual(canceled, { ok: false, reason: 'cancelled' });
  assert.deepEqual(page.posted, []);
});

test('canceling a queued authorization settles without changing the preceding live request', async context => {
  const page = cancellablePageSession(context);
  const first = page.session.authorize('scan');
  await settle();
  const cancellation = new AbortController();
  let canceled;
  page.session.authorize('fill', { signal: cancellation.signal }).then(result => { canceled = result; });
  cancellation.abort();
  await settle();
  assert.deepEqual(canceled, { ok: false, reason: 'cancelled' });
  assert.equal(page.posted.length, 1);
  page.respond(1);
  assert.equal((await first).ok, true);
  const next = page.session.authorize('fill');
  await settle();
  assert.equal(page.posted[1].requestId, 2);
  page.respond(2);
  assert.equal((await next).ok, true);
});

test('a malformed response still closes a current authorization with an un-aborted signal', async context => {
  const page = cancellablePageSession(context);
  const cancellation = new AbortController();
  const pending = page.session.authorize('fill', { signal: cancellation.signal });
  await settle();
  page.respond(1, { origin: 'https://other.example' });
  assert.equal((await pending).ok, false);
  assert.equal(page.invalidations, 1);
});

for (const phase of ['before', 'queued', 'pending']) test(`address cancellation settles ${phase} dispatch and preserves session order`, async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const page = cancellablePageSession(context);
  const preceding = phase === 'queued' ? page.session.authorize('scan') : null;
  if (preceding) await settle();
  const cancellation = new AbortController();
  if (phase === 'before') cancellation.abort();
  let failure;
  page.session.requestAddress({ signal: cancellation.signal }).catch(error => { failure = error; });
  if (phase === 'pending') await settle();
  cancellation.abort();
  await settle();
  assert.equal(failure?.message, 'address-unavailable');
  assert.equal(page.posted.filter(request => request.type === 'address').length, phase === 'pending' ? 1 : 0);
  if (preceding) { page.respond(1); assert.equal((await preceding).ok, true); }
  const next = page.session.authorize('fill');
  await settle();
  const request = page.posted.at(-1);
  assert.equal(request.type, 'authorize');
  assert.equal(request.requestId, phase === 'before' ? 1 : 2);
  if (phase === 'pending') page.respond(1, { address: { city: 'obsolete' } });
  page.respond(request.requestId);
  assert.equal((await next).ok, true);
  context.mock.timers.tick(10000);
  assert.equal(page.invalidations, 0);
});

test('cancellation just before timeout cannot close the replacement authorization', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const page = cancellablePageSession(context);
  const cancellation = new AbortController();
  const obsolete = page.session.authorize('fill', { signal: cancellation.signal });
  await settle();
  context.mock.timers.tick(9999);
  cancellation.abort();
  assert.deepEqual(await obsolete, { ok: false, reason: 'cancelled' });
  const replacement = page.session.authorize('fill');
  await settle();
  context.mock.timers.tick(1);
  assert.equal(page.invalidations, 0);
  page.respond(2);
  assert.equal((await replacement).ok, true);
});
