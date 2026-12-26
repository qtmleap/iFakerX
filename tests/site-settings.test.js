import test from 'node:test';
import assert from 'node:assert/strict';

const settingsModule = await import('../extension/src/site-settings.ts').catch(() => ({}));
const settingKey = 'ifakerxSitePolicyV3';
const legacyKey = 'ifakerxSiteSettings';
const lanProfile = { kind: 'debug-lan', origin: 'http://192.168.1.115:8770' };
const override = (changes = {}) => ({
  origin: 'http://localhost:8787', trigger: 'focus', mode: 'confirm',
  autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any', ...changes,
});
const settings = (changes = {}) => ({
  version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [], ...changes,
});
const DEFAULT_POLICY = { length: 32, digits: true, lowercase: true, uppercase: true, symbols: true };
const storageWith = (stored) => ({ get: async () => stored });

test('settings module exposes the integration API', () => {
  for (const name of ['normalizeOrigin', 'defaultSettings', 'validateSettings', 'resolvePolicy', 'readSettings', 'saveSettings']) {
    assert.equal(typeof settingsModule[name], 'function', `${name} must be available`);
  }
  assert.equal(settingsModule.inspectLegacySettings, undefined);
});

test('origin normalization removes paths and canonicalizes default ports', () => {
  assert.equal(settingsModule.normalizeOrigin(' HTTPS://EXAMPLE.com:443/signup?private=yes#candidate '), 'https://example.com');
  assert.equal(settingsModule.normalizeOrigin('http://localhost:8787/path'), 'http://localhost:8787');
  assert.equal(settingsModule.normalizeOrigin('http://[::1]:8787/path'), 'http://[::1]:8787');
});

test('origin normalization rejects userinfo, wildcards, trailing dots and non-http URLs', () => {
  for (const input of [null, '', 'example.com', 'https://user@example.com', 'https://:pass@example.com',
    'https://@example.com', 'https://example.com.', 'https://example.com./path', 'https://*.example.com',
    'https://example.com/path*', 'file:///tmp/test', 'data:text/html,test', 'https:\\example.com',
    'https://example.com\n.evil.test']) {
    assert.throws(() => settingsModule.normalizeOrigin(input), undefined, String(input));
  }
});

test('missing settings use independent defaults', () => {
  const first = settingsModule.defaultSettings();
  assert.deepEqual(first, { version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [] });
  first.excludedOrigins.push('https://example.com');
  first.siteOverrides.push(override());
  assert.deepEqual(settingsModule.defaultSettings(), { version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [] });
});

test('validation canonicalizes origins and returns only the exact schema', () => {
  const result = settingsModule.validateSettings(settings({
    excludedOrigins: [' HTTPS://Blocked.EXAMPLE:443/path?token=private#frag ', 'https://日本語.jp/signup'],
    siteOverrides: [override({ origin: 'HTTP://LOCALHOST:8787/signup?token=private' })],
  }));
  assert.deepEqual(result, settings({
    excludedOrigins: ['https://blocked.example', new URL('https://日本語.jp').origin],
    siteOverrides: [override()],
  }));
});

test('validation rejects unknown, missing and mistyped fields instead of dropping them', () => {
  const invalidSettings = [null, undefined, [], {}, 'text', settings({ version: 2 }), settings({ version: 4 }),
    settings({ version: '3' }), settings({ scopeConfirmed: 'true' }), settings({ scopeConfirmed: 1 }),
    settings({ excludedOrigins: null }), settings({ siteOverrides: {} }), settings({ extra: 'private' }),
    settings({ candidate: { username: 'private' } }), { version: 3, scopeConfirmed: true, excludedOrigins: [] },
    { version: 3, excludedOrigins: [], siteOverrides: [] }, { version: 2, sites: [] },
    settings({ allowlistOnly: false }), settings({ excludedOrigins: [42] }), settings({ excludedOrigins: [null] }),
    settings({ siteOverrides: [null] }), settings({ siteOverrides: ['https://example.com'] })];
  for (const input of invalidSettings) assert.throws(() => settingsModule.validateSettings(input), undefined, JSON.stringify(input));
});

