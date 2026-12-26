import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmeSelectedClient, validSelectedAlias } from '../experimental/hme/selected-client.ts';

const revision = '11111111-1111-4111-8111-111111111111';
const catalogRevision = '33333333-3333-4333-8333-333333333333';
const alias = 'fixture.alias@icloud.com';
const preferences = { schemaVersion: 1, revision, enabled: true };
const siteRulesRevision = '44444444-4444-4444-8444-444444444444';
const siteRules = { schemaVersion: 1, revision: siteRulesRevision, excludedOrigins: ['https://bank.example.org', 'https://shop.example.org:8443'] };
const READS = { 'get-preferences': 'readPreferences', 'get-selected': 'readSelected' };

const selected = (changes = {}) => ({ revision: catalogRevision, preferences: { ...preferences }, siteRules, alias, ...changes });
const success = (request, changes = {}) => ({ ok: true, protocol: 1, requestId: request.requestId, context: { profileId: 'default' },
  ...(request.operation === 'get-selected' ? { selection: selected() } : { preferences: { ...preferences }, siteRules }), ...changes });
const failure = (request, changes = {}) => ({ ok: false, protocol: 1, requestId: request.requestId, reason: 'hme-disabled', ...changes });
const without = (value, key) => Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));

function clientFor(reply) {
  const sent = [];
  const client = createHmeSelectedClient({ browserApi: { runtime: { sendNativeMessage: async (application, message) => {
    sent.push({ application, message });
    return reply(message);
  } } } });
  return { client, sent };
}

const rejectsWith = (operation, reply, reason) => assert.rejects(clientFor(reply).client[READS[operation]](), { message: reason });

test('canonical lowercase iCloud aliases are accepted up to the local part limit', () => {
  for (const value of [alias, 'a@icloud.com', 'a.b_c-d+e0@icloud.com', `${'a'.repeat(64)}@icloud.com`])
    assert.equal(validSelectedAlias(value), true, value);
});

const REJECTED_ALIASES = {
  'uppercase local part': 'Fixture@icloud.com', 'one uppercase letter': 'fixturE@icloud.com', 'uppercase domain': 'fixture@iCloud.com',
  'leading space': ` ${alias}`, 'trailing space': `${alias} `, 'inner space': 'fix ture@icloud.com', 'trailing newline': `${alias}\n`,
  'leading tab': `\t${alias}`, 'NUL': 'fix\u0000ture@icloud.com', 'DEL': 'fix\u007fture@icloud.com', 'non-ASCII letter': 'fixturé@icloud.com',
  'full-width letter': 'ｆixture@icloud.com', 'Kelvin sign': '\u212A@icloud.com', 'other Apple domain': 'fixture@me.com',
  'relay domain': 'fixture@privaterelay.appleid.com', 'subdomain': 'fixture@mail.icloud.com', 'suffixed domain': 'fixture@icloud.com.example',
  'wildcard dot domain': 'fixture@icloudxcom', 'two separators': 'a@b@icloud.com', 'empty local part': '@icloud.com', 'no domain': 'fixture',
  'leading dot': '.fixture@icloud.com', 'trailing dot': 'fixture.@icloud.com', 'double dot': 'fix..ture@icloud.com',
  '65-character local part': `${'a'.repeat(65)}@icloud.com`, 'very long alias': `${'a'.repeat(10000)}@icloud.com`,
  'not a string': 7, 'boxed string': new String(alias), 'array': [alias], 'null': null, 'undefined': undefined
};

test('non-canonical aliases are rejected directly and inside an otherwise valid reply', async () => {
  for (const [name, value] of Object.entries(REJECTED_ALIASES)) {
    assert.equal(validSelectedAlias(value), false, name);
    if (value === null) continue; // A null alias is the legitimate "nothing selected" reply.
    await assert.rejects(clientFor(request => success(request, { selection: selected({ alias: value }) })).client.readSelected(),
      { message: 'invalid-reply' }, name);
  }
});

test('the outbound request carries the channel, protocol, operation and pinned revisions', async () => {
  const { client, sent } = clientFor(request => success(request));
  await client.readPreferences();
  await client.readSelected();
  await client.readSelected({ catalogRevision, preferencesRevision: revision, siteRulesRevision });
  const base = { channel: 'ifakerx-hme', protocol: 1 };
  assert.deepEqual(sent.map(({ application }) => application), Array(3).fill('application.id'));
  assert.deepEqual(sent.map(({ message }) => without(message, 'requestId')), [{ ...base, operation: 'get-preferences' },
    { ...base, operation: 'get-selected' }, { ...base, operation: 'get-selected', catalogRevision, preferencesRevision: revision, siteRulesRevision }]);
  assert.equal(new Set(sent.map(({ message }) => message.requestId)).size, 3);
});

