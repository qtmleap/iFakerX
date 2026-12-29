import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fingerprint, sha256 } from './release/preflight.mjs';
import { projectFingerprint } from './release/checked-in-project.mjs';
import { validateNativeBundle } from './release/release-bundle.mjs';
import { validateKeyboardResources, KEYBOARD_PRIVACY_SHA256 } from './release/keyboard-contract.mjs';
import { runCommand } from './release/release-io.mjs';
import { assembleHostSource } from './release/host-assembly.mjs';
import { readHostLocalizations } from './release/release-stage.mjs';
import { copyFromRepository, edit, settingOf } from '../tests/helpers/checked-in-project.js';
import * as contract from './release/keyboard-contract.mjs';

const builder = await import('./release/keyboard-development.mjs').catch(() => ({}));
const composition = await import('./release/keyboard-composition.mjs').catch(() => ({}));
const bundle = await import('./release/keyboard-bundle.mjs').catch(() => ({}));
const root = path.resolve(import.meta.dirname, '..');
const config = { appName: 'iFakerX', displayName: 'iFakerX', bundleId: 'jp.qleap.ifakerx', teamId: '5Q94QJ7G98',
  version: '0.1.0', build: '15', minimumOS: '17.0', scope: 'permission-scoped-https', usesNonExemptEncryption: null };
const deviceId = '00008100-0000000000000000';
const profile = '11111111-2222-4333-8444-555555555555';
const certificate = 'e610317b894db8584e669d703ed8a9fab395c693';
const signing = () => ({ teamId: config.teamId, certificateSha1: certificate,
  provisioningProfiles: Object.fromEntries(['', '.Extension', '.Keyboard'].map(suffix => [config.bundleId + suffix, profile])) });

let resolvedRuby;
const ruby = () => resolvedRuby ??= builder.resolveKeyboardRuby();
const runRuby = (args, options) => execFileSync(ruby().command, [...ruby().args, ...args], options);

async function temporary(context) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ifakerx-keyboard-packaging-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

test('keyboard build accepts only explicit prepared debug-hme without an existing keyboard', async context => {
  assert.equal(typeof builder.buildKeyboardDevelopment, 'function');
  const directory = await temporary(context);
  for (const [index, changes] of [{ artifactFlavor: 'standard' }, { artifactFlavor: 'public-hme' },
    { phase: 'development-verified' }, { keyboard: {} }].entries()) {
    const preparedDir = path.join(directory, String(index));
    await fs.mkdir(preparedDir);
    await fs.writeFile(path.join(preparedDir, 'report.json'), JSON.stringify({ reportSchemaVersion: 2, artifactFlavor: 'debug-hme',
      phase: 'prepared', upload: 'not-run', config, ...changes }));
    await assert.rejects(builder.buildKeyboardDevelopment({ preparedDir, outputDir: path.join(preparedDir, 'out'),
      signingPath: '/unused', deviceId, run: () => { throw new Error('Unexpected command'); } }), /flavor|prepared|keyboard/i);
    await assert.rejects(fs.access(path.join(preparedDir, 'out')));
  }
});

test('Ruby resolution honours IFAKERX_RUBY and refuses a broken override or a missing gem', async context => {
  assert.equal(typeof builder.resolveKeyboardRuby, 'function');
  const wrapper = path.join(await temporary(context), 'ruby');
  const target = [ruby().command, ...ruby().args].map(value => `'${value}'`).join(' ');
  await fs.writeFile(wrapper, `#!/bin/sh\nexec ${target} "$@"\n`, { mode: 0o755 });
  assert.deepEqual(builder.resolveKeyboardRuby({ ...process.env, IFAKERX_RUBY: wrapper }), { command: wrapper, args: [] });
  assert.throws(() => builder.resolveKeyboardRuby({ ...process.env, IFAKERX_RUBY: '/nonexistent/ruby' }), /IFAKERX_RUBY/);
  assert.throws(() => builder.resolveKeyboardRuby({ PATH: '/nonexistent' }), /xcodeproj/);
});