test('override records require the exact schema and reject the retired enabled flag', () => {
  const missing = override();
  const invalidRecords = [override({ enabled: true }), override({ password: 'secret' }), override({ trigger: 'hover' }),
    override({ mode: 'unsafe' }), override({ nameStyle: 'Male' }), override({ nameStyle: undefined })];
  for (const field of Object.keys(missing)) {
    const incomplete = override();
    delete incomplete[field];
    invalidRecords.push(incomplete);
  }
  for (const flag of ['autoApproved', 'fillPassword', 'fillTel']) invalidRecords.push(override({ [flag]: 'false' }), override({ [flag]: 0 }));
  for (const record of invalidRecords) {
    assert.throws(() => settingsModule.validateSettings(settings({ siteOverrides: [record] })), undefined, JSON.stringify(record));
  }
});

test('exclusions and overrides reject duplicates, unsafe origins and more than one hundred entries', () => {
  const unsafeOrigins = ['https://*.example.com', 'https://user@example.com', 'https://example.com.', 'ftp://example.com',
    'http://example.com', 'example.com', ''];
  for (const origin of unsafeOrigins) {
    assert.throws(() => settingsModule.validateSettings(settings({ excludedOrigins: [origin] })), undefined, origin);
    assert.throws(() => settingsModule.validateSettings(settings({ siteOverrides: [override({ origin })] })), undefined, origin);
  }
  assert.throws(() => settingsModule.validateSettings(settings({ excludedOrigins: ['https://example.com', 'HTTPS://example.com:443/path'] })));
  assert.throws(() => settingsModule.validateSettings(settings({
    siteOverrides: [override({ origin: 'https://example.com' }), override({ origin: 'https://example.com:443/other' })],
  })));
  const origins = (count) => Array.from({ length: count }, (_, index) => `https://site${index}.example`);
  const overrides = (count) => origins(count).map((origin) => override({ origin }));
  assert.equal(settingsModule.validateSettings(settings({ excludedOrigins: origins(100) })).excludedOrigins.length, 100);
  assert.equal(settingsModule.validateSettings(settings({ siteOverrides: overrides(100) })).siteOverrides.length, 100);
  assert.throws(() => settingsModule.validateSettings(settings({ excludedOrigins: origins(101) })));
  assert.throws(() => settingsModule.validateSettings(settings({ siteOverrides: overrides(101) })));
});

test('an override origin may also be excluded because the exclusion wins at resolution', () => {
  const both = settings({ excludedOrigins: ['https://example.com'], siteOverrides: [override({ origin: 'https://example.com' })] });
  assert.deepEqual(settingsModule.validateSettings(both), both);
});

test('automatic input requires explicit approval and manual mode normalizes to confirm', () => {
  const change = (changes) => settings({ siteOverrides: [override(changes)] });
  assert.throws(() => settingsModule.validateSettings(change({ mode: 'auto' })));
  assert.throws(() => settingsModule.validateSettings(change({ mode: 'auto', autoApproved: 'true' })));
  const auto = settingsModule.validateSettings(change({ mode: 'auto', autoApproved: true })).siteOverrides[0];
  assert.equal(auto.mode, 'auto');
  assert.equal(auto.autoApproved, true);
  const manual = settingsModule.validateSettings(change({ trigger: 'manual', mode: 'auto', autoApproved: true })).siteOverrides[0];
  assert.equal(manual.mode, 'confirm');
  assert.equal(manual.autoApproved, false);
  assert.equal(settingsModule.validateSettings(change({ autoApproved: true })).siteOverrides[0].autoApproved, false);
});

