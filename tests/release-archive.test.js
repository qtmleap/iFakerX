import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { release, config, write, fixture, nativeRunner, prepare, preparedFixture, archive, archivedFixture } from './helpers/release-fixtures.js';
import { edit, settingOf } from './helpers/checked-in-project.js';
import { PACKAGE_RESOLVED, projectFingerprint, validateRewrittenPackageResolved } from '../scripts/release/checked-in-project.mjs';
import { execute, failureDetails } from '../scripts/release/release-io.mjs';

test('archive and export use Release physical-device local destinations and preserve pending declarations', async (context) => {
  assert.equal(typeof release.archiveRelease, 'function');
  assert.equal(typeof release.exportRelease, 'function');
  const root = await fixture(context);
  const calls = [];
  const run = nativeRunner(root, calls);
  await prepare(root);
  assert.deepEqual(calls, [], 'preparing builds nothing');
  const archived = await archive(root, run);
  assert.equal(archived.phase, 'archived');
  assert.equal(archived.archiveValidated, true);
  assert.equal((await fs.readdir(path.join(root, 'archived'))).some((filename) => filename.startsWith('group-check-')), false);
  const command = calls.find((entry) => entry.command === 'xcodebuild' && entry.args.includes('archive'));
  assert.equal(command.args[command.args.indexOf('-configuration') + 1], 'Release');
  assert.equal(command.args[command.args.indexOf('-destination') + 1], 'generic/platform=iOS');
  assert.equal(command.args.includes('-allowProvisioningUpdates'), false);
  assert.equal(command.args[command.args.indexOf('-project') + 1], path.join(root, 'iFakerX.xcodeproj'));
  assert.equal(command.options.cwd, root);
  assert.equal(command.args[command.args.indexOf('-scheme') + 1], config.appName);
  assert.equal(command.args[command.args.indexOf('-scmProvider') + 1], 'system');
  assert.equal(settingOf(command.args, 'IFAKERX_EXTENSION_RESOURCES_DIR'), path.join(root, 'prepared/extension'), 'the validated extension is the one that ships');
  // The project defaults to public-hme, so leaving either setting out would ship HME code.
  assert.equal(settingOf(command.args, 'IFAKERX_ARTIFACT_FLAVOR'), 'standard');
  assert.equal(settingOf(command.args, 'IFAKERX_FLAVOR_CONDITIONS'), '');
  assert.equal(command.args.some((argument) => /IFAKERX_HME|^SWIFT_ACTIVE|CODE_SIGN|PROFILE_SPECIFIER|^DEVELOPMENT_TEAM/.test(argument)), false);
  assert.equal(settingOf(command.args, 'IFAKERX_DEVELOPMENT_TEAM'), config.teamId);
  const exported = await release.exportRelease({ archiveDir: path.join(root, 'archived'), outputDir: path.join(root, 'exported'), run });
  assert.equal(exported.phase, 'exported');
  assert.equal(exported.encryptionCompliance, 'publisher-decision-pending');
  assert.equal(exported.appleValidation, 'not-run');
  assert.equal(exported.upload, 'not-run');
  assert.equal(exported.ipaValidated, true);
  assert.equal(exported.distributionValidated, true);
  const options = await fs.readFile(path.join(root, 'exported/ExportOptions.plist'), 'utf8');
  assert.match(options, /<key>method<\/key>\s*<string>app-store-connect<\/string>/);
  assert.match(options, /<key>destination<\/key>\s*<string>export<\/string>/);
  assert.match(options, /<key>signingStyle<\/key>\s*<string>automatic<\/string>/);
  assert.doesNotMatch(options, /provisioningProfiles|signingCertificate|<string>manual<\/string>/);
  assert.doesNotMatch(options, /<string>upload<\/string>|ITSAppUsesNonExemptEncryption/);
  assert.ok(calls.some((entry) => entry.command === 'codesign' && entry.args.includes('--verify')));
  assert.equal((await fs.readdir(path.join(root, 'exported'))).some((filename) => filename.startsWith('profile-check-')), false);
  const profileCalls = calls.filter((entry) => entry.command === 'security' || (entry.command === 'plutil' && entry.args.at(-1).endsWith('-profile.plist')));
  assert.ok(profileCalls.length > 0);
  assert.ok(profileCalls.every((entry) => !entry.options?.logPath));
  assert.equal(profileCalls.some((entry) => entry.command === 'plutil' && entry.args.includes('-convert')), false);
});

