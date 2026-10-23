import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { validatePng } from '../scripts/release/preflight.mjs';
import { release, config, privacy, write, fixture, nativeRunner } from './helpers/release-fixtures.js';

test('archive and export use Release physical-device local destinations and preserve pending declarations', async (context) => {
  assert.equal(typeof release.archiveRelease, 'function');
  assert.equal(typeof release.exportRelease, 'function');
  const root = await fixture(context);
  const calls = [];
  const run = nativeRunner(root, calls);
  await release.prepareRelease({ repositoryRoot: root, outputDir: path.join(root, 'prepared'), run });
  const archived = await release.archiveRelease({ preparedDir: path.join(root, 'prepared'), outputDir: path.join(root, 'archived'), run });
  assert.equal(archived.phase, 'archived');
  assert.equal(archived.archiveValidated, true);
  assert.equal((await fs.readdir(path.join(root, 'archived'))).some((filename) => filename.startsWith('group-check-')), false);
  const command = calls.find((entry) => entry.command === 'xcodebuild' && entry.args.includes('archive'));
  assert.equal(command.args[command.args.indexOf('-configuration') + 1], 'Release');
  assert.equal(command.args[command.args.indexOf('-destination') + 1], 'generic/platform=iOS');
  assert.equal(command.args.includes('-allowProvisioningUpdates'), false);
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
  assert.equal(typeof release.prepareRelease, 'function');
  const root = await fixture(context);
  await assert.rejects(release.prepareRelease({ repositoryRoot: root, outputDir: path.join(root, 'failed'), run: async () => ({ code: 23 }) }), /23|failed/i);
  const calls = [];
  await release.prepareRelease({ repositoryRoot: root, outputDir: path.join(root, 'prepared'), run: nativeRunner(root, calls) });
  const report = JSON.parse(await fs.readFile(path.join(root, 'prepared/report.json')));
  await fs.appendFile(path.join(root, 'prepared', report.projectRelativeDir, `${config.appName} Extension/Resources/inline.js`), '\nchanged');
  await assert.rejects(release.archiveRelease({ preparedDir: path.join(root, 'prepared'), outputDir: path.join(root, 'archived'), run: nativeRunner(root, calls) }), /changed|hash|fingerprint/i);
  assert.equal(calls.filter((entry) => entry.command === 'xcodebuild').length, 0);
});

test('archive refuses wrong signed identities versions declarations resource hashes and unlisted native resources', async (context) => {
  assert.equal(typeof release.archiveRelease, 'function');
  for (const mutation of ['bundle-id', 'version', 'team', 'implicit-encryption', 'resource', 'extra', 'debug-dylib', 'privacy', 'app-extra', 'host-html']) {
    const root = await fixture(context);
    const calls = [];
    const native = nativeRunner(root, calls);
    await release.prepareRelease({ repositoryRoot: root, outputDir: path.join(root, 'prepared'), run: native });
    const run = async (command, args, options) => {
      const result = await native(command, args, options);
      if (command === 'plutil' && ['bundle-id', 'version', 'implicit-encryption'].includes(mutation)) {
        const info = JSON.parse(result.stdout);
        if (mutation === 'bundle-id') info.CFBundleIdentifier = 'jp.other.publisher';
        if (mutation === 'version') info.CFBundleShortVersionString = '9.9.9';
        if (mutation === 'implicit-encryption') info.ITSAppUsesNonExemptEncryption = false;
        return { ...result, stdout: JSON.stringify(info) };
      }
      if (command === 'codesign' && args.includes('-dv') && mutation === 'team') return { code: 0, stderr: 'TeamIdentifier=OTHERTEAM1\n' };
      if (command === 'xcodebuild' && args.includes('archive')) {
        const extension = path.join(args[args.indexOf('-archivePath') + 1], `Products/Applications/${config.appName}.app/PlugIns/${config.appName} Extension.appex`);
        if (mutation === 'resource') await fs.appendFile(path.join(extension, 'inline.js'), 'tampered');
        if (mutation === 'extra') await write(path.join(extension, 'hidden-tool.sh'), 'tooling');
        if (mutation === 'debug-dylib') await write(path.join(extension, `${config.appName} Extension.debug.dylib`), 'debug');
        if (mutation === 'privacy') await fs.unlink(path.join(extension, 'PrivacyInfo.xcprivacy'));
        if (mutation === 'app-extra') await write(path.join(extension, '../../hidden-tool.sh'), 'tooling');
        if (mutation === 'host-html') await fs.appendFile(path.join(extension, '../../Base.lproj/Main.html'), 'tampered');
      }
      return result;
    };
    await assert.rejects(release.archiveRelease({ preparedDir: path.join(root, 'prepared'), outputDir: path.join(root, 'archived'), run }), undefined, mutation);
    await assert.rejects(fs.access(path.join(root, 'archived/report.json')), undefined, mutation);
  }
});

test('export validates the unpacked payload and both distribution signatures and profiles before success', async (context) => {
  for (const mutation of ['wrong-id-app', 'wrong-id-extension', 'development-app', 'development-extension',
    'adhoc-profile', 'enterprise-profile', 'wrong-profile-id', 'wrong-entitlements', 'missing-signed-group', 'missing-profile-group',
    'changed-resource', 'changed-host-html', 'changed-host-locale', 'debug-dylib', 'extra-app', 'zip-traversal', 'non-json-device-key']) {
    const root = await fixture(context);
    const native = nativeRunner(root, []);
    await release.prepareRelease({ repositoryRoot: root, outputDir: path.join(root, 'prepared'), run: native });
    await release.archiveRelease({ preparedDir: path.join(root, 'prepared'), outputDir: path.join(root, 'archived'), run: native });
    const run = async (command, args, options) => {
      const result = await native(command, args, options);
      const last = args.at(-1);
      if (command === 'unzip' && args.includes('-Z1') && mutation === 'zip-traversal') return { code: 0, stdout: `Payload/${config.appName}.app/../../outside\n` };
      if (command === 'unzip' && args.includes('-q')) {
        const app = path.join(args[args.indexOf('-d') + 1], `Payload/${config.appName}.app`);
        if (mutation === 'changed-resource') await fs.appendFile(path.join(app, `PlugIns/${config.appName} Extension.appex/inline.js`), 'tampered');
        if (mutation === 'changed-host-html') await fs.appendFile(path.join(app, 'Base.lproj/Main.html'), 'tampered');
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
  }
});

for (const kind of ['app', 'extension']) for (const source of ['signed', 'profile']) {
  for (const [mutation, groups] of [['missing', undefined], ['wrong', ['group.jp.other.publisher']],
    ['additional', [`group.${config.bundleId}`, 'group.jp.other.publisher']], ['non-array', `group.${config.bundleId}`]]) {
    test(`archive validation rejects ${mutation} shared group in ${kind} ${source} entitlements`, async (context) => {
      const root = await fixture(context);
      const native = nativeRunner(root, []);
      await release.prepareRelease({ repositoryRoot: root, outputDir: path.join(root, 'prepared'), run: native });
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
      await assert.rejects(release.archiveRelease({ preparedDir: path.join(root, 'prepared'), outputDir: path.join(root, 'archived'), run }), /shared group/i);
      await assert.rejects(fs.access(path.join(root, 'archived/report.json')));
      assert.equal((await fs.readdir(path.join(root, 'archived'))).some((filename) => filename.startsWith('group-check-')), false);
    });
  }
}
