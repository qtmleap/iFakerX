import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { validatePng } from '../scripts/release/preflight.mjs';
import { release, repository, config, hosts, privacy, png, write, fixture, projectTemplate } from './helpers/release-fixtures.js';

test('release config accepts explicit pending encryption and rejects unsafe identities versions and scopes', () => {
  assert.equal(typeof release.validateConfig, 'function');
  assert.deepEqual(release.validateConfig(config), config);
  for (const change of [{ appName: '../Overwrite' }, { displayName: 'quote"inject' }, { bundleId: 'invalid' },
    { displayName: 'iFakerX __VERSION__' }, { displayName: '$(PRODUCT_NAME)' }, { displayName: '${PRODUCT_NAME}' },
    { teamId: 'guess' }, { version: '1.0' }, { version: '1.0.0;upload' }, { build: '0' }, { minimumOS: '14.0' },
    { scope: 'all-sites' }, { scope: 'allowlisted-https' }, { usesNonExemptEncryption: undefined }, { usesNonExemptEncryption: 'false' }, { upload: true }]) {
    assert.throws(() => release.validateConfig({ ...config, ...change }), undefined, JSON.stringify(change));
  }
  for (const minimumOS of ['15.0', '15.4', '15.10', '16.0', '16.3']) assert.throws(() => release.validateConfig({ ...config, minimumOS }), /deployment/i);
  for (const minimumOS of ['16.4', '16.10', '17.0', '27.0']) assert.equal(release.validateConfig({ ...config, minimumOS }).minimumOS, minimumOS);
});

test('release manifest rejects changed bootstrap scope accessible data and capabilities', async () => {
  assert.equal(typeof release.validateManifest, 'function');
  const manifest = JSON.parse(await fs.readFile(path.join(repository, 'release/manifest.json')));
  assert.doesNotThrow(() => release.validateManifest(manifest));
  const changes = [
    (copy) => { copy.host_permissions = ['https://example.org/*']; },
    (copy) => { copy.content_scripts = [{ matches: ['https://*/*'], js: ['inline.js'] }]; },
    (copy) => { copy.web_accessible_resources = [{ resources: ['data/*'], matches: ['https://*/*'] }]; },
    (copy) => { copy.optional_host_permissions = ['http://*/*']; },
    (copy) => { copy.permissions.push('tabs'); },
    (copy) => { copy.permissions.unshift('activeTab'); },
    (copy) => { copy.content_scripts[0].all_frames = true; },
    (copy) => { copy.content_scripts[0].run_at = 'document_idle'; },
    (copy) => { copy.content_scripts[0].matches = ['http://*/*']; },
    (copy) => { copy.content_scripts[0].css = ['options.css']; },
    (copy) => { delete copy.content_scripts; },
    (copy) => { copy.optional_host_permissions = ['<all_urls>']; },
    (copy) => { copy.background = { service_worker: 'upload.js' }; },
    (copy) => { copy.content_security_policy.extension_pages = "script-src *"; },
  ];
  for (const change of changes) {
    const copy = structuredClone(manifest);
    change(copy);
    assert.throws(() => release.validateManifest(copy));
  }
});

