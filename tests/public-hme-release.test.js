import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { archiveRelease, exportRelease } from '../scripts/release/release.mjs';
import { publicSourceFingerprint, verifyPublicPrepared } from '../scripts/release/public-hme.mjs';
import { fingerprint } from '../scripts/release/preflight.mjs';
import { APP_URL_TYPES } from '../scripts/release/app-links.mjs';

const repository = path.resolve(import.meta.dirname, '..');

test('public release requires explicit flavor and a readable frozen source root before native commands', async context => {
  const directory = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'public-release-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  const config = JSON.parse(await fs.readFile(path.join(repository, 'release/config.json'), 'utf8'));
  const report = { reportSchemaVersion: 2, artifactFlavor: 'public-hme', phase: 'prepared', upload: 'not-run', config };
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
  for (const name of ['extension', 'release', 'experimental/hme', 'scripts/release', 'tsconfig.json']) {
    await fs.cp(path.join(repository, name), path.join(directory, name), { recursive: true });
  }
  const before = await publicSourceFingerprint(directory);
  assert.ok(Object.keys(before).length > 80);
  const config = JSON.parse(await fs.readFile(path.join(directory, 'release/config.json'), 'utf8'));
  const changed = path.join(directory, 'experimental/hme/selected-client.ts');
  assert.ok(Object.hasOwn(before, 'experimental/hme/selected-client.ts'));
  await fs.appendFile(changed, '\nchanged-source');
  await assert.rejects(verifyPublicPrepared({ repositoryRoot: directory, preparedDir: path.join(directory, 'missing'),
    report: { config, publicSourceFingerprint: before } }), /source fingerprint/i);
});

const certificate = 'e610317b894db8584e669d703ed8a9fab395c693';
const appProfile = '11111111-2222-4333-8444-555555555555';
const extensionProfile = '66666666-7777-4888-8999-aaaaaaaaaaaa';