test('an unlisted origin is enabled by default with safe confirm defaults; an old false policy keeps exclusions but clears opt-ins', () => {
  assert.deepEqual(settingsModule.resolvePolicy(settingsModule.defaultSettings(), 'https://example.com/signup'), {
    origin: 'https://example.com', enabled: true, excluded: false, trigger: 'load', mode: 'confirm',
    autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any',
    passwordPolicy: DEFAULT_POLICY,
  });
  const old = settings({ scopeConfirmed: false, excludedOrigins: ['https://blocked.example'], siteOverrides: [
    override({ origin: 'https://example.com', trigger: 'load', mode: 'auto', autoApproved: true, fillPassword: true, fillTel: true, nameStyle: 'female' }),
    override({ origin: 'https://blocked.example', mode: 'auto', autoApproved: true })] });
  assert.deepEqual(settingsModule.resolvePolicy(old, 'https://example.com/signup'), {
    origin: 'https://example.com', enabled: true, excluded: false, trigger: 'load', mode: 'confirm',
    autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'female',
    passwordPolicy: DEFAULT_POLICY,
  });
  assert.equal(settingsModule.resolvePolicy(old, 'https://blocked.example/').excluded, true);
  assert.equal(settingsModule.resolvePolicy(old, 'https://blocked.example/').enabled, false);
  assert.deepEqual(settingsModule.resolvePolicy(settings(), 'https://example.com/signup'), {
    origin: 'https://example.com', enabled: true, excluded: false, trigger: 'load', mode: 'confirm',
    autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any',
    passwordPolicy: DEFAULT_POLICY,
  });
});

test('an exclusion disables the exact origin even with automatic, password and telephone overrides', () => {
  const input = settings({
    excludedOrigins: ['https://example.com'],
    siteOverrides: [override({ origin: 'https://example.com', mode: 'auto', autoApproved: true, fillPassword: true, fillTel: true, nameStyle: 'female' })],
  });
  assert.deepEqual(settingsModule.resolvePolicy(input, 'https://example.com:443/signup'), {
    origin: 'https://example.com', enabled: false, excluded: true, trigger: 'load', mode: 'confirm',
    autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any',
    passwordPolicy: DEFAULT_POLICY,
  });
});

test('exclusions do not spread to subdomains, other ports or other schemes', () => {
  const input = settings({ excludedOrigins: ['https://example.com'] });
  for (const url of ['https://sub.example.com', 'https://example.com:8443', 'https://example.org']) {
    const policy = settingsModule.resolvePolicy(input, url);
    assert.equal(policy.enabled, true, url);
    assert.equal(policy.excluded, false, url);
  }
  const scheme = settingsModule.resolvePolicy(input, 'http://example.com');
  assert.equal(scheme.enabled, false);
  assert.equal(scheme.excluded, false);
});

test('overrides apply only to their exact origin and unlisted origins keep the defaults', () => {
  const input = settings({ siteOverrides: [override({ origin: 'https://example.com', mode: 'auto', autoApproved: true, fillPassword: true, nameStyle: 'neutral' })] });
  assert.deepEqual(settingsModule.resolvePolicy(input, 'https://example.com/signup'), {
    origin: 'https://example.com', enabled: true, excluded: false, trigger: 'focus', mode: 'auto',
    autoApproved: true, fillPassword: true, fillTel: false, nameStyle: 'neutral',
    passwordPolicy: DEFAULT_POLICY,
  });
  for (const url of ['https://sub.example.com', 'https://example.com:8443']) {
    const policy = settingsModule.resolvePolicy(input, url);
    assert.equal(policy.enabled, true);
    assert.equal(policy.mode, 'confirm');
    assert.equal(policy.fillPassword, false);
    assert.equal(policy.nameStyle, 'any');
  }
});

test('invalid settings and unreadable URLs disable every policy without reporting an exclusion', () => {
  const invalidInputs = [null, undefined, { version: 2, sites: [] }, settings({ version: 4 }), settings({ extra: true }),
    settings({ excludedOrigins: ['https://example.com', 'https://example.com'] }),
    settings({ siteOverrides: [override({ mode: 'auto' })] })];
  for (const input of invalidInputs) {
    const policy = settingsModule.resolvePolicy(input, 'https://example.com');
    assert.equal(policy.enabled, false);
    assert.equal(policy.excluded, false);
    assert.equal(policy.mode, 'confirm');
    assert.equal(policy.fillPassword, false);
    assert.equal(policy.fillTel, false);
  }
  for (const url of ['about:blank', 'not a url', null, undefined, 'file:///tmp/test', 'https://user@example.com']) {
    const policy = settingsModule.resolvePolicy(settings(), url);
    assert.equal(policy.origin, null, String(url));
    assert.equal(policy.enabled, false, String(url));
  }
});