test('valid canonical replies are returned unchanged', async () => {
  const profiles = ['default', revision, 'ABCDEF01-2345-4789-ABCD-EF0123456789'];
  for (const profileId of profiles) {
    const reply = await clientFor(request => success(request, { context: { profileId } })).client.readSelected();
    assert.deepEqual([reply.context.profileId, reply.selection.alias], [profileId, alias]);
  }
  assert.deepEqual((await clientFor(request => success(request)).client.readPreferences()).preferences, preferences);
  const none = await clientFor(request => success(request, { selection: selected({ alias: null }) })).client.readSelected();
  assert.equal(none.selection.alias, null);
  const disabled = { preferences: { ...preferences, enabled: false }, alias: null };
  const off = await clientFor(request => success(request, { selection: selected(disabled) })).client.readSelected();
  assert.equal(off.selection.preferences.enabled, false);
});

const ENVELOPES = {
  'null': () => null, 'undefined': () => undefined, 'a string': () => 'ok', 'a number': () => 1, 'a boolean': () => true,
  'an array': request => [success(request)], 'an empty object': () => ({}),
  'an extra channel key': request => success(request, { channel: 'ifakerx-hme' }),
  'an extra type key': request => success(request, { type: 'response' }),
  'a missing ok': request => without(success(request), 'ok'),
  'a truthy ok': request => success(request, { ok: 'true' }),
  'ok false with a payload': request => success(request, { ok: false }),
  'a missing protocol': request => without(success(request), 'protocol'),
  'another protocol': request => success(request, { protocol: 2 }),
  'a textual protocol': request => success(request, { protocol: '1' }),
  'a missing requestId': request => without(success(request), 'requestId'),
  'another requestId': request => success(request, { requestId: crypto.randomUUID() }),
  'a missing context': request => without(success(request), 'context'),
  'a null context': request => success(request, { context: null }),
  'an array context': request => success(request, { context: ['default'] }),
  'an extra context key': request => success(request, { context: { profileId: 'default', extra: true } }),
  'a non-UUID profile': request => success(request, { context: { profileId: 'other' } }),
  'an inherited ok': request => Object.assign(Object.create({ ok: true }), without(success(request), 'ok'), { extra: true })
};

test('forged reply envelopes are invalid for both operations', async () => {
  for (const operation of Object.keys(READS))
    for (const [name, reply] of Object.entries(ENVELOPES))
      await assert.rejects(clientFor(reply).client[READS[operation]](), { message: 'invalid-reply' }, `${operation}: ${name}`);
});

const BAD_PREFERENCES = {
  'null': null, 'an array': [preferences], 'a missing enabled': without(preferences, 'enabled'),
  'a missing revision': without(preferences, 'revision'), 'an extra key': { ...preferences, extra: true },
  'another schema': { ...preferences, schemaVersion: 2 }, 'a textual schema': { ...preferences, schemaVersion: '1' },
  'a non-UUID revision': { ...preferences, revision: 'revision-1' }, 'a short revision': { ...preferences, revision: revision.slice(1) },
  'a padded revision': { ...preferences, revision: `${revision}\n` }, 'a numeric revision': { ...preferences, revision: 1 },
  'a textual enabled': { ...preferences, enabled: 'true' }
};

test('forged preferences are invalid in both payloads', async () => {
  for (const [name, value] of Object.entries(BAD_PREFERENCES)) {
    await assert.rejects(clientFor(request => success(request, { preferences: value })).client.readPreferences(), { message: 'invalid-reply' }, name);
    await assert.rejects(clientFor(request => success(request, { selection: selected({ preferences: value }) })).client.readSelected(),
      { message: 'invalid-reply' }, name);
  }
});

const withOrigins = excludedOrigins => ({ ...siteRules, excludedOrigins });
const BAD_SITE_RULES = {
  'undefined': undefined, 'null': null, 'an array': [siteRules], 'missing origins': without(siteRules, 'excludedOrigins'), 'a missing revision': without(siteRules, 'revision'),
  'an extra key': { ...siteRules, extra: true }, 'another schema': { ...siteRules, schemaVersion: 2 }, 'a non-UUID revision': { ...siteRules, revision: 'rules-1' },
  'textual origins': withOrigins('https://bank.example.org'), 'a non-text origin': withOrigins([1]), 'an http origin': withOrigins(['http://bank.example.org']),
  'a path': withOrigins(['https://bank.example.org/']), 'an uppercase host': withOrigins(['https://Bank.example.org']), 'a default port': withOrigins(['https://bank.example.org:443']),
  'a wildcard': withOrigins(['https://*.example.org']), 'a local host': withOrigins(['https://localhost']),
  'a duplicate': withOrigins(['https://bank.example.org', 'https://bank.example.org']),
  '101 origins': withOrigins(Array.from({ length: 101 }, (_, index) => `https://s${index}.example.org`))
};