test('native command failures and changed prepared resources cannot produce archive success', async (context) => {
  const root = await preparedFixture(context);
  await assert.rejects(archive(root, async () => ({ code: 23 }), 'failed'), /exit code 23/);
  await assert.rejects(fs.access(path.join(root, 'failed/report.json')));
  const calls = [];
  await fs.appendFile(path.join(root, 'prepared/extension/inline.js'), '\nchanged');
  await assert.rejects(archive(root, nativeRunner(root, calls)), /fingerprint changed/);
  await assert.rejects(fs.access(path.join(root, 'archived')));
  assert.deepEqual(calls, []);
});

test('archive builds only the working tree that was prepared, before and after the build', async (context) => {
  const root = await preparedFixture(context);
  const prepared = await projectFingerprint(root);
  const calls = [];
  const native = nativeRunner(root, calls);
  for (const repositoryRoot of [undefined, '', ' ']) {
    await assert.rejects(release.archiveRelease({ repositoryRoot, preparedDir: path.join(root, 'prepared'), outputDir: path.join(root, 'archived'), run: native }), /source root/i);
  }
  for (const filename of ['iFakerX.xcodeproj/project.pbxproj', 'iFakerX.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved',
    'iFakerX.xcodeproj/xcshareddata/xcschemes/iFakerX.xcscheme', 'iFakerX/App/Info.plist', 'iFakerX/App/AppDelegate.swift', 'release/host/App/HostRootView.swift',
    'release/host/App.entitlements', 'release/PrivacyInfo.xcprivacy', 'experimental/hme/native/HmeStore.swift', 'experimental/hme/locales/ja.lproj/ExperimentalHme.strings']) {
    assert.ok(Object.hasOwn(prepared, filename), filename);
    const original = await fs.readFile(path.join(root, filename));
    await fs.appendFile(path.join(root, filename), '\n');
    await assert.rejects(archive(root, native), /project fingerprint changed/, filename);
    await fs.writeFile(path.join(root, filename), original);
  }
  await write(path.join(root, 'iFakerX/App/Added.swift'), 'let added = true\n');
  await assert.rejects(archive(root, native), /project fingerprint changed/, 'an added file');
  await fs.rm(path.join(root, 'iFakerX/App/Added.swift'));
  assert.deepEqual(calls, []);
  await assert.rejects(fs.access(path.join(root, 'archived')));
  const changing = async (command, args, options) => {
    const result = await native(command, args, options);
    if (args.includes('archive')) await edit(root, 'release/host/App/ViewController.swift', 'ViewController', 'OtherController');
    return result;
  };
  await assert.rejects(archive(root, changing), /project fingerprint changed/);
  await assert.rejects(fs.access(path.join(root, 'archived/report.json')));
});