async function publicFixture(context) {
  const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'public-archive-signing-'));
  context.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const name of ['extension', 'release', 'experimental/hme', 'scripts/release', 'data', 'package.json', 'tsconfig.json']) {
    await fs.cp(path.join(repository, name), path.join(root, name), { recursive: true });
  }
  const config = JSON.parse(await fs.readFile(path.join(root, 'release/config.json'), 'utf8'));
  const configuration = (identifier, target, name) => `\t\t${identifier} /* ${name} configuration for ${target} */ = {\n\t\t\tisa = XCBuildConfiguration;\n\t\t\tbuildSettings = {\n\t\t\t\tIPHONEOS_DEPLOYMENT_TARGET = 27.0;\n${target.startsWith('PBXNativeTarget') ? `\t\t\t\tCODE_SIGN_STYLE = Automatic;\n\t\t\t\tCURRENT_PROJECT_VERSION = 1;\n\t\t\t\tMARKETING_VERSION = 1.0;\n\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = ${target.includes('Extension') ? 'com.example.old.Extension' : 'com.example.WRONG'};\n\t\t\t\tINFOPLIST_KEY_CFBundleDisplayName = Old;\n` : ''}${target.startsWith('PBXNativeTarget') && !target.includes('Extension') ? `\t\t\t\tINFOPLIST_KEY_UISupportedInterfaceOrientations_iPhone = "UIInterfaceOrientationPortrait UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight";\n\t\t\t\tINFOPLIST_KEY_UISupportedInterfaceOrientations_iPad = "UIInterfaceOrientationPortrait UIInterfaceOrientationPortraitUpsideDown UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight";\n` : ''}\t\t\t};\n\t\t\tname = ${name};\n\t\t};`;
  const configurations = 'developmentRegion = en;\nknownRegions = (en, Base);\n' + ['PBXProject "' + config.appName + '"', `PBXNativeTarget "${config.appName} Extension"`, `PBXNativeTarget "${config.appName}"`]
    .flatMap((target, index) => ['Debug', 'Release'].map((name, position) => configuration(`${index + 1}${position + 1}`.padEnd(24, 'A'), target, name))).join('\n');
  const template = `// !$*UTF8*$!\n{\nobjects = {\n/* Begin PBXBuildFile section */\n/* End PBXBuildFile section */\n/* Begin PBXFileReference section */\n/* End PBXFileReference section */\n/* Begin PBXGroup section */\n\t\tAAAAAAAAAAAAAAAAAAAAAAAA /* Resources */ = {\n\t\t\tisa = PBXGroup;\n\t\t\tchildren = (\n\t\t\t\tBBBBBBBBBBBBBBBBBBBBBBBB /* Main.html */,\n\t\t\t);\n\t\t\tpath = Resources;\n\t\t};\n\t\tCCCCCCCCCCCCCCCCCCCCCCCC /* ${config.appName} Extension */ = {\n\t\t\tisa = PBXGroup;\n\t\t\tchildren = (\n\t\t\t\tDDDDDDDDDDDDDDDDDDDDDDDD /* manifest.json */,\n\t\t\t);\n\t\t\tpath = "${config.appName} Extension";\n\t\t};\n/* End PBXGroup section */\n/* Begin PBXResourcesBuildPhase section */\n\t\tEEEEEEEEEEEEEEEEEEEEEEEE /* Resources */ = {\n\t\t\tisa = PBXResourcesBuildPhase;\n\t\t\tfiles = (\n\t\t\t\tFFFFFFFFFFFFFFFFFFFFFFFF /* Main.html in Resources */,\n\t\t\t);\n\t\t};\n\t\t111111111111111111111111 /* Resources */ = {\n\t\t\tisa = PBXResourcesBuildPhase;\n\t\t\tfiles = (\n\t\t\t\t222222222222222222222222 /* manifest.json in Resources */,\n\t\t\t);\n\t\t};\n/* End PBXResourcesBuildPhase section */\n${configurations}\n};\n}`;
  const bin = path.join(root, 'bin');
  await fs.mkdir(bin);
  await fs.writeFile(path.join(root, 'template.pbxproj'), template);
  await fs.writeFile(path.join(bin, 'xcrun'), `#!/usr/bin/env node
import fs from 'node:fs'; import path from 'node:path';
const commandArguments = process.argv.slice(2);
const generated = path.join(commandArguments[commandArguments.indexOf('--project-location') + 1], commandArguments[commandArguments.indexOf('--app-name') + 1]);
fs.mkdirSync(path.join(generated, commandArguments[commandArguments.indexOf('--app-name') + 1] + '.xcodeproj'), { recursive: true });
const host = path.join(generated, commandArguments[commandArguments.indexOf('--app-name') + 1]);
fs.mkdirSync(host, { recursive: true });
fs.writeFileSync(path.join(host, 'Info.plist'), '<plist version="1.0"><dict><key>UIApplicationSceneManifest</key><dict><key>UISceneConfigurations</key><dict><key>UIWindowSceneSessionRoleApplication</key><array><dict><key>UISceneDelegateClassName</key><string>$(PRODUCT_MODULE_NAME).SceneDelegate</string><key>UISceneStoryboardFile</key><string>Main</string></dict></array></dict></dict></dict></plist>');
fs.copyFileSync(${JSON.stringify(path.join(root, 'template.pbxproj'))}, path.join(generated, commandArguments[commandArguments.indexOf('--app-name') + 1] + '.xcodeproj/project.pbxproj'));
fs.cpSync(commandArguments[1], path.join(generated, commandArguments[commandArguments.indexOf('--app-name') + 1] + ' Extension/Resources'), { recursive: true });
`, { mode: 0o755 });
  const original = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${original}`;
  const prepared = path.join(root, 'prepared');
  try {
    const { preparePublicRelease } = await import(`${path.join(root, 'scripts/release/release.mjs')}?fixture=${path.basename(root)}`);
    await preparePublicRelease({ repositoryRoot: root, outputDir: prepared });
  } finally { process.env.PATH = original; }
  const signing = path.join(root, 'archive-signing.json');
  await fs.writeFile(signing, JSON.stringify({ teamId: config.teamId, certificateSha1: certificate,
    provisioningProfiles: { [config.bundleId]: appProfile, [`${config.bundleId}.Extension`]: extensionProfile } }));
  return { root, config, prepared, signing };
}

function archiveRunner(prepared, config, calls) {
  return async (command, args, options) => {
    calls.push({ command, args, options });
    if (command === 'xcodebuild' && args.includes('-showBuildSettings')) {
      const section = (target) => `Build settings for action build and target ${target}:\n    CONFIGURATION = Release\n    SWIFT_OPTIMIZATION_LEVEL = -O\n    SWIFT_ACTIVE_COMPILATION_CONDITIONS = $(inherited) IFAKERX_HME_PUBLIC\n`;
      return { code: 0, stdout: `${section(config.appName)}${section(`${config.appName} Extension`)}` };
    }
    if (command === 'xcodebuild') {
      const report = JSON.parse(await fs.readFile(path.join(prepared, 'report.json'), 'utf8'));
      const app = path.join(args[args.indexOf('-archivePath') + 1], `Products/Applications/${config.appName}.app`);
      const host = path.join(prepared, report.projectRelativeDir, config.appName, 'Resources');
      const extension = path.join(app, `PlugIns/${config.appName} Extension.appex`);
      await fs.mkdir(path.join(app, 'Base.lproj'), { recursive: true });
      for (const file of ['Base.lproj/Main.html', 'Style.css']) await fs.copyFile(path.join(host, file), path.join(app, file));
      for (const language of ['en', 'ja']) await fs.cp(path.join(host, `${language}.lproj`), path.join(app, `${language}.lproj`), { recursive: true });
      await fs.cp(path.join(prepared, 'extension'), extension, { recursive: true });
      for (const directory of [app, extension]) {
        await fs.writeFile(path.join(directory, 'Info.plist'), '{}');
        await fs.copyFile(path.join(prepared, '..', 'release/PrivacyInfo.xcprivacy'), path.join(directory, 'PrivacyInfo.xcprivacy'));
        await fs.writeFile(path.join(directory, 'embedded.mobileprovision'), 'profile');
      }
      await fs.writeFile(path.join(app, config.appName), 'hme-setup-address hme-selected-address');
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

test('public archive signing pins a copied project, leaves frozen prepared untouched and reports pins', async context => {
  const { root, config, prepared, signing } = await publicFixture(context);
  const report = JSON.parse(await fs.readFile(path.join(prepared, 'report.json'), 'utf8'));
  const frozen = path.join(prepared, report.projectRelativeDir);
  const before = await fingerprint(frozen);
  const pbxBefore = await fs.readFile(path.join(frozen, `${config.appName}.xcodeproj/project.pbxproj`), 'utf8');
  const calls = [];
  const runner = archiveRunner(prepared, config, calls);
  const { archiveRelease: isolatedArchive } = await import(`${path.join(root, 'scripts/release/release.mjs')}?archive=${path.basename(root)}`);
  const output = path.join(root, 'archived');
  const result = await isolatedArchive({ preparedDir: prepared, outputDir: output, signingPath: signing, artifactFlavor: 'public-hme', repositoryRoot: root,
    run: async (command, args, options) => {
      if (command === 'xcodebuild' && args.includes('archive')) {
        assert.ok(args[args.indexOf('-project') + 1].startsWith(path.join(output, 'project')));
      }
      return runner(command, args, options);
    } });
  assert.deepEqual(await fingerprint(frozen), before);
  assert.equal(await fs.readFile(path.join(frozen, `${config.appName}.xcodeproj/project.pbxproj`), 'utf8'), pbxBefore);
  const copied = path.join(output, 'project');
  const pbx = await fs.readFile(path.join(copied, `${config.appName}.xcodeproj/project.pbxproj`), 'utf8');
  assert.equal((pbx.match(/CODE_SIGN_STYLE = Manual;/g) || []).length, 4);
  assert.equal(pbx.includes('CODE_SIGN_STYLE = Automatic;'), false);
  assert.equal((pbx.match(new RegExp(`PROVISIONING_PROFILE_SPECIFIER = "${appProfile}"`, 'g')) || []).length, 2);
  assert.equal((pbx.match(new RegExp(`PROVISIONING_PROFILE_SPECIFIER = "${extensionProfile}"`, 'g')) || []).length, 2);
  const archiveCall = calls.find(call => call.args.includes('archive'));
  assert.ok(archiveCall.args.every(argument => !argument.startsWith('CODE_SIGN_STYLE=')));
  assert.ok(archiveCall.args.includes(`DEVELOPMENT_TEAM=${config.teamId}`));
  assert.ok(archiveCall.args.includes('SWIFT_OPTIMIZATION_LEVEL=-O'));
  assert.equal(archiveCall.args[archiveCall.args.indexOf('-configuration') + 1], 'Release');
  assert.equal(archiveCall.options.cwd, copied);
  assert.ok(calls.filter(call => call.command === 'xcodebuild').every(call => call.args[call.args.indexOf('-project') + 1].startsWith(copied)));
  assert.deepEqual(result.archiveProjectFingerprint, await fingerprint(copied));
  assert.notDeepEqual(result.archiveProjectFingerprint, before);
  assert.deepEqual(result.archiveSigning.profiles, { [config.bundleId]: appProfile, [`${config.bundleId}.Extension`]: extensionProfile });
  assert.equal(result.archiveSigning.certificateSha1, certificate);
  assert.deepEqual(result.projectFingerprint, before);
  assert.equal(result.publicPreparedDir, prepared);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(output, 'report.json'), 'utf8')).archiveSigning, result.archiveSigning);
});

test('public archive without signing keeps the Automatic default; invalid or standard signing is rejected before commands', async context => {
  const { root, config, prepared, signing } = await publicFixture(context);
  const { archiveRelease: isolatedArchive } = await import(`${path.join(root, 'scripts/release/release.mjs')}?default=${path.basename(root)}`);
  const report = JSON.parse(await fs.readFile(path.join(prepared, 'report.json'), 'utf8'));
  const calls = [];
  const result = await isolatedArchive({ preparedDir: prepared, outputDir: path.join(root, 'default'), artifactFlavor: 'public-hme', repositoryRoot: root, run: archiveRunner(prepared, config, calls) });
  assert.ok(calls.find(call => call.args.includes('archive')).args.includes('CODE_SIGN_STYLE=Automatic'));
  assert.equal(result.archiveSigning, undefined);
  await assert.rejects(fs.access(path.join(root, 'default/project')));

  const good = JSON.parse(await fs.readFile(signing, 'utf8'));
  const bad = [{ ...good, teamId: 'AAAAAAAAAA' }, { ...good, certificateSha1: 'xyz' }, { ...good, extra: 1 },
    { ...good, provisioningProfiles: { [config.bundleId]: appProfile } },
    { ...good, provisioningProfiles: { [config.bundleId]: appProfile, [`${config.bundleId}.Extension`]: 'not-a-uuid' } }];
  const rejectedCalls = [];
  for (const [index, document] of bad.entries()) {
    const file = path.join(root, `bad-${index}.json`);
    await fs.writeFile(file, JSON.stringify(document));
    await assert.rejects(isolatedArchive({ preparedDir: prepared, outputDir: path.join(root, `rejected-${index}`), signingPath: file, artifactFlavor: 'public-hme', repositoryRoot: root, run: archiveRunner(prepared, config, rejectedCalls) }), /signing file/);
    await assert.rejects(fs.access(path.join(root, `rejected-${index}`)));
  }
  await assert.rejects(isolatedArchive({ preparedDir: prepared, outputDir: path.join(root, 'rejected-missing'), signingPath: path.join(root, 'missing.json'), artifactFlavor: 'public-hme', repositoryRoot: root, run: archiveRunner(prepared, config, rejectedCalls) }), /signing file/);
  await assert.rejects(isolatedArchive({ preparedDir: prepared, outputDir: path.join(root, 'rejected-standard'), signingPath: signing, artifactFlavor: 'standard', run: archiveRunner(prepared, config, rejectedCalls) }), /only accepted for public/);
  assert.deepEqual(rejectedCalls, []);
  await assert.rejects(fs.access(path.join(root, 'rejected-standard')));
});
