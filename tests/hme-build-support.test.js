import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import * as flavor from '../scripts/release/artifact-flavor.mjs';
import { patchHmeProject } from '../experimental/hme/project.mjs';
import { patchProject } from '../scripts/release/project.mjs';
import { fingerprint } from '../scripts/release/preflight.mjs';

const development = await import('../scripts/release/development.mjs');
const config = { appName: 'iFakerXBeta', displayName: 'iFakerX Beta', bundleId: 'jp.ifakerx.probe', teamId: '5Q94QJ7G98', version: '0.1.0', build: '1', minimumOS: '16.4', scope: 'permission-scoped-https', usesNonExemptEncryption: null };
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
  assert.deepEqual(flavor.hmeCompilationArguments('standard'), []);
  assert.deepEqual(flavor.hmeCompilationArguments('debug-hme'), ['SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) DEBUG IFAKERX_HME_EXPERIMENT']);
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

function projectTemplate() {
  const configuration = (identifier, target, name) => `\t\t${identifier} /* ${name} configuration for ${target} */ = {\n\t\t\tisa = XCBuildConfiguration;\n\t\t\tbuildSettings = {\n\t\t\t\tIPHONEOS_DEPLOYMENT_TARGET = 27.0;\n${target.startsWith('PBXNativeTarget') ? `\t\t\t\tCODE_SIGN_STYLE = Automatic;\n\t\t\t\tCURRENT_PROJECT_VERSION = 1;\n\t\t\t\tMARKETING_VERSION = 1.0;\n\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = ${target.includes('Extension') ? 'com.example.old.Extension' : 'com.example.WRONG'};\n\t\t\t\tINFOPLIST_KEY_CFBundleDisplayName = Old;\n` : ''}${target.startsWith('PBXNativeTarget') && !target.includes('Extension') ? `\t\t\t\tINFOPLIST_KEY_UISupportedInterfaceOrientations_iPhone = "UIInterfaceOrientationPortrait UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight";\n\t\t\t\tINFOPLIST_KEY_UISupportedInterfaceOrientations_iPad = "UIInterfaceOrientationPortrait UIInterfaceOrientationPortraitUpsideDown UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight";\n` : ''}\t\t\t};\n\t\t\tname = ${name};\n\t\t};`;
  const configurations = 'developmentRegion = en;\nknownRegions = (en, Base);\n' + ['PBXProject "iFakerXBeta"', 'PBXNativeTarget "iFakerXBeta Extension"', 'PBXNativeTarget "iFakerXBeta"']
    .flatMap((target, index) => ['Debug', 'Release'].map((name, position) => configuration(`${index + 1}${position + 1}`.padEnd(24, 'A'), target, name))).join('\n');
  return `// !$*UTF8*$!\n{\nobjects = {\n/* Begin PBXBuildFile section */\n/* End PBXBuildFile section */\n/* Begin PBXFileReference section */\n/* End PBXFileReference section */\n/* Begin PBXGroup section */\n\t\tAAAAAAAAAAAAAAAAAAAAAAAA /* Resources */ = {\n\t\t\tisa = PBXGroup;\n\t\t\tchildren = (\n\t\t\t\tBBBBBBBBBBBBBBBBBBBBBBBB /* Main.html */,\n\t\t\t);\n\t\t\tpath = Resources;\n\t\t};\n\t\tCCCCCCCCCCCCCCCCCCCCCCCC /* iFakerXBeta Extension */ = {\n\t\t\tisa = PBXGroup;\n\t\t\tchildren = (\n\t\t\t\tDDDDDDDDDDDDDDDDDDDDDDDD /* manifest.json */,\n\t\t\t);\n\t\t\tpath = "iFakerXBeta Extension";\n\t\t};\n/* End PBXGroup section */\n/* Begin PBXResourcesBuildPhase section */\n\t\tEEEEEEEEEEEEEEEEEEEEEEEE /* Resources */ = {\n\t\t\tisa = PBXResourcesBuildPhase;\n\t\t\tfiles = (\n\t\t\t\tFFFFFFFFFFFFFFFFFFFFFFFF /* Main.html in Resources */,\n\t\t\t);\n\t\t};\n\t\t111111111111111111111111 /* Resources */ = {\n\t\t\tisa = PBXResourcesBuildPhase;\n\t\t\tfiles = (\n\t\t\t\t222222222222222222222222 /* manifest.json in Resources */,\n\t\t\t);\n\t\t};\n/* End PBXResourcesBuildPhase section */\n${configurations}\n};\n}`;
}