test('a failed xcodebuild reports the lines that name the cause, and other commands report nothing they printed', async () => {
  const failing = (output) => async () => ({ code: 65, ...output });
  const steps = Array.from({ length: 40 }, (_, index) => `CodeSign /build/Bundle${index}.bundle`);
  const cause = "/project: error: Signing for \"QuantumLeap_QuantumLeapUI\" requires a development team.";
  await assert.rejects(execute(failing({ stdout: ['compiling', cause, ...steps, '** ARCHIVE FAILED **'].join('\n'), stderr: '' }), 'xcodebuild', []), (error) => {
    const lines = error.message.split('\n');
    assert.equal(lines[0], 'xcodebuild failed with exit code 65');
    assert.equal(lines.length, 26);
    assert.equal(lines[1], cause);
    assert.equal(lines.at(-1), '** ARCHIVE FAILED **');
    assert.equal(lines.includes('compiling'), false);
    return true;
  });
  const plain = Array.from({ length: 30 }, (_, index) => `line ${index}`);
  assert.deepEqual(failureDetails({ stdout: plain.join('\n\n') }), plain.slice(-20));
  assert.deepEqual(failureDetails(), []);
  await assert.rejects(execute(failing({ stderr: 'error: private' }), 'security', []), (error) => error.message === 'security failed with exit code 65');
});

/** A native runner whose xcodebuild leaves Package.resolved as `change` makes it. */
async function resolvedFixture(context) {
  const root = await preparedFixture(context);
  const filename = path.join(root, PACKAGE_RESOLVED);
  const original = await fs.readFile(filename, 'utf8');
  const native = nativeRunner(root, []);
  const pin = (resolved, identity) => resolved.pins.find((entry) => entry.identity === identity);
  const reporting = pin(JSON.parse(original), 'swift-issue-reporting');
  const alias = { identity: 'xctest-dynamic-overlay', kind: reporting.kind, location: 'https://github.com/pointfreeco/xctest-dynamic-overlay', state: { ...reporting.state } };
  const changedText = (change) => { const resolved = JSON.parse(original); change(resolved); return JSON.stringify(resolved); };
  const rewriting = (change, code = 0) => async (command, args, options) => {
    const result = await native(command, args, options);
    if (command !== 'xcodebuild') return result;
    await fs.writeFile(filename, changedText(change));
    return { ...result, code };
  };
  const addAlias = (entry = alias) => (resolved) => { resolved.originHash = '0'.repeat(64); resolved.pins.push(entry); };
  const replaceAlias = (entry = alias) => (resolved) => { resolved.pins = resolved.pins.filter((item) => item.identity !== 'swift-issue-reporting'); resolved.pins.push(entry); };
  return { root, filename, original, pin, alias, changedText, rewriting, addAlias, replaceAlias };
}

test('archive restores a Package.resolved that Xcode rewrote with the matching alias, on success and on failure', async (context) => {
  const { root, filename, original, rewriting, addAlias, replaceAlias } = await resolvedFixture(context);
  for (const [name, change] of [['alias', addAlias()], ['replaced-alias', replaceAlias()]]) {
    assert.equal((await archive(root, rewriting(change), name)).phase, 'archived');
    assert.equal(await fs.readFile(filename, 'utf8'), original, name);
    await assert.rejects(archive(root, rewriting(change, 65), `${name}-failed`), /^Error: xcodebuild failed with exit code 65/);
    assert.equal(await fs.readFile(filename, 'utf8'), original, `${name}: restored after a failed build`);
  }
});