test('keyboard signing requires exactly main Safari and keyboard profiles', async context => {
  assert.equal(typeof builder.readKeyboardSigning, 'function');
  const directory = await temporary(context);
  const filename = path.join(directory, 'signing.json');
  await fs.writeFile(filename, JSON.stringify(signing()));
  const accepted = await builder.readKeyboardSigning(filename, config);
  assert.equal(accepted.profiles[config.bundleId + '.Keyboard'], profile);
  for (const mutate of [value => delete value.provisioningProfiles[config.bundleId + '.Keyboard'],
    value => { value.provisioningProfiles['jp.qleap.extra'] = profile; },
    value => { value.provisioningProfiles[config.bundleId + '.Keyboard'] = 'bad'; },
    value => { value.teamId = 'OTHERTEAM0'; }]) {
    const value = signing(); mutate(value);
    await fs.writeFile(filename, JSON.stringify(value));
    await assert.rejects(builder.readKeyboardSigning(filename, config), /signing/);
  }
});

test('host composition adds both routes once after HME and rejects baseline or repeated composition', async () => {
  assert.equal(typeof composition.composeKeyboardHostSource, 'function');
  const source = await assembleHostSource({ repositoryRoot: root, target: 'app', artifactFlavor: 'debug-hme' });
  const baseline = source.replace('Section { HmeSettingsLink(model: hmeModel, split: split) }', '');
  assert.notEqual(baseline, source);
  const result = await composition.composeKeyboardHostSource({ source, repositoryRoot: root });
  assert.equal(result.split('Section { HostKeyboardSettingsLink(split: split) }').length - 1, 1);
  assert.equal(result.split('case .keyboard:').length - 1, 1);
  assert.equal(result.split('case .hme:').length - 1, 1);
  assert.match(result, /case hme\n    case keyboard/);
  assert.ok(result.includes(await fs.readFile(path.join(root, 'release/keyboard/HostKeyboardSettingsView.swift'), 'utf8')));
  await assert.rejects(composition.composeKeyboardHostSource({ source: baseline, repositoryRoot: root }), /anchor/);
  await assert.rejects(composition.composeKeyboardHostSource({ source: result, repositoryRoot: root }), /already|anchor/);
});

test('build settings require exactly the original HME pair and the pinned manual keyboard target', () => {
  assert.equal(typeof bundle.validateKeyboardBuildSettings, 'function');
  const section = target => `Build settings for action build and target ${target}:\n    SWIFT_ACTIVE_COMPILATION_CONDITIONS = DEBUG IFAKERX_HME_EXPERIMENT\n    PRODUCT_BUNDLE_IDENTIFIER = ${config.bundleId}${target === 'iFakerXKeyboard' ? '.Keyboard' : target.endsWith('Extension') ? '.Extension' : ''}\n    CODE_SIGN_STYLE = Manual\n    ENABLE_DEBUG_DYLIB = NO\n    APPLICATION_EXTENSION_API_ONLY = YES\n    IPHONEOS_DEPLOYMENT_TARGET = 17.0\n    PROVISIONING_PROFILE_SPECIFIER = ${profile}\n    CODE_SIGN_IDENTITY = ${certificate}\n    DEVELOPMENT_TEAM = ${config.teamId}\n`;
  const valid = [config.appName, config.appName + ' Extension', 'iFakerXKeyboard'].map(section).join('');
  const pins = { profiles: signing().provisioningProfiles, certificateSha1: certificate };
  assert.equal(bundle.validateKeyboardBuildSettings(valid, { config, signing: pins }), true);
  assert.equal(bundle.validateKeyboardBuildSettings(valid + section(config.appName), { config, signing: pins }), true);
  assert.throws(() => bundle.validateKeyboardBuildSettings(valid + section(config.appName).replace('CODE_SIGN_STYLE = Manual', 'CODE_SIGN_STYLE = Automatic'), { config, signing: pins }), /mismatch/i);
  assert.throws(() => bundle.validateKeyboardBuildSettings(valid + section('Unexpected'), { config, signing: pins }), /exactly/);
  assert.throws(() => bundle.validateKeyboardBuildSettings(valid.replace('PRODUCT_BUNDLE_IDENTIFIER = jp.qleap.ifakerx.Keyboard', 'PRODUCT_BUNDLE_IDENTIFIER = jp.qleap.other.Keyboard'), { config, signing: pins }), /keyboard/i);
  assert.throws(() => bundle.validateKeyboardBuildSettings(valid.replaceAll('DEBUG IFAKERX_HME_EXPERIMENT', 'DEBUG'), { config, signing: pins }), /compilation/);
});

