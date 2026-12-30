import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { validatePng } from '../scripts/release/preflight.mjs';
import { release, repository, config, hosts, privacy, png, write, fixture } from './helpers/release-fixtures.js';
import { PROJECT_TEXT, edit, projectFixture } from './helpers/checked-in-project.js';
import { PACKAGE_RESOLVED, readProjectTargets, validateCheckedInProject } from '../scripts/release/checked-in-project.mjs';
import { parseProjectFile } from '../scripts/release/plist.mjs';

test('release config accepts explicit pending encryption and rejects unsafe identities versions and scopes', () => {
  assert.equal(typeof release.validateConfig, 'function');
  assert.deepEqual(release.validateConfig(config), config);
  for (const change of [{ appName: '../Overwrite' }, { displayName: 'quote"inject' }, { bundleId: 'invalid' },
    { displayName: 'iFakerX __VERSION__' }, { displayName: '$(PRODUCT_NAME)' }, { displayName: '${PRODUCT_NAME}' },
    { teamId: 'guess' }, { version: '1.0' }, { version: '1.0.0;upload' }, { build: '0' }, { minimumOS: '14.0' },
    { scope: 'all-sites' }, { scope: 'allowlisted-https' }, { usesNonExemptEncryption: undefined }, { usesNonExemptEncryption: 'false' }, { upload: true }]) {
    assert.throws(() => release.validateConfig({ ...config, ...change }), undefined, JSON.stringify(change));
  }
  for (const minimumOS of ['15.0', '15.4', '15.10', '16.0', '16.4', '16.10']) assert.throws(() => release.validateConfig({ ...config, minimumOS }), /deployment/i);
  for (const minimumOS of ['17.0', '17.10', '27.0']) assert.equal(release.validateConfig({ ...config, minimumOS }).minimumOS, minimumOS);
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
  assert.equal((await fs.readdir(path.join(outputDir, 'extension/data'))).length, 49);
  assert.equal(report.addressRows, 47);
  for (const extra of ['build.ts', 'bun-worker.ts', 'build.js', 'src', 'package.json']) await assert.rejects(fs.access(path.join(outputDir, 'extension', extra)));
  await release.validateExtension({ extensionDir: path.join(outputDir, 'extension'), sourceDir: path.join(root, 'extension'), config });
  // The shipped names are checked themselves, not only the source that they were copied from.
  const stagedNames = path.join(outputDir, 'extension/data/names.json');
  const names = await fs.readFile(stagedNames);
  await write(stagedNames, `${names} `);
  await assert.rejects(release.validateExtension({ extensionDir: path.join(outputDir, 'extension'), sourceDir: path.join(root, 'extension'), config }), /Name data hash/);
  await write(stagedNames, names);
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

test('preflight rejects damaged name pools', async (context) => {
  for (const mutation of ['count', 'duplicate', 'kana', 'username', 'alignment']) {
    const root = await fixture(context);
    const filename = path.join(root, 'extension/data/names.json');
    const data = JSON.parse(await fs.readFile(filename, 'utf8'));
    if (mutation === 'count') data.male.pop();
    if (mutation === 'duplicate') data.male[1] = [...data.male[0]];
    if (mutation === 'kana') data.male[0][1] = '読み不明';
    if (mutation === 'username') data.male[0][2] = "bad'name";
    if (mutation === 'alignment') data.male[0][1] = 'スズキ';
    await write(filename, `${JSON.stringify(data)}\n`);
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

test('the checked-in project carries the configured identity in every target and configuration', async () => {
  const shipped = JSON.parse(await fs.readFile(path.join(repository, 'release/config.json'), 'utf8'));
  await validateCheckedInProject({ repositoryRoot: repository, config: shipped });
  const targets = readProjectTargets(await fs.readFile(path.join(repository, PROJECT_TEXT), 'utf8'));
  assert.deepEqual(Object.keys(targets).sort(), ['iFakerX', 'iFakerX Extension', 'iFakerXUITests']);
  for (const [name, { configurations }] of Object.entries(targets)) for (const settings of Object.values(configurations)) {
    assert.deepEqual([settings.MARKETING_VERSION, settings.CURRENT_PROJECT_VERSION, settings.IPHONEOS_DEPLOYMENT_TARGET], [shipped.version, shipped.build, shipped.minimumOS], name);
    if (name !== 'iFakerXUITests') assert.equal(settings.INFOPLIST_KEY_CFBundleDisplayName, name === 'iFakerX' ? shipped.displayName : `${shipped.displayName} Extension`);
  }
  for (const changes of [{ version: '9.9.9' }, { build: '999' }, { minimumOS: '18.0' }, { bundleId: 'jp.other.publisher' }, { teamId: 'ABCDE12345' }, { appName: 'Other' }, { usesNonExemptEncryption: true }]) {
    await assert.rejects(validateCheckedInProject({ repositoryRoot: repository, config: { ...shipped, ...changes } }), /VERSION|setting|targets|Info\.plist/, JSON.stringify(changes));
  }
});

test('project validation rejects every changed identity, signing, flavor or package setting', async (context) => {
  for (const [filename, pattern, replacement, expected] of [
    ['VERSION', '0.1.0', '0.1.1', /VERSION differs/],
    [PROJECT_TEXT, 'MARKETING_VERSION = 0.1.0;', 'MARKETING_VERSION = 0.1.1;', /MARKETING_VERSION/],
    [PROJECT_TEXT, 'CURRENT_PROJECT_VERSION = 1;', 'CURRENT_PROJECT_VERSION = 2;', /CURRENT_PROJECT_VERSION/],
    [PROJECT_TEXT, /\t+IPHONEOS_DEPLOYMENT_TARGET = [^;]+;\n/, '', /IPHONEOS_DEPLOYMENT_TARGET/],
    [PROJECT_TEXT, 'PRODUCT_BUNDLE_IDENTIFIER = jp.ifakerx.probe;', 'PRODUCT_BUNDLE_IDENTIFIER = com.example.WRONG;', /PRODUCT_BUNDLE_IDENTIFIER/],
    [PROJECT_TEXT, 'IFAKERX_DEVELOPMENT_TEAM = 5Q94QJ7G98;', 'IFAKERX_DEVELOPMENT_TEAM = ABCDE12345;', /DEVELOPMENT_TEAM/],
    [PROJECT_TEXT, 'DEVELOPMENT_TEAM = "$(IFAKERX_DEVELOPMENT_TEAM)";', 'DEVELOPMENT_TEAM = 5Q94QJ7G98;', /DEVELOPMENT_TEAM .*must be \$\(IFAKERX_DEVELOPMENT_TEAM\)/],
    [PROJECT_TEXT, 'IFAKERX_CODE_SIGN_IDENTITY = "Apple Development";', 'IFAKERX_CODE_SIGN_IDENTITY = "-";', /CODE_SIGN_IDENTITY/],
    [PROJECT_TEXT, 'CODE_SIGN_IDENTITY = "$(IFAKERX_CODE_SIGN_IDENTITY)";', 'CODE_SIGN_IDENTITY = "Apple Development";', /CODE_SIGN_IDENTITY .*must be \$\(IFAKERX_CODE_SIGN_IDENTITY\)/],
    [PROJECT_TEXT, 'release/host/App.entitlements', 'release/host/Extension.entitlements', /CODE_SIGN_ENTITLEMENTS/],
    [PROJECT_TEXT, 'INFOPLIST_FILE = iFakerX/App/Info.plist;', 'INFOPLIST_FILE = Other.plist;', /INFOPLIST_FILE/],
    [PROJECT_TEXT, 'CODE_SIGN_STYLE = "$(IFAKERX_CODE_SIGN_STYLE)";', 'CODE_SIGN_STYLE = Automatic;', /CODE_SIGN_STYLE .*must be \$\(IFAKERX_CODE_SIGN_STYLE\)/],
    [PROJECT_TEXT, 'IFAKERX_CODE_SIGN_STYLE = Automatic;', 'IFAKERX_CODE_SIGN_STYLE = Manual;', /CODE_SIGN_STYLE/],
    [PROJECT_TEXT, '"$(IFAKERX_APP_PROFILE_SPECIFIER)"', '"$(IFAKERX_EXTENSION_PROFILE_SPECIFIER)"', /PROVISIONING_PROFILE_SPECIFIER/],
    [PROJECT_TEXT, 'IFAKERX_ARTIFACT_FLAVOR = "public-hme";', 'IFAKERX_ARTIFACT_FLAVOR = other;', /IFAKERX_ARTIFACT_FLAVOR/],
    [PROJECT_TEXT, 'IFAKERX_ARTIFACT_FLAVOR = "public-hme";', 'IFAKERX_ARTIFACT_FLAVOR = standard;', /IFAKERX_FLAVOR_CONDITIONS/],
    [PROJECT_TEXT, 'IFAKERX_FLAVOR_CONDITIONS = IFAKERX_HME_PUBLIC;', 'IFAKERX_FLAVOR_CONDITIONS = "DEBUG IFAKERX_HME_EXPERIMENT";', /IFAKERX_FLAVOR_CONDITIONS/],
    [PROJECT_TEXT, 'SWIFT_ACTIVE_COMPILATION_CONDITIONS = "$(inherited) $(IFAKERX_FLAVOR_CONDITIONS)";', 'SWIFT_ACTIVE_COMPILATION_CONDITIONS = IFAKERX_HME_PUBLIC;', /compilation conditions/],
    [PROJECT_TEXT, 'com.apple.product-type.app-extension', 'com.apple.product-type.application', /target type/],
    [PACKAGE_RESOLVED, '"version" : "1.6.0"', '"version" : "1.6.1"', /must pin QuantumLeap 1\.6\.0/],
    [PACKAGE_RESOLVED, 'qtmleap/QuantumLeap.git', 'qtmleap/Other.git', /must pin QuantumLeap/],
    [PACKAGE_RESOLVED, /("identity" : "quantumleap"[\s\S]*?"revision" : ")[0-9a-f]{40}/, '$1main', /must pin QuantumLeap/],
  ]) {
    const root = await projectFixture(context);
    await validateCheckedInProject({ repositoryRoot: root, config });
    await edit(root, filename, pattern, pattern instanceof RegExp ? replacement : () => replacement);
    await assert.rejects(validateCheckedInProject({ repositoryRoot: root, config }), expected, String(pattern));
  }
  const root = await fixture(context);
  await edit(root, PROJECT_TEXT, 'CURRENT_PROJECT_VERSION = 1;', 'CURRENT_PROJECT_VERSION = 2;');
  await assert.rejects(release.preflightRelease({ repositoryRoot: root }), /CURRENT_PROJECT_VERSION/, 'preflight runs the project validation');
});

test('preflight rejects hardcoded flags, lookalike packages and Info.plist values that differ from the release', async (context) => {
  const root = await fixture(context);
  await release.preflightRelease({ repositoryRoot: root });
  const app = 'iFakerX/App/Info.plist';
  const conditions = 'SWIFT_ACTIVE_COMPILATION_CONDITIONS = "$(inherited) $(IFAKERX_FLAVOR_CONDITIONS)";';
  const projectLevel = 'IFAKERX_FLAVOR_CONDITIONS = IFAKERX_HME_PUBLIC;';
  const phone = /(<key>UISupportedInterfaceOrientations<\/key>\s*<array>)/;
  for (const [filename, pattern, replacement, expected] of [
    [PROJECT_TEXT, conditions, 'SWIFT_ACTIVE_COMPILATION_CONDITIONS = "$(inherited) $(IFAKERX_FLAVOR_CONDITIONS) IFAKERX_HME_EXPERIMENT";', /compilation conditions/],
    [PROJECT_TEXT, projectLevel, `${projectLevel} SWIFT_ACTIVE_COMPILATION_CONDITIONS = IFAKERX_HME_EXPERIMENT;`, /hardcode an HME flag/],
    [PROJECT_TEXT, projectLevel, `${projectLevel} OTHER_SWIFT_FLAGS = "-D IFAKERX_HME_EXPERIMENT";`, /hardcode an HME flag/],
    [PACKAGE_RESOLVED, 'github.com/qtmleap/QuantumLeap.git', 'github.com/attacker/QuantumLeap.git', /must pin QuantumLeap/],
    [PACKAGE_RESOLVED, '31cbbee72d831b3356a9ae6ab0493ee7a71ae9b3', '0'.repeat(40), /must pin QuantumLeap/],
    [PROJECT_TEXT, 'github.com/qtmleap/QuantumLeap.git', 'github.com/attacker/QuantumLeap.git', /must reference only/],
    [PROJECT_TEXT, 'kind = exactVersion;', 'kind = upToNextMajorVersion;', /must reference only/],
    [app, phone, '$1<string>UIInterfaceOrientationLandscapeLeft</string>', /UISupportedInterfaceOrientations$/],
    [app, /\s*<string>UIInterfaceOrientationPortraitUpsideDown<\/string>/, '', /UISupportedInterfaceOrientations~ipad/],
    [PROJECT_TEXT, 'INFOPLIST_KEY_CFBundleDisplayName = "iFakerX Beta";', 'INFOPLIST_KEY_CFBundleDisplayName = Other;', /INFOPLIST_KEY_CFBundleDisplayName of iFakerXBeta \(/],
    [PROJECT_TEXT, 'INFOPLIST_KEY_CFBundleDisplayName = "iFakerX Beta Extension";', 'INFOPLIST_KEY_CFBundleDisplayName = Other;', /INFOPLIST_KEY_CFBundleDisplayName of iFakerXBeta Extension/],
    [app, '$(INFOPLIST_KEY_CFBundleDisplayName)', 'Other', /app Info\.plist value: CFBundleDisplayName/],
    ['iFakerX/Extension/Info.plist', '$(INFOPLIST_KEY_CFBundleDisplayName)', 'Other', /extension Info\.plist value: CFBundleDisplayName/],
    [app, '<string>Default Configuration</string>', '<string>Other Configuration</string>', /scene configuration must be named/],
  ]) {
    const original = await fs.readFile(path.join(root, filename), 'utf8');
    await edit(root, filename, pattern, replacement);
    await assert.rejects(release.preflightRelease({ repositoryRoot: root }), expected, `${filename} ${pattern}`);
    await write(path.join(root, filename), original);
  }
});

test('both flavor build phases stop when the flavor and the compilation conditions disagree', async () => {
  const { objects } = parseProjectFile(await fs.readFile(path.join(repository, PROJECT_TEXT), 'utf8'));
  const scripts = Object.values(objects).filter((object) => object.isa === 'PBXShellScriptBuildPhase');
  assert.deepEqual(scripts.map((phase) => phase.name).sort(), ['Copy Flavor Localizations', 'Stage & Copy Extension Resources']);
  const run = (script, flavor, conditions) => spawnSync('/bin/bash', ['-c', script], { encoding: 'utf8',
    env: { PATH: process.env.PATH, IFAKERX_ARTIFACT_FLAVOR: flavor, IFAKERX_FLAVOR_CONDITIONS: conditions } });
  for (const { name, shellScript } of scripts) {
    // The check alone, so that an accepted pair does not go on to stage or copy anything.
    const check = shellScript.slice(0, shellScript.indexOf('\nfi\n') + 4);
    assert.match(check, /does not match IFAKERX_FLAVOR_CONDITIONS/, name);
    for (const [flavor, conditions] of [['standard', ''], ['standard', 'DEBUG'], ['public-hme', 'IFAKERX_HME_PUBLIC'],
      ['public-hme', 'DEBUG IFAKERX_HME_PUBLIC'], ['debug-hme', 'DEBUG IFAKERX_HME_EXPERIMENT']]) {
      assert.equal(run(check, flavor, conditions).status, 0, `${name}: ${flavor} ${conditions}`);
    }
    for (const [flavor, conditions] of [['standard', 'DEBUG IFAKERX_HME_PUBLIC'], ['standard', 'IFAKERX_HME_EXPERIMENT'], ['standard', 'IFAKERX_HME_OTHER'],
      ['public-hme', ''], ['public-hme', 'IFAKERX_HME_PUBLIC IFAKERX_HME_EXPERIMENT'], ['debug-hme', 'IFAKERX_HME_EXPERIMENT'], ['debug-hme', 'DEBUG'],
      ['debug-hme', 'DEBUG IFAKERX_HME_EXPERIMENT IFAKERX_HME_PUBLIC'], ['other', '']]) {
      const result = run(shellScript, flavor, conditions);
      assert.equal(result.status, 1, `${name}: ${flavor} ${conditions}`);
      assert.match(result.stderr, /does not match IFAKERX_FLAVOR_CONDITIONS/, `${name}: ${flavor} ${conditions}`);
    }
  }
});