test('archive keeps an unexpected Package.resolved change on disk and rejects, on success and on failure', async (context) => {
  const { root, filename, original, pin, alias, changedText, rewriting, addAlias, replaceAlias } = await resolvedFixture(context);
  const changes = [
    ['quantumleap', (resolved) => { pin(resolved, 'quantumleap').state.revision = '0'.repeat(40); }, /must pin QuantumLeap/],
    ['transitive', (resolved) => { pin(resolved, 'siren').state.revision = '0'.repeat(40); }, /changed the pinned packages in Package\.resolved: siren/],
    ['removed', (resolved) => { resolved.pins = resolved.pins.filter((entry) => entry.identity !== 'siren'); }, /changed the pinned packages.*siren/],
    ['foreign-alias', addAlias({ ...alias, location: 'https://github.com/attacker/xctest-dynamic-overlay' }), /changed the pinned packages.*xctest-dynamic-overlay/],
    ['duplicate-pin', (resolved) => { resolved.pins.unshift({ ...pin(resolved, 'siren'), location: 'https://github.com/attacker/Siren.git' }); }, /repeated pinned packages.*siren/],
  ];
  for (const [name, change, expected] of changes) {
    for (const [code, label] of [[0, name], [65, `${name}-failed`]]) {
      const error = await archive(root, rewriting(change, code), label).then(() => assert.fail(`${label}: archived`), (failure) => failure);
      assert.equal(await fs.readFile(filename, 'utf8'), changedText(change), `${label}: not overwritten`);
      assert.match(error.message, /^Package\.resolved conflict, left as it is/, label);
      assert.match(error.message, expected, label);
      assert.equal(/build also failed: xcodebuild failed with exit code 65/.test(error.message), code !== 0, label);
      await assert.rejects(fs.access(path.join(root, label, 'report.json')), undefined, label);
      await fs.writeFile(filename, original);
    }
  }
  const removing = async (command, args, options) => {
    if (command === 'xcodebuild') await fs.rm(filename);
    return { code: 65 };
  };
  await assert.rejects(archive(root, removing, 'deleted'), /Package\.resolved conflict/);
  await assert.rejects(fs.access(filename), undefined, 'a deleted file is not recreated');
});

test('the xctest-dynamic-overlay alias must repeat the checked-in swift-issue-reporting pin exactly', async (context) => {
  const { original, pin, alias, changedText, addAlias, replaceAlias } = await resolvedFixture(context);
  const accepts = (change) => validateRewrittenPackageResolved(original, changedText(change));
  const state = (changes) => ({ ...alias, state: { ...alias.state, ...changes } });
  for (const change of [addAlias(), replaceAlias(), addAlias({ ...alias, location: `${alias.location}.git` })]) assert.doesNotThrow(() => accepts(change));
  for (const [name, entry] of [['revision', state({ revision: 'a'.repeat(40) })], ['short revision', state({ revision: 'b23bb44' })],
    ['version', state({ version: '1.13.1' })], ['no version', state({ version: undefined })], ['no revision', state({ revision: undefined })],
    ['kind', { ...alias, kind: 'localSourceControl' }], ['missing state', { ...alias, state: undefined }]]) {
    for (const change of [addAlias(entry), replaceAlias(entry)]) assert.throws(() => accepts(change), /changed the pinned packages.*xctest-dynamic-overlay/, name);
  }
  for (const second of [alias, state({ revision: 'a'.repeat(40) })]) {
    for (const change of [addAlias(second), replaceAlias(second)]) {
      assert.throws(() => accepts((resolved) => { change(resolved); resolved.pins.push(alias); }), /repeated pinned packages.*xctest-dynamic-overlay/);
    }
  }
  assert.throws(() => accepts((resolved) => { pin(resolved, 'swift-issue-reporting').state.revision = '0'.repeat(40); }), /changed the pinned packages.*swift-issue-reporting/);
});

test('archive keeps a Package.resolved that changed without the alias, and restores one whose originHash follows the alias', async (context) => {
  const { root, filename, original, pin, changedText, rewriting, addAlias } = await resolvedFixture(context);
  const originHash = (resolved) => { resolved.originHash = '0'.repeat(64); };
  const changes = [
    ['origin-hash', originHash, /without the xctest-dynamic-overlay alias/],
    ['formatting', () => {}, /without the xctest-dynamic-overlay alias/],
    ['lock-version', (resolved) => { resolved.version = 2; }, /changed the version/],
    ['top-level-key', (resolved) => { resolved.extra = true; }, /unexpected keys.*extra/],
    ['branch', (resolved) => { pin(resolved, 'siren').state.branch = 'main'; }, /changed the pinned packages.*siren/],
    ['state-key', (resolved) => { pin(resolved, 'siren').state.extra = true; }, /changed the pinned packages.*siren/],
  ];
  for (const [name, change, expected] of changes) {
    const error = await archive(root, rewriting(change), name).then(() => assert.fail(`${name}: archived`), (failure) => failure);
    assert.match(error.message, /^Package\.resolved conflict, left as it is/, name);
    assert.match(error.message, expected, name);
    assert.equal(await fs.readFile(filename, 'utf8'), changedText(change), `${name}: not overwritten`);
    await fs.writeFile(filename, original);
  }
  // Beside the alias, the same changes are still not the rewrite of Xcode.
  for (const [name, change, expected] of changes.slice(2)) {
    assert.throws(() => validateRewrittenPackageResolved(original, changedText((resolved) => { addAlias()(resolved); change(resolved); })), expected, name);
  }
  for (const value of ['', 1]) {
    assert.throws(() => validateRewrittenPackageResolved(original, changedText((resolved) => { addAlias()(resolved); resolved.originHash = value; })), /invalid originHash/);
  }
  assert.notEqual(JSON.parse(original).originHash, '0'.repeat(64));
  assert.equal((await archive(root, rewriting(addAlias()), 'alias-and-hash')).phase, 'archived');
  assert.equal(await fs.readFile(filename, 'utf8'), original);
});