test('install rejects changed final project or app before issuing any commands', async context => {
  assert.equal(typeof builder.installKeyboardDevelopment, 'function');
  const directory = await temporary(context);
  const project = path.join(directory, 'project');
  const appPath = path.join(directory, 'app');
  await fs.mkdir(project); await fs.mkdir(appPath);
  await fs.writeFile(path.join(project, 'source'), 'frozen');
  await fs.writeFile(path.join(appPath, 'binary'), 'frozen');
  const report = { reportSchemaVersion: 2, artifactFlavor: 'debug-hme', phase: 'keyboard-development-verified',
    config, installed: false, upload: 'not-run', appPath, deviceId, projectRelativeDir: 'project',
    finalProjectFingerprint: await fingerprint(project), finalBundleFingerprint: await fingerprint(appPath) };
  await fs.writeFile(path.join(directory, 'report.json'), JSON.stringify(report));
  const run = () => { throw new Error('Unexpected command'); };
  await fs.writeFile(path.join(project, 'source'), 'changed');
  await assert.rejects(builder.installKeyboardDevelopment({ buildDir: directory, run }), /fingerprint|changed/);
  await fs.writeFile(path.join(project, 'source'), 'frozen');
  await fs.writeFile(path.join(appPath, 'binary'), 'changed');
  await assert.rejects(builder.installKeyboardDevelopment({ buildDir: directory, run }), /fingerprint|changed/);
});