test('stage contains only current product resources reviewed assets and all verified address shards', async (context) => {
  assert.equal(typeof release.stageRelease, 'function');
  const root = await fixture(context);
  const outputDir = path.join(root, 'staged');
  const report = await release.stageRelease({ repositoryRoot: root, outputDir });
  assert.equal(report.phase, 'staged');
  assert.equal(report.encryptionCompliance, 'publisher-decision-pending');
  const manifest = JSON.parse(await fs.readFile(path.join(outputDir, 'extension/manifest.json')));
  assert.equal(manifest.version, '0.1.0');
  assert.equal(manifest.name, config.displayName);
  assert.equal(manifest.optional_host_permissions, undefined);
  assert.deepEqual(manifest.host_permissions, hosts);
  assert.deepEqual(manifest.icons, { 48: 'icons/icon-48.png', 96: 'icons/icon-96.png', 128: 'icons/icon-128.png', 1024: 'icons/icon-1024.png' });
  for (const size of [48, 96, 128, 1024]) {
    const icon = await fs.readFile(path.join(outputDir, `extension/icons/icon-${size}.png`));
    assert.deepEqual(icon, await fs.readFile(path.join(root, `release/assets/extension-icon-${size}.png`)));
    assert.throws(() => validatePng(icon, size), /Transparent/);
  }
  assert.equal((await fs.readdir(path.join(outputDir, 'extension/data'))).length, 48);
  assert.equal(report.addressRows, 47);
  for (const extra of ['build.ts', 'bun-worker.ts', 'build.js', 'src', 'package.json']) await assert.rejects(fs.access(path.join(outputDir, 'extension', extra)));
  await release.validateExtension({ extensionDir: path.join(outputDir, 'extension'), sourceDir: path.join(root, 'extension'), config });
  await write(path.join(outputDir, 'extension/build.ts'), 'tooling');
  await assert.rejects(release.validateExtension({ extensionDir: path.join(outputDir, 'extension'), sourceDir: path.join(root, 'extension'), config }), /resource|whitelist|unexpected/i);
  await assert.rejects(release.stageRelease({ repositoryRoot: root, outputDir }), /exist/i);
});

test('preflight rejects stale generated code broadened analyzer tooling extras and damaged address data', async (context) => {
  assert.equal(typeof release.preflightRelease, 'function');
  for (const mutation of ['inline', 'content', 'analyzer', 'extra', 'data', 'index', 'symlink']) {
    const root = await fixture(context);
    if (mutation === 'inline' || mutation === 'content') await write(path.join(root, `extension/${mutation}.js`), 'stale');
    if (mutation === 'analyzer') {
      const filename = path.join(root, 'extension/src/analyzer.ts');
      const source = await fs.readFile(filename, 'utf8');
      assert.ok(source.includes('return isProfileLocation(loc);'));
      await write(filename, source.replace('return isProfileLocation(loc);', 'return true;'));
    }
    if (mutation === 'extra') await write(path.join(root, 'extension/debug.sh'), 'debug');
    if (mutation === 'data') await fs.appendFile(path.join(root, 'extension/data/addresses-01.json'), ' ');
    if (mutation === 'index') {
      const filename = path.join(root, 'extension/data/index.json');
      const index = JSON.parse(await fs.readFile(filename));
      index.files[0].path = '../outside.json';
      await write(filename, JSON.stringify(index));
    }
    if (mutation === 'symlink') {
      await fs.unlink(path.join(root, 'extension/popup.css'));
      await fs.symlink(path.join(repository, 'extension/popup.css'), path.join(root, 'extension/popup.css'));
    }
    await assert.rejects(release.preflightRelease({ repositoryRoot: root }), undefined, mutation);
  }
});

test('preflight rejects damaged name pools even when generated bundles match', async (context) => {
  for (const mutation of ['count', 'duplicate', 'kana', 'username', 'alignment']) {
    const root = await fixture(context);
    const filename = path.join(root, 'extension/name-data.js');
    const source = await fs.readFile(filename, 'utf8');
    const data = JSON.parse(source.slice('export const NAME_DATA = '.length, -2));
    if (mutation === 'count') data.male.pop();
    if (mutation === 'duplicate') data.male[1] = [...data.male[0]];
    if (mutation === 'kana') data.male[0][1] = '読み不明';
    if (mutation === 'username') data.male[0][2] = "bad'name";
    if (mutation === 'alignment') data.male[0][1] = 'スズキ';
    await write(filename, `export const NAME_DATA = ${JSON.stringify(data)};\n`);
    const builder = await import(pathToFileURL(path.join(root, 'extension/build.ts')).href);
    await write(path.join(root, 'extension/inline.js'), builder.buildInlineScript());
    await write(path.join(root, 'extension/background-entry.js'), builder.buildBackgroundScript());
    await assert.rejects(release.preflightRelease({ repositoryRoot: root }), /name/i, mutation);
  }
});

