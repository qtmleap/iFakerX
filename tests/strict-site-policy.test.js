import test from 'node:test';
import assert from 'node:assert/strict';
import * as settings from '../extension/src/site-settings.ts';

const profiles = await import('../extension/src/location-profile.ts').catch(() => ({}));
const production = { kind: 'permission-scoped-https' };
const legacyKey = 'ifakerxSiteSettings';
const settingKey = 'ifakerxSitePolicyV3';
const legacyRecord = (origin = 'https://example.org') => ({ origin, enabled: true, trigger: 'focus', mode: 'auto',
  autoApproved: true, fillPassword: true, fillTel: true, nameStyle: 'female' });
const confirmed = (changes = {}) => ({ version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [], ...changes });
const inMemoryStorage = (initial) => {
  const data = { ...initial };
  return {
    data,
    get: async (keys) => Object.fromEntries([].concat(keys).filter((key) => key in data).map((key) => [key, data[key]])),
    set: async (values) => Object.assign(data, values),
  };
};

test('v3 defaults need no confirmation; absent, null and legacy shapes never authorize', () => {
  assert.deepEqual(settings.defaultSettings(), { version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [] });
  assert.equal(settings.resolvePolicy(settings.defaultSettings(), 'https://example.org').enabled, true);
  for (const input of [null, undefined, { version: 2, sites: [] },
    { version: 1, allowlistOnly: false, sites: [legacyRecord()] }]) {
    const policy = settings.resolvePolicy(input, 'https://example.org');
    assert.equal(policy.enabled, false);
    assert.equal(policy.excluded, false);
  }
  assert.throws(() => settings.validateSettings({ version: 2, sites: [] }));
  assert.throws(() => settings.validateSettings({ version: 1, allowlistOnly: false, sites: [legacyRecord()] }));
});

test('legacy v1 and v2 records are only reported as present and never become exclusions or overrides', async () => {
  for (const legacy of [{ version: 1, allowlistOnly: true, sites: [legacyRecord()] }, { version: 2, sites: [legacyRecord()] },
    { version: 9, sites: 'garbage' }, 'garbage', null]) {
    const storage = inMemoryStorage({ [legacyKey]: legacy });
    const result = await settings.readSettings(storage);
    assert.deepEqual(result, { state: 'absent', settings: settings.defaultSettings(), legacyPresent: true });
    assert.deepEqual(result.settings.excludedOrigins, []);
    assert.deepEqual(result.settings.siteOverrides, []);
    assert.equal(settings.resolvePolicy(result.settings, 'https://example.org').enabled, true);
  }
  assert.equal(settings.inspectLegacySettings, undefined);
});

test('legacy presence is reported beside a valid or corrupt v3 record without changing its meaning', async () => {
  const legacy = { version: 2, sites: [legacyRecord()] };
  const valid = await settings.readSettings(inMemoryStorage({ [legacyKey]: legacy, [settingKey]: confirmed() }));
  assert.deepEqual(valid, { state: 'ok', settings: confirmed(), legacyPresent: true });
  const corrupt = await settings.readSettings(inMemoryStorage({ [legacyKey]: legacy, [settingKey]: { version: 3 } }));
  assert.deepEqual(corrupt, { state: 'invalid', settings: null, legacyPresent: true });
  assert.equal(settings.resolvePolicy(corrupt.settings, 'https://example.org').enabled, false);
});

test('saving v3 leaves the legacy key byte-for-byte untouched and never copies legacy choices', async () => {
  const legacy = { version: 1, allowlistOnly: true, sites: [legacyRecord()] };
  const before = JSON.stringify(legacy);
  const storage = inMemoryStorage({ [legacyKey]: legacy });
  const read = await settings.readSettings(storage);
  await settings.saveSettings({ ...read.settings, scopeConfirmed: true }, storage);
  assert.equal(JSON.stringify(storage.data[legacyKey]), before);
  assert.deepEqual(storage.data[settingKey], confirmed());
  assert.deepEqual(Object.keys(storage.data).sort(), [legacyKey, settingKey].sort());
  const after = await settings.readSettings(storage);
  assert.deepEqual(after, { state: 'ok', settings: confirmed(), legacyPresent: true });
  const policy = settings.resolvePolicy(after.settings, 'https://example.org');
  assert.equal(policy.enabled, true);
  assert.equal(policy.mode, 'confirm');
  assert.equal(policy.fillPassword, false);
  assert.equal(policy.fillTel, false);
  assert.equal(policy.nameStyle, 'any');
});

