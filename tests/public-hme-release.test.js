import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { archiveRelease, exportRelease } from '../scripts/release/release.mjs';
import { publicSourceFingerprint, verifyPublicPrepared } from '../scripts/release/public-hme.mjs';
import { projectFingerprint } from '../scripts/release/checked-in-project.mjs';
import { fingerprint } from '../scripts/release/preflight.mjs';
import { APP_URL_TYPES } from '../scripts/release/app-links.mjs';
import { copyFromRepository, fakeArchive, repository, settingOf } from './helpers/checked-in-project.js';

const PUBLIC_INPUTS = ['extension', 'release', 'experimental/hme', 'scripts/release', 'scripts/stage-extension-resources.mjs', 'tsconfig.json', 'VERSION', 'iFakerX', 'iFakerX.xcodeproj'];

test('public release requires explicit flavor and a readable frozen source root before native commands', async context => {
  const directory = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'public-release-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  const config = JSON.parse(await fs.readFile(path.join(repository, 'release/config.json'), 'utf8'));
  const report = { reportSchemaVersion: 2, artifactFlavor: 'public-hme', phase: 'prepared', upload: 'not-run', config, privacyIncluded: true };
  await fs.writeFile(path.join(directory, 'report.json'), JSON.stringify(report));
  const calls = [];
  const run = async (...args) => { calls.push(args); return { code: 0 }; };
  await assert.rejects(archiveRelease({ preparedDir: directory, outputDir: path.join(directory, 'out'), run }), /flavor/i);
  await assert.rejects(archiveRelease({ preparedDir: directory, outputDir: path.join(directory, 'out'), artifactFlavor: 'debug-hme', run }), /flavor/i);
  await assert.rejects(archiveRelease({ preparedDir: directory, outputDir: path.join(directory, 'out'), artifactFlavor: 'public-hme', run }), /source root/i);
  report.phase = 'archived';
  report.archiveValidated = true;
  await fs.writeFile(path.join(directory, 'report.json'), JSON.stringify(report));
  await assert.rejects(exportRelease({ archiveDir: directory, outputDir: path.join(directory, 'out'), artifactFlavor: 'public-hme', run }), /source root/i);
  assert.deepEqual(calls, []);
  await assert.rejects(fs.access(path.join(directory, 'out')));
});

test('public source fingerprint binds actual source and rejects changed inputs before prepared-file access', async context => {
  const directory = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'public-source-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  await copyFromRepository(directory, PUBLIC_INPUTS);
  const before = await publicSourceFingerprint(directory);
  assert.ok(Object.keys(before).length > 80);
  const config = JSON.parse(await fs.readFile(path.join(directory, 'release/config.json'), 'utf8'));
  const report = { config, publicSourceFingerprint: before };
  for (const filename of ['experimental/hme/selected-client.ts', 'experimental/hme/native/HmeStore.swift', 'iFakerX.xcodeproj/project.pbxproj', 'iFakerX/App/Info.plist',
    'iFakerX.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved', 'VERSION', 'scripts/stage-extension-resources.mjs', 'scripts/release/preflight.mjs', 'release/host/App/HostRootView.swift']) {
    assert.ok(Object.hasOwn(before, filename), filename);
    const original = await fs.readFile(path.join(directory, filename));
    await fs.appendFile(path.join(directory, filename), '\nchanged-source');
    await assert.rejects(verifyPublicPrepared({ repositoryRoot: directory, preparedDir: path.join(directory, 'missing'), report }), /source fingerprint/i, filename);
    await fs.writeFile(path.join(directory, filename), original);
  }
  await assert.rejects(verifyPublicPrepared({ repositoryRoot: directory, preparedDir: path.join(directory, 'missing'), report: { ...report, projectFingerprint: {} } }), /project fingerprint/i);
  const linked = path.join(directory, 'iFakerX.xcodeproj/project.pbxproj');
  await fs.rename(linked, `${linked}.real`);
  await fs.symlink(`${linked}.real`, linked);
  await assert.rejects(publicSourceFingerprint(directory), /not a regular file/);
});

const certificate = 'e610317b894db8584e669d703ed8a9fab395c693';
const appProfile = '11111111-2222-4333-8444-555555555555';
const extensionProfile = '66666666-7777-4888-8999-aaaaaaaaaaaa';

