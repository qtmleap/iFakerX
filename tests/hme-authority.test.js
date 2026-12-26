import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings } from '../extension/src/site-settings.ts';

const siteRules = { schemaVersion: 1, revision: crypto.randomUUID(), excludedOrigins: [] };

test('HME authority trusts current browser tabs, native context and fresh policy, not page claims', async () => {
  const { createHmeAuthority } = await import('../experimental/hme/authority.ts');
  const profile = { kind: 'permission-scoped-https' };
  const settings = defaultSettings(); settings.scopeConfirmed = true;
  const preferences = { schemaVersion: 1, revision: crypto.randomUUID(), enabled: true };
  const profileId = crypto.randomUUID();
  let tab = { id: 5, url: 'https://signup.example.org/register', incognito: false, active: true };
  let granted = true;
  const browserApi = { runtime: { id: 'ours' }, tabs: { get: async () => tab }, permissions: { contains: async () => granted } };
  const authority = createHmeAuthority({ browserApi, profile, readPreferences: async () => ({ preferences, siteRules, context: { profileId } }), readPolicy: async () => ({ state: 'ok', settings }) });
  const port = { name: 'ifakerx-hme-v1', sender: { id: 'ours', frameId: 0, url: tab.url, tab: { id: 5 } } };
  const context = authority.bindDocument(port);
  assert.equal((await authority.authorize(context)).ok, true);
  tab = { ...tab, incognito: true };
  assert.equal((await authority.authorize(context)).ok, false);
  tab = { ...tab, incognito: undefined };
  assert.equal((await authority.authorize(context)).ok, false);
  tab = { ...tab, incognito: false };
  granted = false;
  assert.equal((await authority.authorize(context)).ok, false);
  granted = true;
  preferences.enabled = false;
  assert.equal((await authority.authorize(context)).ok, false);
  preferences.enabled = true;
  authority.invalidateDocument(context);
  assert.equal((await authority.authorize(context)).ok, false);
  assert.equal(authority.bindDocument({ ...port, sender: { ...port.sender, id: 'foreign' } }), null);
  const current = authority.bindDocument({ ...port, sender: { ...port.sender, documentId: 'browser-document-1' } });
  assert.equal((await authority.authorize(current)).ok, true);
  current.port.sender.documentId = 'browser-document-2';
  assert.equal((await authority.authorize(current)).ok, false);
});

test('HME authority pins an expected native profile independent of the stored context', async () => {
  const { createHmeAuthority } = await import('../experimental/hme/authority.ts');
  const settings = defaultSettings();
  const profileId = crypto.randomUUID();
  const url = 'https://signup.example.org/register';
  const browserApi = { runtime: { id: 'ours' }, tabs: { get: async () => ({ id: 5, url, incognito: false, active: true }) }, permissions: { contains: async () => true } };
  const authority = createHmeAuthority({ browserApi, profile: { kind: 'permission-scoped-https' }, readPreferences: async () => ({ preferences: { schemaVersion: 1, revision: crypto.randomUUID(), enabled: true }, siteRules, context: { profileId } }), readPolicy: async () => ({ state: 'ok', settings }) });
  const context = authority.bindDocument({ name: 'ifakerx-hme-v1', sender: { id: 'ours', frameId: 0, url, tab: { id: 5 } } });
  assert.equal((await authority.authorize(context, { profileId })).ok, true);
  assert.equal((await authority.authorize(context, { profileId: crypto.randomUUID() })).reason, 'profile-mismatch');
});

test('default profile remains pinned and private or unknown browsing is denied', async () => {
  const { createHmeAuthority } = await import('../experimental/hme/authority.ts');
  const settings = defaultSettings();
  const url = 'https://signup.example.org/register';
  let incognito = false;
  let profileId = 'default';
  const browserApi = { runtime: { id: 'ours' }, tabs: { get: async () => ({ id: 5, url, incognito, active: true }) }, permissions: { contains: async () => true } };
  const authority = createHmeAuthority({ browserApi, profile: { kind: 'permission-scoped-https' }, readPreferences: async () => ({ preferences: { schemaVersion: 1, revision: crypto.randomUUID(), enabled: true }, siteRules, context: { profileId } }), readPolicy: async () => ({ state: 'ok', settings }) });
  const context = authority.bindDocument({ name: 'ifakerx-hme-v1', sender: { id: 'ours', frameId: 0, url, tab: { id: 5 } } });
  assert.equal((await authority.authorize(context, { profileId: 'default' })).ok, true);
  for (const privateState of [true, undefined]) {
    incognito = privateState;
    assert.equal((await authority.authorize(context)).ok, false);
  }
  incognito = false;
  profileId = crypto.randomUUID();
  assert.equal((await authority.authorize(context)).reason, 'profile-mismatch');
});

test('site exclusions deny only their own origin and unreadable rules deny every site', async () => {
  const { createHmeAuthority } = await import('../experimental/hme/authority.ts');
  const settings = defaultSettings();
  const url = 'https://signup.example.org/register', origin = 'https://signup.example.org';
  let rules = siteRules, policyReads = 0;
  const browserApi = { runtime: { id: 'ours' }, tabs: { get: async () => ({ id: 5, url, incognito: false, active: true }) }, permissions: { contains: async () => true } };
  const authority = createHmeAuthority({ browserApi, profile: { kind: 'permission-scoped-https' }, readPolicy: async () => { policyReads++; return { state: 'ok', settings }; },
    readPreferences: async () => ({ preferences: { schemaVersion: 1, revision: crypto.randomUUID(), enabled: true }, siteRules: rules, context: { profileId: 'default' } }) });
  const context = authority.bindDocument({ name: 'ifakerx-hme-v1', sender: { id: 'ours', frameId: 0, url, tab: { id: 5 } } });
  assert.deepEqual((await authority.authorize(context)).siteRules, siteRules);
  rules = { ...siteRules, excludedOrigins: ['https://example.org', 'https://signup.example.org:8443', 'https://other.example.org'] };
  assert.equal((await authority.authorize(context)).ok, true, 'Other hosts and ports stay unaffected');
  policyReads = 0;
  rules = { ...siteRules, excludedOrigins: ['https://other.example.org', origin] };
  assert.deepEqual(await authority.authorize(context), { ok: false, reason: 'hme-site-excluded' });
  for (const invalid of [undefined, null, {}, { revision: 'x' }, { excludedOrigins: [] }, { revision: 'x', excludedOrigins: origin }]) {
    rules = invalid;
    assert.deepEqual(await authority.authorize(context), { ok: false, reason: 'site-rules-unavailable' }, JSON.stringify(invalid));
  }
  assert.equal(policyReads, 0, 'A refused site never reads the policy');
});