test('forged site rules are invalid in both payloads', async () => {
  for (const [name, value] of Object.entries(BAD_SITE_RULES)) {
    await assert.rejects(clientFor(request => success(request, { siteRules: value })).client.readPreferences(), { message: 'invalid-reply' }, name);
    await assert.rejects(clientFor(request => success(request, { selection: selected({ siteRules: value }) })).client.readSelected(), { message: 'invalid-reply' }, name);
  }
  const full = withOrigins(Array.from({ length: 100 }, (_, index) => `https://s${index}.example.org`));
  assert.deepEqual((await clientFor(request => success(request, { siteRules: full })).client.readPreferences()).siteRules, full);
  assert.deepEqual((await clientFor(request => success(request)).client.readSelected()).selection.siteRules, siteRules);
});

const BAD_SELECTIONS = {
  'null': null, 'an array': [selected()], 'a missing alias': without(selected(), 'alias'),
  'a missing revision': without(selected(), 'revision'), 'missing preferences': without(selected(), 'preferences'),
  'missing site rules': without(selected(), 'siteRules'),
  'an extra key': selected({ extra: true }), 'a non-UUID revision': selected({ revision: 'catalog-1' }),
  'an alias while disabled': selected({ preferences: { ...preferences, enabled: false } })
};

test('forged selections are invalid', async () => {
  for (const [name, selection] of Object.entries(BAD_SELECTIONS))
    await assert.rejects(clientFor(request => success(request, { selection })).client.readSelected(), { message: 'invalid-reply' }, name);
});

test('a reply carrying the other operation payload is invalid', async () => {
  await rejectsWith('get-selected', request => success({ ...request, operation: 'get-preferences' }), 'invalid-reply');
  await rejectsWith('get-preferences', request => success({ ...request, operation: 'get-selected' }), 'invalid-reply');
});

test('every allowed ok false reason reaches the caller', async () => {
  const reasons = ['invalid-request', 'unsupported-profile', 'settings-unavailable', 'settings-changed', 'hme-disabled',
    'catalog-unavailable', 'catalog-full', 'invalid-address', 'site-rules-unavailable'];
  for (const operation of Object.keys(READS))
    for (const reason of reasons) await rejectsWith(operation, request => failure(request, { reason }), reason);
});

test('a forged failure never passes its reason through', async () => {
  const forged = {
    'an unknown reason': request => failure(request, { reason: 'attacker-controlled' }),
    'an extra key': request => failure(request, { detail: alias }),
    'another requestId': request => failure(request, { requestId: crypto.randomUUID() }),
    'another protocol': request => failure(request, { protocol: 2 }),
    'a truthy ok': request => failure(request, { ok: 0 })
  };
  for (const [name, reply] of Object.entries(forged))
    await assert.rejects(clientFor(reply).client.readSelected(), { message: 'invalid-reply' }, name);
});

test('transport errors are reduced to native-unavailable', async () => {
  await rejectsWith('get-selected', () => { throw new Error(`transport leaked ${alias}`); }, 'native-unavailable');
  await rejectsWith('get-preferences', () => Promise.reject(undefined), 'native-unavailable');
  const missing = createHmeSelectedClient({ browserApi: { runtime: {} } });
  await assert.rejects(missing.readSelected(), { message: 'native-unavailable' });
});

test('a silent native host times out at 2000 ms and its late reply is ignored', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let answer, request;
  const { client } = clientFor(message => { request = message; return new Promise(resolve => { answer = resolve; }); });
  const outcomes = [];
  const reading = client.readSelected().then(() => outcomes.push('resolved'), error => outcomes.push(error.message));
  const settle = () => new Promise(resolve => setImmediate(resolve));
  await settle();
  context.mock.timers.tick(1999);
  await settle();
  assert.deepEqual(outcomes, []);
  context.mock.timers.tick(1);
  await reading;
  answer(success(request));
  await settle();
  assert.deepEqual(outcomes, ['native-timeout']);
});