test('Ruby injection adds one target while preserving the signed pair and refuses reinjection', async context => {
  const directory = await temporary(context);
  const projectPath = path.join(directory, 'iFakerX.xcodeproj');
  const manifest = path.join(directory, 'injection.json');
  const pbxPath = path.join(projectPath, 'project.pbxproj');
  await copyFromRepository(directory, ['iFakerX.xcodeproj']);
  // Newer Xcode versions write this key, which the gem would drop.
  await edit(directory, 'iFakerX.xcodeproj/project.pbxproj', /dstSubfolderSpec = 13;/, 'dstSubfolder = PlugIns;');
  const rawCopies = `require 'xcodeproj'; require 'json'; raw=Xcodeproj::Plist.read_from_path(ARGV[0]); puts JSON.generate(raw.fetch('objects').select { |_identifier,value| value['isa']=='PBXCopyFilesBuildPhase' && value['name']=='Embed Foundation Extensions' })`;
  const inspect = `require 'xcodeproj'; require 'json'; project=Xcodeproj::Project.open(ARGV[0]); puts JSON.generate(project.targets.map { |target| [target.name,target.build_configurations.map(&:build_settings)] }.to_h)`;
  const readTargets = () => JSON.parse(runRuby(['-e', inspect, projectPath], { encoding: 'utf8' }));
  const originalCopies = JSON.parse(runRuby(['-e', rawCopies, pbxPath], { encoding: 'utf8' }));
  assert.deepEqual(Object.values(originalCopies).map(copy => copy.dstSubfolder), ['PlugIns']);
  const originalTargets = readTargets();
  await fs.writeFile(manifest, JSON.stringify({ config, signing: { certificateSha1: certificate, profiles: signing().provisioningProfiles } }));
  const script = path.join(root, 'scripts/release/keyboard-project.rb');
  const beforeInjection = await fs.readFile(pbxPath, 'utf8');
  for (const [changed, expected] of [[beforeInjection.replace('dstSubfolder = PlugIns;', 'dstSubfolder = Frameworks;'), /Unsupported original copy phase destination/],
    [beforeInjection.replace('dstSubfolder = PlugIns;', 'dstSubfolder = PlugIns;\n\t\t\tunexpectedFlag = YES;'), /Original copy phase has unsupported attributes/],
    [beforeInjection.replace('CODE_SIGN_STYLE = "$(IFAKERX_CODE_SIGN_STYLE)";', 'CODE_SIGN_STYLE = Automatic;'), /Original target signing must use the IFAKERX settings/],
    [beforeInjection.replace('CODE_SIGN_IDENTITY = "$(IFAKERX_CODE_SIGN_IDENTITY)";', 'CODE_SIGN_IDENTITY = "Apple Development";'), /Original target signing must use the IFAKERX settings/],
    [beforeInjection.replace('DEVELOPMENT_TEAM = "$(IFAKERX_DEVELOPMENT_TEAM)";', 'DEVELOPMENT_TEAM = 5Q94QJ7G98;'), /Original target signing must use the IFAKERX settings/],
    [beforeInjection.replaceAll('"$(IFAKERX_APP_PROFILE_SPECIFIER)"', '"$(IFAKERX_EXTENSION_PROFILE_SPECIFIER)"'), /Original target signing must use the IFAKERX settings/],
    [beforeInjection.replace('\t\t\tname = iFakerXUITests;', '\t\t\tname = Unexpected;'), /Expected exactly the original app Safari and UI test targets/]]) {
    assert.notEqual(changed, beforeInjection, String(expected));
    await fs.writeFile(pbxPath, changed);
    assert.throws(() => runRuby([script, directory, manifest], { stdio: 'pipe' }), expected);
    assert.equal(await fs.readFile(pbxPath, 'utf8'), changed);
  }
  await fs.writeFile(pbxPath, beforeInjection);
  const output = runRuby([script, directory, manifest], { encoding: 'utf8' });
  assert.equal(JSON.parse(output).target, 'iFakerXKeyboard');
  assert.deepEqual(JSON.parse(runRuby(['-e', rawCopies, pbxPath], { encoding: 'utf8' })), originalCopies);
  const { iFakerXKeyboard, ...targets } = readTargets();
  assert.deepEqual(targets, originalTargets);
  assert.deepEqual(Object.keys(targets).sort(), ['iFakerX', 'iFakerX Extension', 'iFakerXUITests']);
  assert.equal(iFakerXKeyboard.length, 2);
  for (const settings of iFakerXKeyboard) {
    assert.equal(settings.PRODUCT_BUNDLE_IDENTIFIER, 'jp.qleap.ifakerx.Keyboard');
    assert.deepEqual([settings.CODE_SIGN_STYLE, settings.CODE_SIGN_IDENTITY, settings.PROVISIONING_PROFILE_SPECIFIER], ['Manual', certificate, profile]);
    assert.equal(settings.IPHONEOS_DEPLOYMENT_TARGET, config.minimumOS);
  }
  assert.throws(() => runRuby([script, directory, manifest], { stdio: 'pipe' }), /Expected exactly the original|Existing keyboard group/);
});

test('keyboard cache path accepts one external absolute path and rejects project overlap including symlinks', async context => {
  assert.equal(typeof builder.resolveKeyboardDerivedDataDir, 'function');
  const directory = await temporary(context);
  const preparedProject = path.join(directory, 'prepared/project');
  const outputProject = path.join(directory, 'output/project');
  await fs.mkdir(preparedProject, { recursive: true });
  await fs.mkdir(outputProject, { recursive: true });
  const input = { preparedProject, outputProject, outputDir: path.dirname(outputProject) };
  assert.equal(await builder.resolveKeyboardDerivedDataDir({ ...input, derivedDataDir: path.join(directory, 'cache') }), path.join(directory, 'cache'));
  assert.equal(await builder.resolveKeyboardDerivedDataDir(input), path.join(directory, 'output/DerivedData'));
  for (const derivedDataDir of ['relative', preparedProject, path.join(preparedProject, 'cache'), outputProject, path.dirname(outputProject)]) {
    await assert.rejects(builder.resolveKeyboardDerivedDataDir({ ...input, derivedDataDir }), /absolute|overlap/);
  }
  await fs.symlink(preparedProject, path.join(directory, 'linked'));
  await assert.rejects(builder.resolveKeyboardDerivedDataDir({ ...input, derivedDataDir: path.join(directory, 'linked/cache') }), /overlap/);
});