test('patchHmeProject adds only the experimental strings variant, references and app resource entry', () => {
  const standard = patchProject(projectTemplate(), config);
  const patched = patchHmeProject(standard);
  assert.equal(patchProject(projectTemplate(), config), standard);
  assert.equal(patched.includes('ExperimentalHme.strings'), true);
  assert.equal((patched.match(/ExperimentalHme\.strings in Resources/g) || []).length, 2);
  assert.equal((patched.match(/path = en\.lproj\/ExperimentalHme\.strings;/g) || []).length, 1);
  assert.equal((patched.match(/path = ja\.lproj\/ExperimentalHme\.strings;/g) || []).length, 1);
  assert.equal((patched.match(/name = ExperimentalHme\.strings;/g) || []).length, 1);
  assert.match(patched, /isa = PBXVariantGroup;\n\t\t\tchildren = \(\n\t\t\t\tFACADE00000000000000000B \/\* en \*\/,\n\t\t\t\tFACADE00000000000000000C \/\* ja \*\/,/);
  const appPhase = patched.match(/EEEEEEEEEEEEEEEEEEEEEEEE \/\* Resources \*\/ = \{[\s\S]*?\n\t\t\};/)[0];
  const extensionPhase = patched.match(/111111111111111111111111 \/\* Resources \*\/ = \{[\s\S]*?\n\t\t\};/)[0];
  assert.match(appPhase, /ExperimentalHme\.strings in Resources/);
  assert.doesNotMatch(extensionPhase, /ExperimentalHme/);
  assert.match(patched.match(/AAAAAAAAAAAAAAAAAAAAAAAA \/\* Resources \*\/ = \{[\s\S]*?\n\t\t\};/)[0], /FACADE000000000000000009|FACADE00000000000000000A/);
  const removed = patched.split('\n').filter((line) => !line.includes('ExperimentalHme') && !/FACADE00000000000000000[9ABC]/.test(line) && !/^\t\t\t\tFACADE00000000000000000[ABC] \/\* (en|ja) \*\/,$/.test(line)).join('\n');
  const block = /\t\tFACADE00000000000000000A \/\* ExperimentalHme\.strings \*\/ = \{[\s\S]*?\n\t\t\};\n/;
  assert.equal(patched.replace(block, '').split('\n').filter((line) => !/ExperimentalHme|FACADE00000000000000000[9ABC]/.test(line)).join('\n'), standard);
  assert.equal(typeof removed, 'string');
});

test('patchHmeProject refuses unknown templates repeated application and non-string input', () => {
  const standard = patchProject(projectTemplate(), config);
  assert.throws(() => patchHmeProject(patchHmeProject(standard)), /existing experimental/);
  assert.throws(() => patchHmeProject(projectTemplate()), /localization build file count 0/);
  assert.throws(() => patchHmeProject(standard.replace('/* End PBXFileReference section */', '')), /file reference section count 0/);
  assert.throws(() => patchHmeProject(standard.replace('/* End PBXVariantGroup section */', '')), /variant section count 0/);
  assert.throws(() => patchHmeProject(standard.replace('FFFFFFFFFFFFFFFFFFFFFFFF /* Main.html in Resources */', 'FFFFFFFFFFFFFFFFFFFFFFFF /* Other in Resources */')), /app resources phase/);
  assert.throws(() => patchHmeProject(standard.replace('BBBBBBBBBBBBBBBBBBBBBBBB /* Main.html */', 'BBBBBBBBBBBBBBBBBBBBBBBB /* Other */')), /host resources group/);
  assert.throws(() => patchHmeProject(standard.replace(/FACADE000000000000000006 \/\* Localizable\.strings \*\/ = \{/, 'FACADE000000000000000006 /* Localizable.strings */ = { /* x */')), /variant group count 0/);
  assert.throws(() => patchHmeProject(undefined), /Project text/);
});

async function preparedFixture(context, flavorValue = 'standard', overrides = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ifakerx-hme-build-'));
  context.after(() => fs.rm(root, { recursive: true, force: true }));
  const project = path.join(root, 'prepared/project/app');
  await fs.mkdir(path.join(project, `${config.appName}.xcodeproj`), { recursive: true });
  const target = (name, extension) => ['Debug', 'Release'].map((variant, index) =>
    `${String(index + (extension ? 2 : 0) + 1).padStart(24, 'A')} /* ${variant} configuration for PBXNativeTarget "${name}" */ = {\n\t\t\tisa = XCBuildConfiguration;\n\t\t\tbuildSettings = {\n\t\t\t\tCODE_SIGN_STYLE = Automatic;\n\t\t\t};\n\t\t\tname = ${variant};\n\t\t};`).join('\n');
  await fs.writeFile(path.join(project, `${config.appName}.xcodeproj/project.pbxproj`), `${target(config.appName, false)}\n${target(`${config.appName} Extension`, true)}\n`);
  const report = { reportSchemaVersion: 2, artifactFlavor: flavorValue, phase: 'prepared', upload: 'not-run', config, projectRelativeDir: 'project/app',
    hostLocalizations: Object.fromEntries((flavorValue === 'debug-hme' ? [...standardFiles, ...hmeFiles] : standardFiles).map((name) => [name, { k: 'v' }])),
    projectFingerprint: await fingerprint(project), ...overrides };
  await fs.writeFile(path.join(root, 'prepared/report.json'), JSON.stringify(report));
  const signing = path.join(root, 'signing.json');
  await fs.writeFile(signing, JSON.stringify({ teamId: config.teamId, certificateSha1: certificate, provisioningProfiles: { [config.bundleId]: profile, [`${config.bundleId}.Extension`]: profile } }));
  return { root, signing, prepared: path.join(root, 'prepared') };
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
    const { root, signing, prepared } = await preparedFixture(context, 'standard', overrides);
    const { calls, run } = recorder();
    await assert.rejects(development.buildDevelopment({ preparedDir: prepared, outputDir: path.join(root, 'out'), signingPath: signing, deviceId: device, run }), /flavor|schema/i);
    assert.deepEqual(calls, []);
    await assert.rejects(fs.access(path.join(root, 'out')));
  }
});