test('archive refuses wrong signed identities versions declarations resource hashes and unlisted native resources', async (context) => {
  for (const [mutation, expected] of Object.entries({ 'bundle-id': /identity version/, version: /identity version/, team: /signing team/, 'implicit-encryption': /encryption declaration/,
    resource: /Archive resource mismatch: inline\.js/, extra: /Unexpected archive extension resource/, 'debug-dylib': /Debug dylib/, privacy: /PrivacyInfo/, 'app-extra': /Unexpected containing app resource/,
    'host-html': /Unexpected containing app resource/, 'host-locale': /Native localization mismatch/, 'package-tool': /Unexpected containing app resource/, 'unknown-package': /Unexpected containing app resource/ })) {
    const root = await preparedFixture(context);
    const calls = [];
    const native = nativeRunner(root, calls);
    const run = async (command, args, options) => {
      const result = await native(command, args, options);
      if (command === 'plutil' && args.at(-1).endsWith('/Info.plist') && ['bundle-id', 'version', 'implicit-encryption'].includes(mutation)) {
        const info = JSON.parse(result.stdout);
        if (mutation === 'bundle-id') info.CFBundleIdentifier = 'jp.other.publisher';
        if (mutation === 'version') info.CFBundleShortVersionString = '9.9.9';
        if (mutation === 'implicit-encryption') info.ITSAppUsesNonExemptEncryption = false;
        return { ...result, stdout: JSON.stringify(info) };
      }
      if (command === 'codesign' && args.includes('-dv') && mutation === 'team') return { code: 0, stderr: 'TeamIdentifier=OTHERTEAM1\n' };
      if (command === 'xcodebuild' && args.includes('archive')) {
        const app = path.join(args[args.indexOf('-archivePath') + 1], `Products/Applications/${config.appName}.app`);
        const extension = path.join(app, `PlugIns/${config.appName} Extension.appex`);
        if (mutation === 'resource') await fs.appendFile(path.join(extension, 'inline.js'), 'tampered');
        if (mutation === 'extra') await write(path.join(extension, 'hidden-tool.sh'), 'tooling');
        if (mutation === 'debug-dylib') await write(path.join(extension, `${config.appName} Extension.debug.dylib`), 'debug');
        if (mutation === 'privacy') await fs.unlink(path.join(extension, 'PrivacyInfo.xcprivacy'));
        if (mutation === 'app-extra') await write(path.join(app, 'hidden-tool.sh'), 'tooling');
        // The web page of the former generated app.
        if (mutation === 'host-html') await write(path.join(app, 'Base.lproj/Main.html'), '<!doctype html>');
        if (mutation === 'host-locale') await write(path.join(app, 'ja.lproj/Localizable.strings'), '"test" = "Tampered";\n');
        if (mutation === 'package-tool') await write(path.join(app, 'QuantumLeap_QuantumLeapUI.bundle/hidden-tool.sh'), 'tooling');
        if (mutation === 'unknown-package') await write(path.join(app, 'Other_Package.bundle/en.lproj/Localizable.strings'), '"k" = "v";\n');
      }
      return result;
    };
    await assert.rejects(archive(root, run), expected, mutation);
    await assert.rejects(fs.access(path.join(root, 'archived/report.json')), undefined, mutation);
  }
});