async function bundleFixture(context) {
  const directory = await temporary(context);
  const appPath = path.join(directory, 'iFakerX.app');
  const keyboard = path.join(appPath, 'PlugIns/iFakerXKeyboard.appex');
  await fs.mkdir(path.join(appPath, 'PlugIns/iFakerX Extension.appex'), { recursive: true });
  const resources = {};
  const files = ['KeyboardData/names.json', 'KeyboardData/index.json', ...Array.from({ length: 47 }, (_, index) => `KeyboardData/data/addresses-${String(index + 1).padStart(2, '0')}.json`)];
  for (const filename of files) {
    const bytes = Buffer.from(JSON.stringify({ fixture: filename }));
    await fs.mkdir(path.dirname(path.join(keyboard, filename)), { recursive: true });
    await fs.writeFile(path.join(keyboard, filename), bytes);
    resources[filename] = sha256(bytes);
  }
  const privacy = await fs.readFile(path.join(root, 'release/PrivacyInfo.xcprivacy'));
  await fs.writeFile(path.join(keyboard, 'PrivacyInfo.xcprivacy'), privacy);
  resources['PrivacyInfo.xcprivacy'] = KEYBOARD_PRIVACY_SHA256;
  for (const filename of ['Info.plist', 'iFakerXKeyboard', 'embedded.mobileprovision', '_CodeSignature/CodeResources', 'en.lproj/Localizable.strings', 'ja.lproj/Localizable.strings']) {
    await fs.mkdir(path.dirname(path.join(keyboard, filename)), { recursive: true });
    await fs.writeFile(path.join(keyboard, filename), 'fixture');
  }
  const report = { reportSchemaVersion: 2, artifactFlavor: 'debug-hme', config, privacySha256: KEYBOARD_PRIVACY_SHA256,
    keyboard: { schemaVersion: 1, target: 'iFakerXKeyboard', bundleId: 'jp.qleap.ifakerx.Keyboard', resources,
      localizations: { 'en.lproj/Localizable.strings': { title: 'Keyboard' }, 'ja.lproj/Localizable.strings': { title: 'キーボード' } } } };
  const run = async (_command, args) => ({ code: 0, stdout: JSON.stringify(report.keyboard.localizations[path.basename(path.dirname(args.at(-1))) + '/Localizable.strings']) });
  return { appPath, keyboard, report, run };
}

test('keyboard resources require every exact data file hash and compiled localization with no extras', async context => {
  const input = await bundleFixture(context);
  assert.equal(await validateKeyboardResources(input), true);
  await fs.writeFile(path.join(input.keyboard, 'unexpected.txt'), 'extra');
  await assert.rejects(validateKeyboardResources(input), /Unexpected keyboard resource/);
  await fs.rm(path.join(input.keyboard, 'unexpected.txt'));
  await fs.symlink(path.join(input.keyboard, 'KeyboardData/names.json'), path.join(input.keyboard, 'linked.json'));
  await assert.rejects(validateKeyboardResources(input), /Symlink resource refused/);
  await fs.rm(path.join(input.keyboard, 'linked.json'));
  await fs.writeFile(path.join(input.keyboard, 'KeyboardData/names.json'), 'changed');
  await assert.rejects(validateKeyboardResources(input), /resource mismatch/);
  const different = await bundleFixture(context);
  await assert.rejects(validateKeyboardResources({ ...different, run: async () => ({ code: 0, stdout: '{"title":"wrong"}' }) }), /localization mismatch/);
  different.report.keyboard.resources['KeyboardData/extra.json'] = 'a'.repeat(64);
  await assert.rejects(validateKeyboardResources(different), /resource manifest/);
});