async function publicFixture(context) {
  const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'public-archive-signing-'));
  context.after(() => fs.rm(root, { recursive: true, force: true }));
  await copyFromRepository(root, [...PUBLIC_INPUTS, 'data', 'package.json']);
  const config = JSON.parse(await fs.readFile(path.join(root, 'release/config.json'), 'utf8'));
  const prepared = path.join(root, 'prepared');
  const { preparePublicRelease } = await import(`${path.join(root, 'scripts/release/release.mjs')}?fixture=${path.basename(root)}`);
  await preparePublicRelease({ repositoryRoot: root, outputDir: prepared });
  const signing = path.join(root, 'archive-signing.json');
  await fs.writeFile(signing, JSON.stringify({ teamId: config.teamId, certificateSha1: certificate,
    provisioningProfiles: { [config.bundleId]: appProfile, [`${config.bundleId}.Extension`]: extensionProfile } }));
  return { root, config, prepared, signing };
}

function archiveRunner(config, calls) {
  return async (command, args, options) => {
    calls.push({ command, args, options });
    if (command === 'xcodebuild' && args.includes('-showBuildSettings')) {
      const section = (target) => `Build settings for action build and target ${target}:\n    CONFIGURATION = Release\n    SWIFT_OPTIMIZATION_LEVEL = -O\n    SWIFT_ACTIVE_COMPILATION_CONDITIONS = IFAKERX_HME_PUBLIC\n    IFAKERX_ARTIFACT_FLAVOR = ${settingOf(args, 'IFAKERX_ARTIFACT_FLAVOR')}\n`;
      return { code: 0, stdout: `${section(config.appName)}${section(`${config.appName} Extension`)}` };
    }
    if (command === 'xcodebuild') {
      const { app, extension } = await fakeArchive(args, config);
      await fs.writeFile(path.join(app, config.appName), 'hme-setup-address hme-apple-receiver');
      await fs.writeFile(path.join(extension, `${config.appName} Extension`), 'NativeHmeStore hme-catalog.v1.json get-preferences get-selected');
      return { code: 0, stdout: `swiftc -module-name ${config.appName} -D IFAKERX_HME_PUBLIC -O a.swift\nswiftc -module-name ${config.appName}_Extension -D IFAKERX_HME_PUBLIC -O b.swift\n`, stderr: '' };
    }
    const target = args.at(-1);
    if (command === 'plutil' && args.includes('-extract') && target.endsWith('-profile.plist')) return { code: 0, stdout: JSON.stringify({ 'com.apple.security.application-groups': [`group.${config.bundleId}`] }) };
    if (command === 'plutil' && target.endsWith('Localizable.strings')) {
      const { parseStrings } = await import('../scripts/release/release.mjs');
      return { code: 0, stdout: JSON.stringify(parseStrings(await fs.readFile(target, 'utf8'))) };
    }
    if (command === 'plutil' && target.endsWith('ExperimentalHme.strings')) {
      const { parseStrings } = await import('../scripts/release/release.mjs');
      return { code: 0, stdout: JSON.stringify(parseStrings(await fs.readFile(target, 'utf8'))) };
    }
    if (command === 'plutil' && target.endsWith('-entitlements.plist')) return { code: 0, stdout: JSON.stringify({ 'com.apple.security.application-groups': [`group.${config.bundleId}`] }) };
    if (command === 'plutil') return { code: 0, stdout: JSON.stringify({ CFBundleIdentifier: `${config.bundleId}${target.includes('.appex') ? '.Extension' : ''}`, CFBundleShortVersionString: config.version, CFBundleVersion: config.build, MinimumOSVersion: config.minimumOS, ...(target.includes('.appex') ? {} : { CFBundleURLTypes: APP_URL_TYPES }), ...(config.usesNonExemptEncryption === null ? {} : { ITSAppUsesNonExemptEncryption: config.usesNonExemptEncryption }) }) };
    if (command === 'codesign' && args.includes('-dv')) return { code: 0, stderr: `TeamIdentifier=${config.teamId}\n` };
    if (command === 'codesign' && args.includes('--entitlements')) return { code: 0, stdout: '<plist/>' };
    return { code: 0 };
  };
}