test('buildDevelopment rejects a flavor that disagrees with the prepared localization set', async (context) => {
  for (const [flavorValue, mutate] of [['debug-hme', (names) => names.filter((name) => !name.includes('Experimental'))], ['standard', (names) => [...names, ...hmeFiles]]]) {
    const { root, signing, prepared } = await preparedFixture(context, flavorValue);
    const report = JSON.parse(await fs.readFile(path.join(prepared, 'report.json'), 'utf8'));
    report.hostLocalizations = Object.fromEntries(mutate(Object.keys(report.hostLocalizations)).map((name) => [name, { k: 'v' }]));
    await fs.writeFile(path.join(prepared, 'report.json'), JSON.stringify(report));
    const { calls, run } = recorder();
    await assert.rejects(development.buildDevelopment({ preparedDir: prepared, outputDir: path.join(root, 'out'), signingPath: signing, deviceId: device, run }), /localization set/);
    assert.deepEqual(calls, []);
  }
});

test('standard development build never passes the experimental compilation flag', async (context) => {
  const { root, signing, prepared } = await preparedFixture(context, 'standard');
  const { calls, run } = recorder();
  await assert.rejects(development.buildDevelopment({ preparedDir: prepared, outputDir: path.join(root, 'out'), signingPath: signing, deviceId: device, run }), /failed/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].args.some((argument) => /HME|SWIFT_ACTIVE/.test(argument)), false);
  assert.equal(calls[0].args.includes('-showBuildSettings'), false);
  assert.equal(calls[0].args.at(-1), 'build');
});

test('debug-hme development build passes one inherited-condition argument and verifies build settings first', async (context) => {
  const section = (target, conditions) => `Build settings for action build and target ${target}:\n    SWIFT_ACTIVE_COMPILATION_CONDITIONS = ${conditions}\n`;
  const good = `${section(config.appName, 'DEBUG IFAKERX_HME_EXPERIMENT')}${section(`${config.appName} Extension`, 'DEBUG IFAKERX_HME_EXPERIMENT')}`;
  const { root, signing, prepared } = await preparedFixture(context, 'debug-hme');
  const first = recorder(true, good);
  await assert.rejects(development.buildDevelopment({ preparedDir: prepared, outputDir: path.join(root, 'out'), signingPath: signing, deviceId: device, run: first.run }), /failed/);
  assert.equal(first.calls.length, 2);
  assert.ok(first.calls[0].args.includes('-showBuildSettings'));
  assert.ok(first.calls[0].args.includes('-alltargets'));
  assert.equal(first.calls[0].args.includes('-scheme'), false);
  assert.equal(first.calls[0].args[first.calls[0].args.indexOf('-sdk') + 1], 'iphoneos');
  assert.equal(first.calls[1].args.at(-1), 'build');
  for (const call of first.calls) assert.equal(call.args.filter((argument) => argument === 'SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) DEBUG IFAKERX_HME_EXPERIMENT').length, 1);
  const second = await preparedFixture(context, 'debug-hme');
  const bad = recorder(true, `${section(config.appName, 'DEBUG IFAKERX_HME_EXPERIMENT')}${section(`${config.appName} Extension`, 'DEBUG')}`);
  await assert.rejects(development.buildDevelopment({ preparedDir: second.prepared, outputDir: path.join(second.root, 'out'), signingPath: second.signing, deviceId: device, run: bad.run }), /compilation conditions/);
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
