import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import * as flavor from '../scripts/release/artifact-flavor.mjs';
import { projectFingerprint } from '../scripts/release/checked-in-project.mjs';
import { fingerprint } from '../scripts/release/preflight.mjs';
import { config, copyProjectInputs, edit, settingOf } from './helpers/checked-in-project.js';

const development = await import('../scripts/release/development.mjs');
const device = '00008100-0000000000000000';
const certificate = 'e610317b894db8584e669d703ed8a9fab395c693';
const profile = '11111111-2222-4333-8444-555555555555';
const hmeFiles = ['en.lproj/ExperimentalHme.strings', 'ja.lproj/ExperimentalHme.strings'];
const standardFiles = ['en.lproj/Localizable.strings', 'ja.lproj/Localizable.strings'];

test('validateArtifactFlavor rejects missing unknown and disallowed values', () => {
  const report = (artifactFlavor, reportSchemaVersion = 2) => ({ reportSchemaVersion, artifactFlavor });
  assert.equal(flavor.validateArtifactFlavor(report('standard'), ['standard']), 'standard');
  assert.equal(flavor.validateArtifactFlavor(report('debug-hme'), ['standard', 'debug-hme']), 'debug-hme');
  assert.throws(() => flavor.validateArtifactFlavor(report('debug-hme'), ['standard']), /not permitted/);
  assert.throws(() => flavor.validateArtifactFlavor(report(undefined), ['standard']), /flavor/);
  assert.throws(() => flavor.validateArtifactFlavor(report('release'), ['standard', 'debug-hme']), /flavor/);
  assert.throws(() => flavor.validateArtifactFlavor(report('__proto__'), ['standard']), /flavor/);
  assert.throws(() => flavor.validateArtifactFlavor(report('standard', 1), ['standard']), /schema/);
  assert.throws(() => flavor.validateArtifactFlavor(report('standard', '2'), ['standard']), /schema/);
  assert.throws(() => flavor.validateArtifactFlavor(null, ['standard']), /report/i);
  assert.throws(() => flavor.validateArtifactFlavor(report('standard'), []), /allowed/);
  assert.throws(() => flavor.validateArtifactFlavor(report('standard'), ['other']), /allowed/);
});

test('flavor helpers expose only fixed locale sets and compilation flags', () => {
  assert.deepEqual(flavor.hostLocaleFilesFor('standard'), standardFiles);
  assert.deepEqual(flavor.hostLocaleFilesFor('debug-hme'), [...standardFiles, ...hmeFiles]);
  for (const [name, configuration, conditions] of [['standard', 'Debug', ''], ['standard', 'Release', ''], ['debug-hme', 'Debug', 'DEBUG IFAKERX_HME_EXPERIMENT'],
    ['public-hme', 'Debug', 'DEBUG IFAKERX_HME_PUBLIC'], ['public-hme', 'Release', 'IFAKERX_HME_PUBLIC']]) {
    assert.deepEqual(flavor.hmeCompilationArguments(name, configuration), [`IFAKERX_ARTIFACT_FLAVOR=${name}`, `IFAKERX_FLAVOR_CONDITIONS=${conditions}`]);
  }
  assert.throws(() => flavor.hostLocaleFilesFor('x'), /flavor/);
  assert.throws(() => flavor.hmeCompilationArguments(undefined), /flavor/);
  assert.deepEqual(flavor.findExperimentMarkers(Buffer.from('plain standard bytes')), []);
  assert.deepEqual(flavor.findExperimentMarkers(Buffer.from('x ifakerx-hme y www.icloud.com')).sort(), ['ifakerx-hme', 'www.icloud.com']);
});

