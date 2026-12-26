import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createHash, webcrypto } from 'node:crypto';

const { icloudJob } = await import('../experimental/hme/icloud-job.ts').catch(() => ({}));
const operationId = '12345678-1234-4234-8234-123456789abc';
const documentEpoch = 'document-epoch';
const salt = 'a'.repeat(64);
const label = `iFakerX-hme-v1-${'b'.repeat(64)}-${operationId}`;
const alias = 'candidate@icloud.com';
const digest = createHash('sha256').update(`${salt}\0${alias}`).digest('hex');
const endpoint = 'https://p123-maildomainws.icloud.com';
const owned = { label, hme: alias, isActive: true };
const list = entries => ({ success: true, result: { hmeEmails: entries } });
const setup = url => ({ webservices: { premiummailsettings: { status: 'active', url } } });
const generate = candidate => ({ success: true, result: { hme: candidate } });
const reserve = value => ({ success: true, result: { hme: value } });

function realm(responses = []) {
  assert.equal(typeof icloudJob, 'function', 'serializable iCloud job entry point exists');
  let now = 1000;
  let timerId = 0;
  const requests = [];
  const timers = new Map();
  const timeouts = [];
  const context = vm.createContext({
    URL, TextEncoder, Uint8Array, crypto: webcrypto,
    Date: { now: () => now },
    AbortSignal: { timeout: milliseconds => { timeouts.push(milliseconds); return { milliseconds }; } },
    setTimeout: (callback, milliseconds) => { timers.set(++timerId, { callback, at: now + milliseconds }); return timerId; },
    clearTimeout: identifier => timers.delete(identifier),
    location: { origin: 'https://www.icloud.com', href: 'https://www.icloud.com/' },
    document: { visibilityState: 'visible' },
    fetch: async (url, options) => {
      requests.push({ url, options });
      const next = responses.shift();
      if (typeof next === 'function') return next(url, options);
      if (next instanceof Error) throw next;
      assert.ok(next, `unexpected mocked request: ${url}`);
      return { ok: true, redirected: false, type: 'cors', url, json: async () => next };
    },
  });
  context.top = context;
  context.self = context;
  const invoke = vm.runInContext(`(${icloudJob.toString()})`, context);
  const command = value => {
    const result = invoke(value);
    assert.equal(typeof result?.then, 'undefined', 'executeScript never awaits a long Promise');
    return JSON.parse(JSON.stringify(result));
  };
  return {
    context, command, requests, timers, timeouts,
    start: (operation = {}) => command({ type: 'start', operation: { id: operationId, label, salt, phase: 'prepared', ...operation }, documentEpoch, expiresAt: now + 120000 }),
    read: (epoch = documentEpoch) => command({ type: 'read', operationId, documentEpoch: epoch }),
    advance: (stage, permit) => command({ type: 'advance', operationId, documentEpoch, stage, ...(permit ? { permit } : {}) }),
    expire: () => { now += 120001; for (const timer of [...timers.values()]) if (timer.at <= now) timer.callback(); },
  };
}

const permit = (stage, suffix = 'a') => ({ id: `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa${suffix}`, stage, operationId, documentEpoch });
const settle = async () => { for (let index = 0; index < 20; index += 1) await new Promise(resolve => setImmediate(resolve)); };
async function advance(job, stage, permission) {
  const state = job.advance(stage, permission);
  assert.equal(state.ok, true);
  assert.equal(state.busy, true);
  await settle();
  for (let index = 0; index < 100 && job.read().busy; index += 1) await new Promise(resolve => setTimeout(resolve, 10));
  return job.read();
}
async function ready(job) {
  assert.deepEqual(job.start(), { ok: true, phase: 'new', busy: false });
  assert.equal((await advance(job, 'validate')).phase, 'validated');
  assert.equal((await advance(job, 'list')).phase, 'ready');
}