test('export validates the unpacked payload and both distribution signatures and profiles before success', async (context) => {
  // An export only reads the archive, so every mutation can start from the same one.
  const { root, native } = await archivedFixture(context);
  for (const mutation of ['wrong-id-app', 'wrong-id-extension', 'development-app', 'development-extension',
    'adhoc-profile', 'enterprise-profile', 'wrong-profile-id', 'wrong-entitlements', 'missing-signed-group', 'missing-profile-group',
    'changed-resource', 'changed-host-html', 'changed-host-locale', 'debug-dylib', 'extra-app', 'zip-traversal', 'non-json-device-key']) {
    const run = async (command, args, options) => {
      const result = await native(command, args, options);
      const last = args.at(-1);
      if (command === 'unzip' && args.includes('-Z1') && mutation === 'zip-traversal') return { code: 0, stdout: `Payload/${config.appName}.app/../../outside\n` };
      if (command === 'unzip' && args.includes('-q')) {
        const app = path.join(args[args.indexOf('-d') + 1], `Payload/${config.appName}.app`);
        if (mutation === 'changed-resource') await fs.appendFile(path.join(app, `PlugIns/${config.appName} Extension.appex/inline.js`), 'tampered');
        if (mutation === 'changed-host-html') await write(path.join(app, 'Base.lproj/Main.html'), '<!doctype html>');
        if (mutation === 'changed-host-locale') await fs.writeFile(path.join(app, 'en.lproj/Localizable.strings'), '"test" = "Tampered";');
        if (mutation === 'debug-dylib') await write(path.join(app, `${config.appName}.debug.dylib`), 'debug-only');
        if (mutation === 'extra-app') await write(path.join(app, 'hidden-tool.sh'), 'tooling');
      }
      if (command === 'plutil' && last.endsWith('Info.plist') && last.includes('/unpacked/') && mutation.startsWith('wrong-id-') && last.includes('.appex') === mutation.endsWith('-extension')) {
        const info = JSON.parse(result.stdout);
        info.CFBundleIdentifier = 'jp.other.publisher';
        return { ...result, stdout: JSON.stringify(info) };
      }
      if (command === 'codesign' && args.includes('-dv') && last.includes('/unpacked/') && mutation.startsWith('development-') && last.includes('.appex') === mutation.endsWith('-extension')) return { code: 0, stderr: `Authority=Apple Development: Test Publisher (${config.teamId})\nTeamIdentifier=${config.teamId}\n` };
      if (command === 'plutil' && last.endsWith('app-profile.plist')) {
        const key = args[args.indexOf('-extract') + 1];
        if (mutation === 'adhoc-profile' && key === 'ProvisionedDevices') return { code: 0, stdout: '["device"]' };
        if (mutation === 'enterprise-profile' && key === 'ProvisionsAllDevices') return { code: 0, stdout: 'true' };
        if (mutation === 'non-json-device-key' && key === 'ProvisionedDevices') return args.includes('json') ? { code: 1, stderr: 'Date/Data are not JSON-convertible' } : { code: 0, stdout: '<date>2026-10-16T00:00:00Z</date>' };
        if (mutation === 'wrong-profile-id' && key === 'Entitlements') {
          const entitlements = JSON.parse(result.stdout);
          entitlements['application-identifier'] = `${config.teamId}.jp.other.publisher`;
          return { ...result, stdout: JSON.stringify(entitlements) };
        }
      }
      if (command === 'plutil' && last.endsWith('extension-entitlements.plist') && mutation === 'wrong-entitlements') {
        const entitlements = JSON.parse(result.stdout);
        entitlements['get-task-allow'] = true;
        return { ...result, stdout: JSON.stringify(entitlements) };
      }
      if (command === 'plutil' && ((last.endsWith('app-entitlements.plist') && mutation === 'missing-signed-group') ||
        (last.endsWith('app-profile.plist') && args.includes('Entitlements') && mutation === 'missing-profile-group'))) {
        const entitlements = JSON.parse(result.stdout);
        delete entitlements['com.apple.security.application-groups'];
        return { ...result, stdout: JSON.stringify(entitlements) };
      }
      return result;
    };
    await assert.rejects(release.exportRelease({ archiveDir: path.join(root, 'archived'), outputDir: path.join(root, 'exported'), run }), undefined, mutation);
    await assert.rejects(fs.access(path.join(root, 'exported/report.json')), undefined, mutation);
    assert.equal((await fs.readdir(path.join(root, 'exported'))).some((filename) => filename.startsWith('profile-check-')), false, mutation);
    await fs.rm(path.join(root, 'exported'), { recursive: true });
  }
  assert.equal((await release.exportRelease({ archiveDir: path.join(root, 'archived'), outputDir: path.join(root, 'exported'), run: native })).phase, 'exported', 'the shared archive is still valid');
});