test('a rejected legacy read is unreadable rather than an empty exclusion list', async () => {
  const result = await settings.readSettings({ get: async () => { throw new Error('denied'); } });
  assert.deepEqual(result, { state: 'unreadable', settings: null, legacyPresent: false });
  assert.equal(settings.resolvePolicy(result.settings, 'https://example.org').enabled, false);
});

test('production eligibility rejects local targets and preserves exact origins', () => {
  assert.equal(typeof profiles.normalizeSiteOrigin, 'function');
  assert.equal(profiles.normalizeSiteOrigin('https://EXAMPLE.org:443/path', production), 'https://example.org');
  assert.equal(profiles.normalizeSiteOrigin('https://example.org:8443/path', production), 'https://example.org:8443');
  assert.equal(profiles.normalizeSiteOrigin('https://日本語.jp', production), new URL('https://日本語.jp').origin);
  for (const url of ['http://example.org', 'https://localhost', 'https://printer.local', 'https://127.0.0.1',
    'https://192.168.1.1', 'https://[::1]', 'https://2130706433', 'https://example.org.', 'https://u@example.org']) {
    assert.throws(() => profiles.normalizeSiteOrigin(url, production), undefined, url);
  }
});

test('production policy enables unlisted origins and excludes exact origins only', () => {
  const current = confirmed({ excludedOrigins: ['https://example.org'] });
  assert.equal(settings.resolvePolicy(current, 'https://example.org:443/signup', production).excluded, true);
  assert.equal(settings.resolvePolicy(current, 'https://example.org:443/signup', production).enabled, false);
  assert.equal(settings.resolvePolicy(current, 'https://example.org:8443', production).enabled, true);
  assert.equal(settings.resolvePolicy(current, 'https://sub.example.org', production).enabled, true);
  assert.equal(settings.resolvePolicy(confirmed(), 'https://example.org', production).enabled, true);
  for (const url of ['http://example.org', 'https://localhost', 'https://192.168.1.1', 'https://printer.local']) {
    assert.equal(settings.resolvePolicy(confirmed(), url, production).enabled, false, url);
  }
  assert.equal(settings.resolvePolicy(confirmed(), 'https://example.org').origin, 'https://example.org');
});

test('production profile rejects local origins in stored exclusions and overrides', async () => {
  for (const origin of ['http://localhost:8787', 'https://localhost', 'https://192.168.1.1', 'https://*.example.org']) {
    assert.throws(() => settings.validateSettings(confirmed({ excludedOrigins: [origin] }), production), undefined, origin);
    const result = await settings.readSettings(inMemoryStorage({ [settingKey]: confirmed({ excludedOrigins: [origin] }) }), production);
    assert.deepEqual(result, { state: 'invalid', settings: null, legacyPresent: false }, origin);
  }
});

test('debug eligibility is separate from production policy and unknown profiles fail closed', () => {
  assert.equal(profiles.isProfileLocation(new URL('http://localhost:8769'), { kind: 'debug-local' }), true);
  assert.equal(profiles.isProfileLocation(new URL('https://example.org'), { kind: 'debug-local' }), false);
  assert.equal(profiles.isProfileLocation(new URL('http://192.168.1.115:8770'), { kind: 'debug-lan', origin: 'http://192.168.1.115:8770' }), true);
  assert.equal(profiles.isProfileLocation(new URL('http://192.168.1.115:8771'), { kind: 'debug-lan', origin: 'http://192.168.1.115:8770' }), false);
  assert.equal(profiles.isProfileLocation(new URL('https://example.org'), { kind: 'unknown' }), false);
  assert.equal(settings.resolvePolicy(confirmed(), 'https://example.org', { kind: 'unknown' }).enabled, false);
});