test('build settings and compile log checks demand the flag on both native targets only for debug-hme', () => {
  const section = (target, conditions) => `Build settings for action build and target ${target}:\n    SWIFT_ACTIVE_COMPILATION_CONDITIONS = ${conditions}\n`;
  const experimental = `${section('iFakerXBeta', 'DEBUG IFAKERX_HME_EXPERIMENT')}\n${section('iFakerXBeta Extension', 'DEBUG IFAKERX_HME_EXPERIMENT')}`;
  assert.equal(flavor.validateBuildSettingsOutput(experimental, { appName: 'iFakerXBeta', flavor: 'debug-hme' }), true);
  const quoted = `${section('iFakerXBeta', 'DEBUG IFAKERX_HME_EXPERIMENT')}${section('"iFakerXBeta Extension"', 'DEBUG IFAKERX_HME_EXPERIMENT')}${section('iFakerXBeta', 'DEBUG IFAKERX_HME_EXPERIMENT')}`;
  assert.equal(flavor.validateBuildSettingsOutput(quoted, { appName: 'iFakerXBeta', flavor: 'debug-hme' }), true);
  assert.throws(() => flavor.validateBuildSettingsOutput(`${quoted}${section('iFakerXBeta', 'DEBUG')}`, { appName: 'iFakerXBeta', flavor: 'debug-hme' }), /compilation conditions/);
  assert.throws(() => flavor.validateBuildSettingsOutput(`${section('iFakerXBeta', 'DEBUG IFAKERX_HME_EXPERIMENT')}\n${section('iFakerXBeta Extension', 'DEBUG')}`, { appName: 'iFakerXBeta', flavor: 'debug-hme' }), /Extension/);
  assert.throws(() => flavor.validateBuildSettingsOutput(section('iFakerXBeta', 'DEBUG IFAKERX_HME_EXPERIMENT'), { appName: 'iFakerXBeta', flavor: 'debug-hme' }), /exactly/);
  assert.throws(() => flavor.validateBuildSettingsOutput(experimental, { appName: 'iFakerXBeta', flavor: 'standard' }), /standard/);
  assert.throws(() => flavor.validateBuildSettingsOutput(experimental, { appName: 'iFakerXBeta', flavor: 'x' }), /flavor/);
  const compile = (module) => `swiftc -module-name ${module} -D DEBUG -D IFAKERX_HME_EXPERIMENT a.swift`;
  const modules = flavor.compileModulesFor('iFakerXBeta');
  assert.equal(flavor.validateCompileLog(`${compile('iFakerXBeta')}\n${compile('iFakerXBeta_Extension')}`, 'debug-hme', modules), true);
  for (const module of ['iFakerXBeta', 'iFakerXBeta_Extension']) assert.throws(() => flavor.validateCompileLog(`${compile(module)}\n${compile(module)}`, 'debug-hme', modules), /flag/);
  assert.throws(() => flavor.validateCompileLog(compile('iFakerXBeta'), 'debug-hme', modules), /flag/);
  assert.throws(() => flavor.validateCompileLog('swiftc -D DEBUG a.swift', 'debug-hme', modules), /flag/);
  assert.throws(() => flavor.validateCompileLog('swiftc -D IFAKERX_HME_EXPERIMENT a.swift', 'standard'), /standard/);
  assert.equal(flavor.validateCompileLog('swiftc -D DEBUG a.swift', 'standard'), true);
});

async function preparedFixture(context, flavorValue = 'standard', overrides = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ifakerx-hme-build-'));
  context.after(() => fs.rm(root, { recursive: true, force: true }));
  const repositoryRoot = path.join(root, 'repository'), extension = path.join(root, 'prepared/extension');
  await copyProjectInputs(repositoryRoot);
  await fs.mkdir(extension, { recursive: true });
  await fs.writeFile(path.join(extension, 'inline.js'), 'staged');
  const report = { reportSchemaVersion: 2, artifactFlavor: flavorValue, phase: 'prepared', upload: 'not-run', config, resources: await fingerprint(extension),
    hostLocalizations: Object.fromEntries((flavorValue === 'debug-hme' ? [...standardFiles, ...hmeFiles] : standardFiles).map((name) => [name, { k: 'v' }])),
    projectFingerprint: await projectFingerprint(repositoryRoot), ...overrides };
  await fs.writeFile(path.join(root, 'prepared/report.json'), JSON.stringify(report));
  const signing = path.join(root, 'signing.json');
  await fs.writeFile(signing, JSON.stringify({ teamId: config.teamId, certificateSha1: certificate, provisioningProfiles: { [config.bundleId]: profile, [`${config.bundleId}.Extension`]: profile } }));
  const build = (run, changes = {}) => development.buildDevelopment({ repositoryRoot, preparedDir: path.join(root, 'prepared'), outputDir: path.join(root, 'out'), signingPath: signing, deviceId: device, run, ...changes });
  return { root, repositoryRoot, prepared: path.join(root, 'prepared'), build };
}