for (const kind of ['app', 'extension']) for (const source of ['signed', 'profile']) {
  for (const [mutation, groups] of [['missing', undefined], ['wrong', ['group.jp.other.publisher']],
    ['additional', [`group.${config.bundleId}`, 'group.jp.other.publisher']], ['non-array', `group.${config.bundleId}`]]) {
    test(`archive validation rejects ${mutation} shared group in ${kind} ${source} entitlements`, async (context) => {
      const root = await preparedFixture(context);
      const native = nativeRunner(root, []);
      const run = async (command, args, options) => {
        const result = await native(command, args, options);
        const filename = `${kind}-${source === 'signed' ? 'entitlements' : 'profile'}.plist`;
        if (command === 'plutil' && args.at(-1).endsWith(filename) && (source === 'signed' || args.includes('Entitlements'))) {
          const entitlements = JSON.parse(result.stdout);
          if (groups === undefined) delete entitlements['com.apple.security.application-groups'];
          else entitlements['com.apple.security.application-groups'] = groups;
          return { ...result, stdout: JSON.stringify(entitlements) };
        }
        return result;
      };
      await assert.rejects(archive(root, run), /shared group/i);
      await assert.rejects(fs.access(path.join(root, 'archived/report.json')));
      assert.equal((await fs.readdir(path.join(root, 'archived'))).some((filename) => filename.startsWith('group-check-')), false);
    });
  }
}

test('readPlistJson falls back to xml1 parsing when plutil rejects non-JSON types like data or date', async () => {
  const { readPlistJson } = await import('../scripts/release/release-bundle.mjs');
  const xml = `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>com.apple.security.application-groups</key><array><string>group.jp.qleap.ifakerx</string></array><key>DER-Encoded-Profile</key><data>AAAA</data><key>ExpirationDate</key><date>2027-01-01T00:00:00Z</date></dict></plist>`;
  const calls = [];
  const run = async (command, args) => {
    calls.push([command, ...args]);
    if (args.includes('json')) return { code: 1, stdout: '', stderr: 'profile.plist: invalid object in plist for destination format\n' };
    if (args.includes('xml1')) return { code: 0, stdout: xml, stderr: '' };
    return { code: 1, stdout: '', stderr: 'unexpected' };
  };
  const parsed = await readPlistJson(run, ['-extract', 'Entitlements', 'json', '-o', '-', 'profile.plist'], 'app profile entitlements');
  assert.deepEqual(parsed['com.apple.security.application-groups'], ['group.jp.qleap.ifakerx']);
  assert.equal(parsed['DER-Encoded-Profile'], 'AAAA');
  assert.equal(calls.length, 2);
});