test('serialized MAIN entry point completes one generate and reserve with no alias before verification', async () => {
  const job = realm([setup(`${endpoint}/`), list([]), generate(alias), reserve(owned), list([owned])]);
  await ready(job);
  const generated = await advance(job, 'generate', permit('generate'));
  assert.deepEqual(generated, { ok: true, phase: 'generated', busy: false, digest });
  assert.equal(JSON.stringify(generated).includes(alias), false);
  assert.equal((await advance(job, 'reserve', permit('reserve', 'b'))).phase, 'reserved');
  assert.deepEqual(await advance(job, 'verify'), { ok: true, phase: 'verified', busy: false, digest, alias });
  assert.deepEqual(job.requests.map(request => [request.url, request.options.method]), [
    ['https://setup.icloud.com/setup/ws/1/validate', 'POST'], [`${endpoint}/v2/hme/list`, 'GET'],
    [`${endpoint}/v1/hme/generate`, 'POST'], [`${endpoint}/v1/hme/reserve`, 'POST'], [`${endpoint}/v2/hme/list`, 'GET'],
  ]);
  for (const { options } of job.requests) {
    assert.equal(options.credentials, 'include');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    assert.equal(Object.hasOwn(options, 'headers'), false);
  }
  assert.deepEqual(JSON.parse(job.requests[3].options.body), { hme: alias, label, note: 'iFakerX experimental signup alias' });
  assert.deepEqual(job.timeouts, [15000, 15000, 15000, 15000, 15000]);
});

test('duplicate starts and advances cannot resend a write or reuse a permit for reserve', async () => {
  let release;
  const job = realm([setup(`${endpoint}/`), list([]), url => new Promise(resolve => { release = () => resolve({ ok: true, redirected: false, type: 'cors', url, json: async () => generate(alias) }); }), reserve(owned)]);
  await ready(job);
  const permission = permit('generate');
  assert.equal(job.advance('generate', permission).busy, true);
  assert.equal(job.advance('generate', permit('generate', 'c')).busy, true);
  assert.equal(job.start().busy, true);
  assert.equal(job.requests.length, 3);
  release();
  await settle();
  assert.equal(job.advance('generate', permit('generate', 'd')).phase, 'generated');
  assert.equal(job.advance('reserve', { ...permission, stage: 'reserve' }).ok, false);
  assert.equal(job.requests.length, 3);
  await advance(job, 'reserve', permit('reserve', 'b'));
  job.advance('reserve', permit('reserve', 'e'));
  assert.equal(job.requests.length, 4);
});

test('write response loss permanently stops the document job without leaking the raw error', async () => {
  for (const failingStage of ['generate', 'reserve']) {
    const responses = [setup(`${endpoint}/`), list([]), failingStage === 'generate' ? new Error(alias) : generate(alias), new Error(alias)];
    const job = realm(responses);
    await ready(job);
    if (failingStage === 'reserve') await advance(job, 'generate', permit('generate'));
    assert.equal((await advance(job, failingStage, permit(failingStage, 'b'))).phase, 'failed');
    const count = job.requests.length;
    job.advance(failingStage, permit(failingStage, 'c'));
    job.start();
    await settle();
    assert.equal(job.requests.length, count);
    assert.equal(JSON.stringify(job.read()).includes(alias), false);
  }
});

test('every action rejects wrong epoch, hidden or non-top documents and non-exact iCloud origins', async () => {
  for (const mutate of [
    job => { job.context.document.visibilityState = 'hidden'; },
    job => { job.context.top = {}; },
    job => { job.context.location.origin = 'https://icloud.com'; },
    job => { job.context.location.origin = 'https://www.icloud.com.evil.test'; },
  ]) {
    const job = realm();
    job.start();
    mutate(job);
    for (const command of [
      { type: 'read', operationId, documentEpoch },
      { type: 'advance', operationId, documentEpoch, stage: 'validate' },
      { type: 'dispose', operationId, documentEpoch },
      { type: 'start', operation: { id: operationId, label, salt, phase: 'prepared' }, documentEpoch, expiresAt: 121000 },
    ]) assert.equal(job.command(command).ok, false);
    assert.equal(job.requests.length, 0);
  }
  const job = realm();
  job.start();
  assert.equal(job.read('stale').ok, false);
  assert.equal(job.command({ type: 'advance', operationId, documentEpoch: 'stale', stage: 'validate' }).ok, false);
  assert.equal(job.command({ type: 'dispose', operationId, documentEpoch: 'stale' }).ok, false);
  assert.equal(job.requests.length, 0);
});