test('public archive signing reaches only the app and extension, leaves the project untouched and reports pins', async context => {
  const { root, config, prepared, signing } = await publicFixture(context);
  const before = await projectFingerprint(root), frozen = await fingerprint(prepared);
  const calls = [];
  const { archiveRelease: isolatedArchive } = await import(`${path.join(root, 'scripts/release/release.mjs')}?archive=${path.basename(root)}`);
  const output = path.join(root, 'archived');
  const result = await isolatedArchive({ preparedDir: prepared, outputDir: output, signingPath: signing, artifactFlavor: 'public-hme', repositoryRoot: root, run: archiveRunner(config, calls) });
  assert.deepEqual(await projectFingerprint(root), before);
  assert.deepEqual(await fingerprint(prepared), frozen);
  await assert.rejects(fs.access(path.join(output, 'project')), 'nothing is copied');
  const builds = calls.filter(call => call.command === 'xcodebuild');
  assert.equal(builds.length, 2);
  assert.ok(builds[0].args.includes('-showBuildSettings'), 'the settings are checked before the build');
  assert.ok(builds[1].args.includes('archive'));
  for (const { args, options } of builds) {
    assert.equal(args[args.indexOf('-project') + 1], path.join(root, 'iFakerX.xcodeproj'));
    assert.equal(options.cwd, root);
    assert.equal(args[args.indexOf('-configuration') + 1], 'Release');
    assert.deepEqual(['IFAKERX_CODE_SIGN_STYLE', 'IFAKERX_CODE_SIGN_IDENTITY', 'IFAKERX_APP_PROFILE_SPECIFIER', 'IFAKERX_EXTENSION_PROFILE_SPECIFIER', 'ENABLE_DEBUG_DYLIB', 'IFAKERX_DEVELOPMENT_TEAM', 'SWIFT_OPTIMIZATION_LEVEL',
      'IFAKERX_ARTIFACT_FLAVOR', 'IFAKERX_FLAVOR_CONDITIONS', 'IFAKERX_EXTENSION_RESOURCES_DIR'].map(name => settingOf(args, name)),
    ['Manual', certificate, appProfile, extensionProfile, 'NO', config.teamId, '-O', 'public-hme', 'IFAKERX_HME_PUBLIC', path.join(prepared, 'extension')]);
    // A plain setting would also apply to the package targets, which have no profile.
    assert.ok(args.every(argument => !/^(?:CODE_SIGN|DEVELOPMENT_TEAM|PROVISIONING_PROFILE|SWIFT_ACTIVE_COMPILATION_CONDITIONS)/.test(argument)));
  }
  assert.deepEqual(result.archiveSigning, { mode: 'manual-existing-development', certificateSha1: certificate, profiles: { [config.bundleId]: appProfile, [`${config.bundleId}.Extension`]: extensionProfile } });
  assert.deepEqual(result.projectFingerprint, before);
  assert.equal(result.publicPreparedDir, prepared);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(output, 'report.json'), 'utf8')).archiveSigning, result.archiveSigning);
});

test('public archive without signing keeps the project default; invalid or standard signing is rejected before commands', async context => {
  const { root, config, prepared, signing } = await publicFixture(context);
  const { archiveRelease: isolatedArchive } = await import(`${path.join(root, 'scripts/release/release.mjs')}?default=${path.basename(root)}`);
  const calls = [];
  const result = await isolatedArchive({ preparedDir: prepared, outputDir: path.join(root, 'default'), artifactFlavor: 'public-hme', repositoryRoot: root, run: archiveRunner(config, calls) });
  assert.ok(calls.filter(call => call.command === 'xcodebuild').every(({ args }) => args.every(argument => !/CODE_SIGN|PROFILE/.test(argument))));
  assert.equal(result.archiveSigning, undefined);

  const good = JSON.parse(await fs.readFile(signing, 'utf8'));
  const bad = [{ ...good, teamId: 'AAAAAAAAAA' }, { ...good, certificateSha1: 'xyz' }, { ...good, extra: 1 },
    { ...good, provisioningProfiles: { [config.bundleId]: appProfile } },
    { ...good, provisioningProfiles: { [config.bundleId]: appProfile, [`${config.bundleId}.Extension`]: 'not-a-uuid' } }];
  const rejectedCalls = [];
  for (const [index, document] of bad.entries()) {
    const file = path.join(root, `bad-${index}.json`);
    await fs.writeFile(file, JSON.stringify(document));
    await assert.rejects(isolatedArchive({ preparedDir: prepared, outputDir: path.join(root, `rejected-${index}`), signingPath: file, artifactFlavor: 'public-hme', repositoryRoot: root, run: archiveRunner(config, rejectedCalls) }), /signing file/);
    await assert.rejects(fs.access(path.join(root, `rejected-${index}`)));
  }
  await assert.rejects(isolatedArchive({ preparedDir: prepared, outputDir: path.join(root, 'rejected-missing'), signingPath: path.join(root, 'missing.json'), artifactFlavor: 'public-hme', repositoryRoot: root, run: archiveRunner(config, rejectedCalls) }), /signing file/);
  await assert.rejects(isolatedArchive({ preparedDir: prepared, outputDir: path.join(root, 'rejected-standard'), signingPath: signing, artifactFlavor: 'standard', repositoryRoot: root, run: archiveRunner(config, rejectedCalls) }), /only accepted for public/);
  assert.deepEqual(rejectedCalls, []);
  await assert.rejects(fs.access(path.join(root, 'rejected-standard')));
});