function recorder(failBuild = true, settings) {
  const calls = [];
  const run = async (command, args) => {
    calls.push({ command, args });
    if (args.includes('-showBuildSettings') && settings) return { code: 0, stdout: settings };
    if (args.includes('build') && failBuild) return { code: 7, stdout: '', stderr: '' };
    return { code: 0, stdout: '', stderr: '' };
  };
  return { calls, run };
}

test('buildDevelopment rejects missing unknown and legacy report flavors before any command', async (context) => {
  for (const overrides of [{ artifactFlavor: undefined }, { artifactFlavor: 'debug-other' }, { artifactFlavor: 'release' }, { reportSchemaVersion: undefined }, { reportSchemaVersion: 1 }]) {
    const { root, build } = await preparedFixture(context, 'standard', overrides);
    const { calls, run } = recorder();
    await assert.rejects(build(run), /flavor|schema/i);
    assert.deepEqual(calls, []);
    await assert.rejects(fs.access(path.join(root, 'out')));
  }
});

test('buildDevelopment rejects a flavor that disagrees with the prepared localization set', async (context) => {
  for (const [flavorValue, mutate] of [['debug-hme', (names) => names.filter((name) => !name.includes('Experimental'))], ['standard', (names) => [...names, ...hmeFiles]]]) {
    const { prepared, build } = await preparedFixture(context, flavorValue);
    const report = JSON.parse(await fs.readFile(path.join(prepared, 'report.json'), 'utf8'));
    report.hostLocalizations = Object.fromEntries(mutate(Object.keys(report.hostLocalizations)).map((name) => [name, { k: 'v' }]));
    await fs.writeFile(path.join(prepared, 'report.json'), JSON.stringify(report));
    const { calls, run } = recorder();
    await assert.rejects(build(run), /localization set/);
    assert.deepEqual(calls, []);
  }
});

test('buildDevelopment builds only the prepared working tree and extension', async (context) => {
  for (const mutate of [({ repositoryRoot }) => edit(repositoryRoot, 'release/host/App/HostRootView.swift', 'HostRootView', 'OtherView'),
    ({ repositoryRoot }) => edit(repositoryRoot, 'iFakerX.xcodeproj/project.pbxproj', 'Automatic', 'Manual'),
    ({ prepared }) => fs.writeFile(path.join(prepared, 'extension/inline.js'), 'changed'),
    ({ prepared }) => fs.writeFile(path.join(prepared, 'extension/extra.js'), 'added')]) {
    const fixture = await preparedFixture(context);
    await mutate(fixture);
    const { calls, run } = recorder();
    await assert.rejects(fixture.build(run), /fingerprint changed/);
    assert.deepEqual(calls, []);
    await assert.rejects(fs.access(path.join(fixture.root, 'out')));
  }
  const { calls, run } = recorder();
  await assert.rejects((await preparedFixture(context)).build(run, { repositoryRoot: '' }), /source root/);
  assert.deepEqual(calls, []);
});

const signedArguments = ['IFAKERX_CODE_SIGN_STYLE=Manual', `IFAKERX_CODE_SIGN_IDENTITY=${certificate}`, `IFAKERX_APP_PROFILE_SPECIFIER=${profile}`, `IFAKERX_EXTENSION_PROFILE_SPECIFIER=${profile}`, 'ENABLE_DEBUG_DYLIB=NO'];