test('resolution uses the explicit profile for origin normalization', () => {
  const input = settings({ excludedOrigins: ['http://192.168.1.115:8770'] });
  const url = 'http://192.168.1.115:8770/signup';
  assert.equal(settingsModule.resolvePolicy(input, url).origin, null);
  assert.equal(settingsModule.resolvePolicy(settings(), url).enabled, false);
  assert.deepEqual([settingsModule.resolvePolicy(input, url, lanProfile).enabled, settingsModule.resolvePolicy(input, url, lanProfile).excluded], [false, true]);
  assert.equal(settingsModule.resolvePolicy(settings(), url, lanProfile).enabled, true);
  assert.equal(settingsModule.resolvePolicy(settings(), 'http://192.168.1.115:8771', lanProfile).enabled, false);
  assert.throws(() => settingsModule.validateSettings(input));
  assert.deepEqual(settingsModule.validateSettings(input, lanProfile), input);
});

test('storage reads distinguish absent, ok, invalid and unreadable states', async () => {
  const requested = [];
  assert.deepEqual(await settingsModule.readSettings({ get: async (keys) => { requested.push(keys); return {}; } }), {
    state: 'absent', settings: settingsModule.defaultSettings(), legacyPresent: false,
  });
  assert.deepEqual(requested.flat().sort(), [legacyKey, settingKey].sort());
  assert.deepEqual(await settingsModule.readSettings(storageWith({ [settingKey]: settings({ excludedOrigins: ['https://example.com'] }) })), {
    state: 'ok', settings: settings({ excludedOrigins: ['https://example.com'] }), legacyPresent: false,
  });
  for (const corrupt of [null, 'text', [], {}, settings({ version: 4 }), settings({ extra: 1 }), { version: 2, sites: [] },
    settings({ excludedOrigins: ['https://*.example.com'] })]) {
    assert.deepEqual(await settingsModule.readSettings(storageWith({ [settingKey]: corrupt })), {
      state: 'invalid', settings: null, legacyPresent: false,
    }, JSON.stringify(corrupt));
  }
  for (const storage of [undefined, null, {}, { get: async () => { throw new Error('denied'); } }, { get: () => { throw new Error('sync'); } },
    { get: async () => undefined }, { get: async () => null }, { get: async () => [] }, { get: async () => 'text' }]) {
    assert.deepEqual(await settingsModule.readSettings(storage), { state: 'unreadable', settings: null, legacyPresent: false });
  }
});

test('storage reads work when Safari 15 lacks Object.hasOwn', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(Object, 'hasOwn');
  try {
    Object.defineProperty(Object, 'hasOwn', { configurable: true, writable: true, value: undefined });
    assert.equal((await settingsModule.readSettings(storageWith({}))).state, 'absent');
    assert.equal((await settingsModule.readSettings(storageWith({ [settingKey]: settings() }))).state, 'ok');
    assert.equal(settingsModule.resolvePolicy(settings(), 'https://example.com').enabled, true);
  } finally {
    if (descriptor) Object.defineProperty(Object, 'hasOwn', descriptor);
    else delete Object.hasOwn;
  }
});

test('storage reads honor the explicit profile', async () => {
  const stored = storageWith({ [settingKey]: settings({ excludedOrigins: ['http://192.168.1.115:8770'] }) });
  assert.equal((await settingsModule.readSettings(stored)).state, 'invalid');
  const result = await settingsModule.readSettings(stored, lanProfile);
  assert.equal(result.state, 'ok');
  assert.deepEqual(result.settings.excludedOrigins, ['http://192.168.1.115:8770']);
});

test('saving writes only the validated v3 key and propagates storage failures', async () => {
  const writes = [];
  const saved = await settingsModule.saveSettings(settings({ excludedOrigins: ['HTTPS://Example.com:443/path'] }), {
    set: async (value) => writes.push(value),
  });
  assert.deepEqual(saved, settings({ excludedOrigins: ['https://example.com'] }));
  assert.deepEqual(writes, [{ [settingKey]: settings({ excludedOrigins: ['https://example.com'] }) }]);
  await assert.rejects(settingsModule.saveSettings(settings(), { set: async () => { throw new Error('disk unavailable'); } }), /disk unavailable/);
  await assert.rejects(settingsModule.saveSettings(settings({ extra: 'secret' }), { set: async () => writes.push('unsafe') }));
  await assert.rejects(settingsModule.saveSettings(settings({ siteOverrides: [override({ enabled: true })] }), { set: async () => writes.push('unsafe') }));
  assert.equal(writes.length, 1);
});