test('ordinary validation rejects keyboard and explicit opt-in still rejects an extra plugin', async context => {
  const input = await bundleFixture(context);
  await assert.rejects(validateNativeBundle({ ...input, development: true, keyboard: false }), /explicit/);
  await assert.rejects(validateNativeBundle({ ...input, keyboard: false }), /flavor|explicit/);
  await assert.rejects(validateNativeBundle({ ...input, development: true, keyboard: 'true' }), /Invalid keyboard opt-in/);
  await fs.mkdir(path.join(input.appPath, 'PlugIns/Unexpected.appex'));
  await assert.rejects(validateNativeBundle({ ...input, development: true, keyboard: true }), /Unexpected embedded extension/);
});

test('keyboard declaration and entitlements reject Full Access and unrequested capabilities', () => {
  assert.equal(typeof contract.validateKeyboardInfo, 'function');
  assert.equal(typeof contract.validateKeyboardEntitlements, 'function');
  const info = { CFBundlePackageType: 'XPC!', CFBundleExecutable: 'iFakerXKeyboard',
    NSExtension: { NSExtensionPointIdentifier: 'com.apple.keyboard-service', NSExtensionPrincipalClass: 'iFakerXKeyboard.KeyboardViewController',
      NSExtensionAttributes: { IsASCIICapable: true, PrefersRightToLeft: false, PrimaryLanguage: 'ja-JP', RequestsOpenAccess: false } } };
  assert.equal(contract.validateKeyboardInfo(info), true);
  for (const mutate of [value => { value.CFBundlePackageType = 'APPL'; }, value => { value.NSExtension.NSExtensionAttributes.RequestsOpenAccess = true; },
    value => { value.NSExtension.NSExtensionPrincipalClass = 'Wrong.Controller'; }, value => { value.NSExtension.NSExtensionAttributes.extra = true; }]) {
    const value = structuredClone(info); mutate(value);
    assert.throws(() => contract.validateKeyboardInfo(value), /declaration/);
  }
  const entitlements = { 'application-identifier': `${config.teamId}.jp.qleap.ifakerx.Keyboard`, 'com.apple.developer.team-identifier': config.teamId,
    'get-task-allow': true, 'com.apple.security.application-groups': ['group.jp.qleap.ifakerx'] };
  assert.equal(contract.validateKeyboardEntitlements(entitlements), true);
  assert.equal(contract.validateKeyboardEntitlements({ ...entitlements, 'keychain-access-groups': ['5Q94QJ7G98.*', 'com.apple.token'] }, { profile: true }), true);
  for (const [key, value] of [['com.apple.developer.authentication-services.autofill-credential-provider', true],
    ['com.apple.developer.associated-domains', ['webcredentials:example.com']], ['com.apple.developer.icloud-services', ['CloudKit']],
    ['keychain-access-groups', ['5Q94QJ7G98.unrequested']]]) {
    assert.throws(() => contract.validateKeyboardEntitlements({ ...entitlements, [key]: value }), /entitlement/);
    assert.throws(() => contract.validateKeyboardEntitlements({ ...entitlements, [key]: value }, { profile: true }), /entitlement/);
  }
});