test('expiry and dispose clear candidates and cannot revive in-flight generation', async () => {
  for (const action of ['expire', 'dispose']) {
    let release;
    const job = realm([setup(`${endpoint}/`), list([]), url => new Promise(resolve => { release = () => resolve({ ok: true, redirected: false, type: 'cors', url, json: async () => generate(alias) }); })]);
    await ready(job);
    job.advance('generate', permit('generate'));
    if (action === 'expire') job.expire();
    else job.command({ type: 'dispose', operationId, documentEpoch });
    release();
    await settle();
    assert.equal(job.read().phase, 'failed');
    assert.equal(JSON.stringify(job.read()).includes(alias), false);
    for (const state of job.context.__ifakerxHmeDebugJobsV1.values()) assert.equal(state.candidate, undefined);
    assert.equal(job.requests.length, 3);
  }
});

test('validate rejects malformed API roots, inactive service, redirects and unsafe response types', async () => {
  for (const address of [
    'http://p123-maildomainws.icloud.com/', 'https://p123-maildomainws.icloud.com:444/',
    'https://p123-maildomainws.icloud.com.evil.test/', 'https://user@p123-maildomainws.icloud.com/',
    'https://p123-maildomainws.icloud.com/v2/hme/list', 'https://p123-maildomainws.icloud.com/?test=1',
    'https://p123-maildomainws.icloud.com/#hash', 'https://maildomainws.icloud.com/',
  ]) {
    const job = realm([setup(address)]);
    job.start();
    assert.equal((await advance(job, 'validate')).phase, 'failed', address);
    assert.equal(job.requests.length, 1);
  }
  for (const response of [
    { ok: false }, { redirected: true }, { type: 'opaque' }, { url: 'https://evil.test/' },
  ]) {
    const job = realm([url => ({ ok: true, redirected: false, type: 'cors', url, json: async () => setup(`${endpoint}/`), ...response })]);
    job.start();
    assert.equal((await advance(job, 'validate')).phase, 'failed');
  }
  const job = realm([{ webservices: { premiummailsettings: { status: 'inactive', url: `${endpoint}/` } } }]);
  job.start();
  assert.equal((await advance(job, 'validate')).phase, 'failed');
});

test('prepared operation refuses existing labels without returning account lists', async () => {
  const job = realm([setup(`${endpoint}/`), list([owned, { label: 'unrelated', hme: 'private@icloud.com', isActive: true }])]);
  job.start();
  await advance(job, 'validate');
  assert.deepEqual(await advance(job, 'list'), { ok: true, phase: 'failed', busy: false });
  assert.equal(job.advance('generate', permit('generate')).ok, false);
  assert.equal(job.requests.length, 2);
});

test('read-only native recovery verifies only exact unique active own-label and alias with salted digest', async () => {
  for (const phase of ['confirmed', 'reserve-dispatched', 'needs-manual-review']) {
    const job = realm([setup(`${endpoint}/`), list([owned])]);
    job.start({ phase, digest });
    await advance(job, 'validate');
    assert.deepEqual(await advance(job, 'list'), { ok: true, phase: 'verified', busy: false, digest, alias });
    assert.equal(job.advance('generate', permit('generate')).ok, false);
    assert.equal(job.requests.length, 2);
  }
  for (const entries of [
    [], [owned, owned], [{ ...owned, isActive: false }], [{ ...owned, hme: 'other@icloud.com' }],
    [owned, { ...owned, label: 'unrelated' }],
  ]) {
    const job = realm([setup(`${endpoint}/`), list(entries)]);
    job.start({ phase: 'confirmed', digest });
    await advance(job, 'validate');
    assert.equal((await advance(job, 'list')).phase, 'failed');
    assert.equal(JSON.stringify(job.read()).includes(alias), false);
  }
});