test('saving honors the explicit profile', async () => {
  const writes = [];
  const input = settings({ excludedOrigins: ['http://192.168.1.115:8770/path'] });
  await assert.rejects(settingsModule.saveSettings(input, { set: async (value) => writes.push(value) }));
  const saved = await settingsModule.saveSettings(input, { set: async (value) => writes.push(value) }, lanProfile);
  assert.deepEqual(saved.excludedOrigins, ['http://192.168.1.115:8770']);
  assert.equal(writes.length, 1);
});

test('explicit invalid stored styles invalidate the whole policy instead of silently using any', async () => {
  for (const nameStyle of ['', 'Male', 'unknown', null, undefined, false, 0, {}, []]) {
    const input = settings({ siteOverrides: [override(), override({ origin: 'https://other.example', nameStyle })] });
    assert.throws(() => settingsModule.validateSettings(input), undefined, String(nameStyle));
    assert.equal((await settingsModule.readSettings(storageWith({ [settingKey]: input }))).state, 'invalid');
    assert.equal(settingsModule.resolvePolicy(input, 'https://other.example').enabled, false);
    let wrote = false;
    await assert.rejects(settingsModule.saveSettings(input, { set: async () => { wrote = true; } }));
    assert.equal(wrote, false);
  }
});

test('all name styles persist only preferences and resolve per exact origin', async () => {
  for (const nameStyle of ['any', 'male', 'female', 'neutral']) {
    let stored;
    const result = await settingsModule.saveSettings(settings({ siteOverrides: [override({ origin: 'https://example.com', nameStyle })] }), {
      set: async (value) => { stored = value; },
    });
    assert.deepEqual(stored, { [settingKey]: result });
    assert.equal(settingsModule.resolvePolicy(result, 'https://example.com').nameStyle, nameStyle);
    assert.equal(settingsModule.resolvePolicy(result, 'https://example.org').nameStyle, 'any');
  }
});