test('preflight rejects missing corrupt and expired phone data even with rebuilt bundles', async (context) => {
  for (const mutation of ['metadata', 'digest', 'expired', 'missing']) {
    const root = await fixture(context);
    const filename = path.join(root, 'extension/phone-data.js');
    if (mutation === 'missing') await fs.unlink(filename);
    else if (mutation === 'metadata') await write(path.join(root, 'data/phones/metadata.json'), '{}');
    else {
      const source = await fs.readFile(filename, 'utf8');
      const data = JSON.parse(source.slice('export const PHONE_DATA = '.length, -2));
      if (mutation === 'digest') data.sha256 = '0'.repeat(64);
      else {
        const payload = JSON.parse(data.payload);
        payload.asOf = '2020-01-01';
        payload.expiresAt = '2020-03-30T15:00:00.000Z';
        data.payload = JSON.stringify(payload);
        data.sha256 = crypto.createHash('sha256').update(data.payload).digest('hex');
      }
      await write(filename, `export const PHONE_DATA = ${JSON.stringify(data)};\n`);
    }
    if (mutation !== 'missing') {
      const builder = await import(pathToFileURL(path.join(root, 'extension/build.ts')).href);
      await write(path.join(root, 'extension/inline.js'), builder.buildInlineScript());
    }
    const expected = { missing: /resource|ENOENT/i, expired: /Phone data expired on 2020-03-30T15:00:00\.000Z \(asOf 2020-01-01\); run "bun run update:phones && bun run build"/ }[mutation] || /phone/i;
    await assert.rejects(release.preflightRelease({ repositoryRoot: root }), expected, mutation);
  }
});

test('preflight reports phone data freshness and flags the last fourteen days', async (context) => {
  const root = await fixture(context);
  const { asOf, expiresAt } = JSON.parse(await fs.readFile(path.join(root, 'data/phones/metadata.json')));
  const day = 86_400_000;
  const deadline = Date.parse(expiresAt);
  for (const [now, daysRemaining, expiringSoon] of [[deadline - 15 * day, 15, false], [deadline - 14 * day - 1, 15, false],
    [deadline - 14 * day, 14, true], [deadline - 1, 1, true]]) {
    const report = await release.preflightRelease({ repositoryRoot: root, now });
    assert.deepEqual(report.phoneData, { asOf, expiresAt, daysRemaining, expiringSoon });
  }
  await assert.rejects(release.preflightRelease({ repositoryRoot: root, now: deadline }),
    { message: `Phone data expired on ${expiresAt} (asOf ${asOf}); run "bun run update:phones && bun run build"` });
  await assert.rejects(release.preflightRelease({ repositoryRoot: root, now: Date.parse(`${asOf}T00:00:00+09:00`) - 1 }), /invalid or expired/);
  assert.equal((await release.preflightRelease({ repositoryRoot: root })).phoneData.expiringSoon, false);
});

test('preflight requires the privacy artifact and valid opaque correctly sized PNG assets', async (context) => {
  assert.equal(typeof release.preflightRelease, 'function');
  for (const mutation of ['transparent', 'size', 'corrupt', 'missing-privacy']) {
    const root = await fixture(context);
    if (mutation === 'transparent') await write(path.join(root, 'release/assets/icon-1024.png'), png(1024, 254));
    if (mutation === 'size') await write(path.join(root, 'release/assets/icon-1024.png'), png(128));
    if (mutation === 'corrupt') await write(path.join(root, 'release/assets/icon-48.png'), 'not png');
    if (mutation === 'missing-privacy') await fs.unlink(path.join(root, 'release/PrivacyInfo.xcprivacy'));
    await assert.rejects(release.preflightRelease({ repositoryRoot: root }), undefined, mutation);
  }
});