test('the builder adds the keyboard to a copy of the project and leaves the repository alone', async context => {
  const directory = await temporary(context);
  const preparedDir = path.join(directory, 'prepared');
  const extensionDir = path.join(preparedDir, 'extension');
  await fs.mkdir(extensionDir, { recursive: true });
  await fs.writeFile(path.join(extensionDir, 'inline.js'), 'staged');
  const report = { reportSchemaVersion: 2, artifactFlavor: 'debug-hme', phase: 'prepared', upload: 'not-run', config, resources: await fingerprint(extensionDir),
    hostLocalizations: await readHostLocalizations(root, 'debug-hme'), privacySha256: KEYBOARD_PRIVACY_SHA256, projectFingerprint: await projectFingerprint(root) };
  await fs.writeFile(path.join(preparedDir, 'report.json'), JSON.stringify(report));
  const signingPath = path.join(directory, 'signing.json');
  await fs.writeFile(signingPath, JSON.stringify(signing()));
  const outputDir = path.join(directory, 'build');
  const derivedDataDir = path.join(directory, 'cache');
  let observedSettings = false;
  let observedBuild = false;
  const run = async (command, args, options) => {
    if (command === ruby().command) return runCommand(command, args, options);
    assert.equal(command, 'xcodebuild');
    assert.equal(args[args.indexOf('-project') + 1], path.join(outputDir, 'project/iFakerX.xcodeproj'));
    assert.equal(args[args.indexOf('-scmProvider') + 1], 'system');
    assert.deepEqual(['IFAKERX_ARTIFACT_FLAVOR', 'IFAKERX_FLAVOR_CONDITIONS', 'IFAKERX_EXTENSION_RESOURCES_DIR', 'IFAKERX_CODE_SIGN_STYLE', 'IFAKERX_CODE_SIGN_IDENTITY', 'IFAKERX_APP_PROFILE_SPECIFIER', 'IFAKERX_EXTENSION_PROFILE_SPECIFIER'].map(name => settingOf(args, name)),
      ['debug-hme', 'DEBUG IFAKERX_HME_EXPERIMENT', extensionDir, 'Manual', certificate, profile, profile]);
    if (args.includes('-showBuildSettings')) {
      observedSettings = true;
      const section = target => `Build settings for action build and target ${target}:\n    SWIFT_ACTIVE_COMPILATION_CONDITIONS = DEBUG IFAKERX_HME_EXPERIMENT\n    PRODUCT_BUNDLE_IDENTIFIER = ${config.bundleId}${target === 'iFakerXKeyboard' ? '.Keyboard' : target.endsWith('Extension') ? '.Extension' : ''}\n    CODE_SIGN_STYLE = Manual\n    ENABLE_DEBUG_DYLIB = NO\n    APPLICATION_EXTENSION_API_ONLY = YES\n    IPHONEOS_DEPLOYMENT_TARGET = 17.0\n    PROVISIONING_PROFILE_SPECIFIER = ${profile}\n    CODE_SIGN_IDENTITY = ${certificate}\n    DEVELOPMENT_TEAM = ${config.teamId}\n`;
      return { code: 0, stdout: [config.appName, config.appName + ' Extension', 'iFakerXKeyboard'].map(section).join('') };
    }
    assert.equal(args[args.indexOf('-derivedDataPath') + 1], derivedDataDir);
    assert.ok(args.includes('build'));
    observedBuild = true;
    return { code: 19 };
  };
  await assert.rejects(builder.buildKeyboardDevelopment({ preparedDir, outputDir, signingPath, deviceId, derivedDataDir, run }), /exit code 19/);
  assert.equal(observedSettings, true);
  assert.equal(observedBuild, true);
  const staged = JSON.parse(await fs.readFile(path.join(outputDir, 'report.json'), 'utf8'));
  assert.equal(staged.phase, 'keyboard-development-prepared');
  assert.equal(staged.derivedDataDir, derivedDataDir);
  assert.equal(Object.keys(staged.keyboard.resources).length, 50);
  assert.ok(staged.hostLocalizations['en.lproj/ExperimentalHme.strings']['keyboard-title']);
  assert.deepEqual(await projectFingerprint(root), report.projectFingerprint);
  assert.deepEqual(await fingerprint(extensionDir), report.resources);
  for (const [name, text] of [['HostRootView', 'HostKeyboardSettingsLink(split: split)'], ['HostModels', 'case keyboard']]) {
    assert.ok((await fs.readFile(path.join(outputDir, `project/release/host/App/${name}.swift`), 'utf8')).includes(text), name);
    assert.equal((await fs.readFile(path.join(root, `release/host/App/${name}.swift`), 'utf8')).includes(text), false, name);
  }
  assert.deepEqual(await fingerprint(path.join(outputDir, 'project')), staged.finalProjectFingerprint);
});