const behavior = (changes = {}) => ({
  trigger: 'load', mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any', ...changes,
});
const builtIn = (changes = {}) => ({ trigger: 'load', mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any', ...changes });
const resolved = (origin, changes = {}) => ({ origin, enabled: true, excluded: false, ...builtIn(), passwordPolicy: DEFAULT_POLICY, ...changes });

test('defaultBehavior stays absent when absent and explicit built-in values stay present and canonical', () => {
  const absent = settingsModule.validateSettings(settings());
  assert.equal(Object.hasOwn(absent, 'defaultBehavior'), false);
  const explicit = settingsModule.validateSettings(settings({ defaultBehavior: behavior() }));
  assert.deepEqual(explicit, settings({ defaultBehavior: behavior() }));
  assert.notEqual(settingsModule.canonicalJson(explicit), settingsModule.canonicalJson(absent));
  assert.equal(settingsModule.canonicalJson(settingsModule.defaultSettings()), settingsModule.canonicalJson(absent));
  const full = settings({ defaultBehavior: behavior({ trigger: 'focus', mode: 'auto', autoApproved: true, fillPassword: true, fillTel: true, nameStyle: 'female' }) });
  assert.deepEqual(settingsModule.validateSettings(full), full);
  assert.deepEqual(settingsModule.validateSettings(settings({ defaultBehavior: behavior({ autoApproved: true }) })).defaultBehavior, behavior());
});

test('defaultBehavior fails closed on null, shape, type and value errors', () => {
  const { nameStyle, ...missingStyle } = behavior();
  const invalid = [null, undefined, [], 'load', 1, {}, missingStyle, { ...behavior(), extra: true },
    behavior({ trigger: 'manual' }), behavior({ trigger: 'click' }), behavior({ trigger: null }), behavior({ mode: 'ask' }),
    behavior({ mode: 'auto' }), behavior({ mode: 'auto', autoApproved: 'true' }), behavior({ autoApproved: 1 }),
    behavior({ fillPassword: 'false' }), behavior({ fillTel: null }), behavior({ nameStyle: 'robot' }), behavior({ nameStyle: 1 })];
  for (const value of invalid) {
    assert.throws(() => settingsModule.validateSettings(settings({ defaultBehavior: value })), undefined, JSON.stringify(value) ?? 'undefined');
  }
  assert.throws(() => settingsModule.validateSettings({ ...settings(), defaultBehavior: undefined }));
});

test('resolution applies exclusions, then full site overrides, then saved defaults, then built-in values', () => {
  const defaults = behavior({ trigger: 'focus', mode: 'auto', autoApproved: true, fillPassword: true, fillTel: true, nameStyle: 'neutral' });
  const input = settings({
    defaultBehavior: defaults,
    excludedOrigins: ['https://blocked.example'],
    siteOverrides: [override({ origin: 'https://site.example', trigger: 'load', nameStyle: 'female' }),
      override({ origin: 'https://blocked.example', mode: 'auto', autoApproved: true })],
  });
  assert.deepEqual(settingsModule.resolvePolicy(input, 'https://other.example/a'), resolved('https://other.example', defaults));
  assert.deepEqual(settingsModule.resolvePolicy(input, 'https://site.example/a'),
    resolved('https://site.example', { trigger: 'load', nameStyle: 'female' }));
  const blocked = settingsModule.resolvePolicy(input, 'https://blocked.example');
  assert.deepEqual([blocked.enabled, blocked.excluded, blocked.mode, blocked.fillPassword, blocked.fillTel], [false, true, 'confirm', false, false]);
  assert.deepEqual(settingsModule.resolvePolicy(settings({ defaultBehavior: behavior() }), 'https://other.example'), resolved('https://other.example'));
  assert.deepEqual(settingsModule.resolvePolicy(settings(), 'https://other.example'), resolved('https://other.example'));
  const manual = settings({ defaultBehavior: defaults, siteOverrides: [override({ origin: 'https://legacy.example', trigger: 'manual', mode: 'auto', autoApproved: true })] });
  assert.equal(settingsModule.validateSettings(manual).siteOverrides[0].trigger, 'manual');
  assert.deepEqual(settingsModule.resolvePolicy(manual, 'https://legacy.example'), resolved('https://legacy.example', { trigger: 'manual' }));
});

test('an unconfirmed scope sanitizes saved defaults but keeps timing, name style and presence', () => {
  const defaults = behavior({ trigger: 'focus', mode: 'auto', autoApproved: true, fillPassword: true, fillTel: true, nameStyle: 'female' });
  const input = settings({ scopeConfirmed: false, defaultBehavior: defaults, siteOverrides: [override({ origin: 'https://site.example', mode: 'auto', autoApproved: true, fillTel: true })] });
  assert.deepEqual(settingsModule.resolvePolicy(input, 'https://other.example'), resolved('https://other.example', { trigger: 'focus', nameStyle: 'female' }));
  assert.deepEqual(settingsModule.resolvePolicy(input, 'https://site.example'), resolved('https://site.example', { trigger: 'focus' }));
  assert.deepEqual(settingsModule.validateSettings(input).defaultBehavior, defaults);
  assert.deepEqual(settingsModule.resolvePolicy(settings({ scopeConfirmed: false }), 'https://other.example'), resolved('https://other.example'));
});

test('invalid saved defaults disable every origin instead of falling back to built-in values', () => {
  for (const value of [null, behavior({ trigger: 'manual' }), { ...behavior(), extra: 1 }]) {
    const policy = settingsModule.resolvePolicy(settings({ defaultBehavior: value }), 'https://other.example');
    assert.deepEqual([policy.enabled, policy.excluded, policy.mode], [false, false, 'confirm']);
  }
});

test('storage round trips keep optional defaults exactly as written', async () => {
  const stored = {};
  const storage = { get: async () => structuredClone(stored), set: async (value) => Object.assign(stored, structuredClone(value)) };
  await settingsModule.saveSettings(settings(), storage);
  assert.equal(Object.hasOwn(stored[settingKey], 'defaultBehavior'), false);
  await settingsModule.saveSettings(settings({ defaultBehavior: behavior() }), storage);
  assert.deepEqual((await settingsModule.readSettings(storage)).settings.defaultBehavior, behavior());
  stored[settingKey].defaultBehavior = null;
  assert.equal((await settingsModule.readSettings(storage)).state, 'invalid');
});
