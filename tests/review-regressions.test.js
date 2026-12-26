import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { scanDocument, fillScanned } from '../extension/src/analyzer.ts';
import { createSiteAuthority } from '../extension/src/site-permissions.ts';

test('an incompatible password skips the complete pair without blocking safe name fields', (context) => {
  const page = new JSDOM('<form><input id="family" autocomplete="family-name"><input id="password" type="password" autocomplete="new-password"><input id="confirm" type="password" autocomplete="new-password" maxlength="8"></form>', { url: 'http://localhost:8769/signup' });
  context.after(() => page.window.close());
  const document = page.window.document;
  assert.equal(scanDocument(document).ok, true);
  const result = fillScanned(document, { family: '山田', password: 'Synthetic-Password-9!' }, { fillPassword: true });
  assert.equal(result.ok, true);
  assert.equal(document.getElementById('family').value, '山田');
  assert.equal(document.getElementById('password').value, '');
  assert.equal(document.getElementById('confirm').value, '');
  assert.equal(result.skipped.length, 2);
  assert.ok(result.skipped.every(entry => entry.reason === 'incompatible'));
});

test('legacy allowlist records and activation prerequisites never authorize through the real authority', async () => {
  const origin = 'http://localhost';
  const legacy = { version: 2, sites: [{ origin, enabled: true, trigger: 'load', mode: 'auto', autoApproved: true, fillPassword: true, fillTel: true, nameStyle: 'any' }] };
  const make = stored => {
    const written = [];
    const browserApi = { runtime: { id: 'unit', getURL: name => 'safari-web-extension://unit/' + name },
      storage: { local: { get: async () => structuredClone(stored), set: async value => { written.push(value); Object.assign(stored, structuredClone(value)); } } },
      permissions: { contains: async () => true }, tabs: { get: async id => ({ id, url: origin + '/signup', active: true }) },
      scripting: { getRegisteredContentScripts: async () => [], unregisterContentScripts: async () => {} } };
    const authority = createSiteAuthority({ browserApi, profile: { kind: 'debug-local' }, loadAddressCandidate: async () => ({}),
      crypto: { randomUUID: () => 'unit-epoch' } });
    const port = { name: 'ifakerx-page-v4', sender: { id: 'unit', frameId: 0, tab: { id: 1 }, url: origin + '/signup' }, postMessage() {}, disconnect() {} };
    return { authority, written, context: authority.bindDocument(port) };
  };
  for (const stored of [{ ifakerxSiteSettings: legacy }, { ifakerxSiteSettings: { version: 1, allowlistOnly: false, sites: legacy.sites } },
    { ifakerxSitePolicyV3: { version: 2, sites: legacy.sites } }]) {
    const legacyBefore = structuredClone(stored.ifakerxSiteSettings);
    const { authority, written, context } = make(stored);
    const result = await authority.authorize(context, 'scan');
    assert.equal(result.ok, !stored.ifakerxSitePolicyV3);
    if (result.ok) assert.deepEqual([result.policy.mode, result.policy.fillPassword, result.policy.fillTel], ['confirm', false, false]);
    assert.equal(written.length, 0);
    assert.deepEqual(stored.ifakerxSiteSettings, legacyBefore);
  }
  const confirmed = make({ ifakerxSiteSettings: legacy, ifakerxSitePolicyV3: { version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [] } });
  const approved = await confirmed.authority.authorize(confirmed.context, 'scan');
  assert.equal(approved.ok, true);
  assert.equal(approved.policy.mode, 'confirm');
  assert.equal(approved.policy.trigger, 'load');
  assert.equal(approved.policy.autoApproved, false);
  assert.equal(approved.policy.fillPassword, false);
  assert.equal(approved.policy.fillTel, false);
});