test('preflight refuses missing or malformed transparent extension artwork', async (context) => {
  for (const mutation of ['missing', 'size', 'corrupt']) {
    const root = await fixture(context);
    const filename = path.join(root, 'release/assets/extension-icon-48.png');
    if (mutation === 'missing') await fs.unlink(filename);
    if (mutation === 'size') await write(filename, png(96, 0));
    if (mutation === 'corrupt') await write(filename, 'not png');
    await assert.rejects(release.preflightRelease({ repositoryRoot: root }), undefined, mutation);
  }
});

test('preflight rejects privacy declarations outside the audited host-only preference reason', async (context) => {
  for (const changed of [privacy.replace('<false/>', '<true/>'),
    privacy.replace('NSPrivacyTracking</key>', 'NSPrivacyTrack ing</key>'),
    privacy.replace('<key>NSPrivacyTrackingDomains</key><array/>', '<key>NSPrivacyTrackingDomains</key><array><string>example.com</string></array>'),
    privacy.replace('<key>NSPrivacyCollectedDataTypes</key><array/>', '<key>NSPrivacyCollectedDataTypes</key><array><dict/></array>'),
    privacy.replace('CA92.1', '1C8F.1'),
    privacy.replace('<key>NSPrivacyAccessedAPITypeReasons</key><array><string>CA92.1</string></array>', '<key>NSPrivacyAccessedAPITypeReasons</key><array/>'),
    privacy.replace('</dict>', '<key>NSPrivacyTracking</key><false/></dict>'),
    privacy.replace('</dict>', '<key>UnknownDeclaration</key><array/></dict>')]) {
    const root = await fixture(context);
    await write(path.join(root, 'release/PrivacyInfo.xcprivacy'), changed);
    await assert.rejects(release.preflightRelease({ repositoryRoot: root }), /privacy/i);
  }
});

test('project patch corrects every identity version deployment target and explicitly includes privacy', () => {
  assert.equal(typeof release.patchProject, 'function');
  const patched = release.patchProject(projectTemplate(), config);
  assert.equal((patched.match(/IPHONEOS_DEPLOYMENT_TARGET = 16\.4;/g) || []).length, 6);
  assert.equal((patched.match(/MARKETING_VERSION = 0\.1\.0;/g) || []).length, 4);
  assert.equal((patched.match(/CURRENT_PROJECT_VERSION = 1;/g) || []).length, 4);
  assert.equal((patched.match(/PRODUCT_BUNDLE_IDENTIFIER = jp\.ifakerx\.probe;/g) || []).length, 2);
  assert.equal((patched.match(/PRODUCT_BUNDLE_IDENTIFIER = jp\.ifakerx\.probe\.Extension;/g) || []).length, 2);
  assert.equal((patched.match(/DEVELOPMENT_TEAM = 5Q94QJ7G98;/g) || []).length, 4);
  assert.equal((patched.match(/isa = PBXBuildFile;[^\n]*PrivacyInfo/g) || []).length, 2);
  assert.equal((patched.match(/PrivacyInfo\.xcprivacy in Resources \*\//g) || []).length, 4);
  assert.doesNotMatch(patched, /ITSAppUsesNonExemptEncryption|com\.example\.WRONG/);
  assert.equal((release.patchProject(projectTemplate(), { ...config, usesNonExemptEncryption: false }).match(/INFOPLIST_KEY_ITSAppUsesNonExemptEncryption = NO;/g) || []).length, 2);
  assert.throws(() => release.patchProject(projectTemplate().replace('IPHONEOS_DEPLOYMENT_TARGET = 27.0;', ''), config), /template|count|deployment/i);
  assert.throws(() => release.patchProject(projectTemplate().replace('/* End PBXBuildFile section */', ''), config), /template|section/i);
  const literalDisplayName = release.patchProject(projectTemplate(), { ...config, displayName: 'iFakerX $&' });
  assert.ok(literalDisplayName.includes('INFOPLIST_KEY_CFBundleDisplayName = "iFakerX $&";'));
});