function assertBuildArguments(args, { repositoryRoot, prepared }, conditions, name) {
  assert.equal(args[args.indexOf('-project') + 1], path.join(repositoryRoot, 'iFakerX.xcodeproj'));
  assert.equal(args[args.indexOf('-scmProvider') + 1], 'system');
  assert.equal(settingOf(args, 'IFAKERX_ARTIFACT_FLAVOR'), name);
  assert.deepEqual(args.filter((argument) => argument.startsWith('IFAKERX_FLAVOR_CONDITIONS=')), [`IFAKERX_FLAVOR_CONDITIONS=${conditions}`]);
  assert.equal(settingOf(args, 'IFAKERX_EXTENSION_RESOURCES_DIR'), path.join(prepared, 'extension'));
  assert.deepEqual(args.slice(-signedArguments.length), signedArguments);
  assert.ok(args.every((argument) => !/^(?:SWIFT_ACTIVE_COMPILATION_CONDITIONS|CODE_SIGN|DEVELOPMENT_TEAM|PROVISIONING_PROFILE)/.test(argument)), 'package targets keep their own settings');
}

test('standard development build never passes the experimental compilation flag', async (context) => {
  const fixture = await preparedFixture(context, 'standard');
  const { calls, run } = recorder();
  await assert.rejects(fixture.build(run), /failed/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].args.some((argument) => /IFAKERX_HME|debug-hme|public-hme/.test(argument)), false);
  assert.equal(calls[0].args.includes('-showBuildSettings'), false);
  assert.ok(calls[0].args.includes('build'));
  assertBuildArguments(calls[0].args, fixture, '', 'standard');
});

test('debug-hme development build passes one flavor condition argument and verifies build settings first', async (context) => {
  const section = (target, conditions) => `Build settings for action build and target ${target}:\n    SWIFT_ACTIVE_COMPILATION_CONDITIONS = ${conditions}\n`;
  const good = `${section(config.appName, 'DEBUG IFAKERX_HME_EXPERIMENT')}${section(`${config.appName} Extension`, 'DEBUG IFAKERX_HME_EXPERIMENT')}`;
  const fixture = await preparedFixture(context, 'debug-hme');
  const first = recorder(true, good);
  await assert.rejects(fixture.build(first.run), /failed/);
  assert.equal(first.calls.length, 2);
  const [shown, built] = first.calls.map((call) => call.args);
  assert.ok(shown.includes('-showBuildSettings'));
  assert.deepEqual(shown.flatMap((argument, index) => argument === '-target' ? [shown[index + 1]] : []), [config.appName, `${config.appName} Extension`]);
  assert.equal(shown.includes('-scheme'), false);
  assert.equal(shown[shown.indexOf('-sdk') + 1], 'iphoneos');
  assert.ok(built.includes('build'));
  for (const args of [shown, built]) assertBuildArguments(args, fixture, 'DEBUG IFAKERX_HME_EXPERIMENT', 'debug-hme');
  const bad = recorder(true, `${section(config.appName, 'DEBUG IFAKERX_HME_EXPERIMENT')}${section(`${config.appName} Extension`, 'DEBUG')}`);
  await assert.rejects((await preparedFixture(context, 'debug-hme')).build(bad.run), /compilation conditions/);
  assert.equal(bad.calls.length, 1);
});

test('installDevelopment rejects missing unknown and disallowed flavors before validation or install', async (context) => {
  for (const overrides of [{ artifactFlavor: undefined }, { artifactFlavor: 'other' }, { reportSchemaVersion: 1 }]) {
    const { root } = await preparedFixture(context, 'standard');
    const build = path.join(root, 'build');
    await fs.mkdir(build);
    await fs.writeFile(path.join(build, 'report.json'), JSON.stringify({ reportSchemaVersion: 2, artifactFlavor: 'standard', phase: 'development-verified', installed: false, upload: 'not-run', appPath: '/nonexistent', deviceId: device, config, signing: {}, ...overrides }));
    const { calls, run } = recorder(false);
    await assert.rejects(development.installDevelopment({ buildDir: build, run }), /flavor|schema/i);
    assert.deepEqual(calls, []);
  }
});