test('generate rejects unexpected candidates and reserve or verify never accepts a loose match', async () => {
  for (const candidate of ['alias@example.com', 'alias@icloud.com.evil.test', 'alias@ICLOUD.COM', 'alias@icloud.com\n', '@icloud.com']) {
    const job = realm([setup(`${endpoint}/`), list([]), generate(candidate)]);
    await ready(job);
    assert.equal((await advance(job, 'generate', permit('generate'))).phase, 'failed');
    assert.equal(job.requests.length, 3);
  }
  for (const badResponse of [reserve({ ...owned, hme: 'other@icloud.com' }), reserve({ ...owned, label: 'other' }), reserve({ ...owned, isActive: false })]) {
    const job = realm([setup(`${endpoint}/`), list([]), generate(alias), badResponse]);
    await ready(job);
    await advance(job, 'generate', permit('generate'));
    assert.equal((await advance(job, 'reserve', permit('reserve', 'b'))).phase, 'failed');
  }
  const job = realm([setup(`${endpoint}/`), list([]), generate(alias), reserve(owned), list([owned, { ...owned, label: 'other' }])]);
  await ready(job);
  await advance(job, 'generate', permit('generate'));
  await advance(job, 'reserve', permit('reserve', 'b'));
  assert.equal((await advance(job, 'verify')).phase, 'failed');
});

test('invalid permissions cannot cause a send and disposed operation cannot be restarted', async () => {
  const job = realm([setup(`${endpoint}/`), list([])]);
  await ready(job);
  for (const permission of [undefined, { ...permit('generate'), id: 'bad' }, permit('reserve'), { ...permit('generate'), operationId: 'other' }, { ...permit('generate'), documentEpoch: 'stale' }]) {
    assert.equal(job.advance('generate', permission).ok, false);
  }
  assert.equal(job.requests.length, 2);
  assert.equal(job.command({ type: 'dispose', operationId, documentEpoch }).phase, 'failed');
  assert.equal(job.start().phase, 'failed');
  assert.equal(job.advance('generate', permit('generate')).ok, false);
});

test('malformed starts and lost native candidates fail closed without throwing or sending', () => {
  for (const operation of [
    { label: 7 }, { label: `other-${label}` }, { salt: 'short' }, { id: 'not-an-operation' },
    { phase: 'generated', digest }, { phase: 'generate-dispatched' }, { phase: 'confirmed' },
    { digest }, { phase: 'needs-manual-review' },
  ]) {
    const job = realm();
    assert.doesNotThrow(() => assert.equal(job.start(operation).ok, false));
    assert.equal(job.requests.length, 0);
  }
});

test('a requested long lifetime is capped at two minutes and expired candidates leave no state', async () => {
  const job = realm([setup(`${endpoint}/`), list([]), generate(alias)]);
  job.command({ type: 'start', operation: { id: operationId, label, salt, phase: 'prepared' }, documentEpoch, expiresAt: 999999999 });
  await advance(job, 'validate');
  await advance(job, 'list');
  await advance(job, 'generate', permit('generate'));
  job.expire();
  assert.equal(job.context.__ifakerxHmeDebugJobsV1.size, 0);
  assert.equal(job.read().ok, false);
  assert.equal(job.advance('reserve', permit('reserve', 'b')).ok, false);
  assert.equal(job.requests.length, 3);
});

test('foreground loss while a request is outstanding cannot expose a late alias or send the next stage', async () => {
  let release;
  const job = realm([setup(`${endpoint}/`), list([]), url => new Promise(resolve => { release = () => resolve({ ok: true, redirected: false, type: 'cors', url, json: async () => generate(alias) }); })]);
  await ready(job);
  job.advance('generate', permit('generate'));
  job.context.document.visibilityState = 'hidden';
  release();
  await settle();
  job.context.document.visibilityState = 'visible';
  assert.equal(job.read().phase, 'failed');
  assert.equal(job.advance('reserve', permit('reserve', 'b')).ok, false);
  assert.equal(job.requests.length, 3);
});
