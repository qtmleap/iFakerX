import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { flavorConditions } from '../scripts/release/artifact-flavor.mjs';
import { PACKAGE_RESOLVED, QUANTUMLEAP_VERSION } from '../scripts/release/checked-in-project.mjs';
import { HME_SOURCE_TARGETS, SCAFFOLD_SWIFT_FILES, STANDALONE_APP_SOURCES, hostSourcePaths } from '../scripts/release/host-sources.mjs';
import { KEYBOARD_SOURCES } from '../scripts/release/keyboard-contract.mjs';
import { composeKeyboardHostFiles } from '../scripts/release/keyboard-composition.mjs';
import { copyProjectInputs } from './helpers/checked-in-project.js';
import { repositoryRoot } from './helpers/native-sources.js';

// The other native tests build for macOS, where UIKit and iOS branches are skipped. This one checks them for real.
const conditionsOf = (flavor, configuration) => flavorConditions(flavor, configuration).split(' ').filter(Boolean);
const PACKAGE_MODULES = ['QuantumLeapAppInfo', 'QuantumLeapUI'];
const lookup = process.platform === 'darwin' ? spawnSync('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path'], { encoding: 'utf8' }) : null;
const sdk = lookup?.status === 0 ? lookup.stdout.trim() : '';
const skip = sdk ? false : 'the iphonesimulator SDK is unavailable on this host';
const config = JSON.parse(await fs.readFile(path.join(repositoryRoot, 'release/config.json'), 'utf8'));
const target = `arm64-apple-ios${config.minimumOS}-simulator`;
// A cold module cache on a loaded machine needs far longer than a warm one.
const SWIFTC_TIMEOUT_MS = Number(process.env.IFAKERX_SWIFTC_TIMEOUT_MS || 60000);
assert.ok(Number.isInteger(SWIFTC_TIMEOUT_MS) && SWIFTC_TIMEOUT_MS > 0, 'IFAKERX_SWIFTC_TIMEOUT_MS must be a positive integer');
// Each test gets the whole compiler budget; the suite-wide --test-timeout is shorter than a cold compile.
const testTimeout = SWIFTC_TIMEOUT_MS + 10_000;

async function workspace(context) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ifakerx-typecheck-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

// The files of a target as the project lists them, compiled one by one like Xcode does. Each flavor gets every file and only its own conditions.
function targetFiles(root, kind) {
  return [...hostSourcePaths(root, kind), ...HME_SOURCE_TARGETS[kind].map(name => path.join(root, 'experimental/hme/native', name)),
    ...(kind === 'app' ? [...SCAFFOLD_SWIFT_FILES, ...STANDALONE_APP_SOURCES.map(name => `release/host/${name}`)].map(name => path.join(root, name)) : [])];
}

// Compiles the package declarations the app uses, so that no test needs the network or a package checkout.
async function packageModules(directory) {
  const results = await Promise.all(PACKAGE_MODULES.map(name => swiftc(['-emit-module', '-parse-as-library', '-module-name', name, '-emit-module-path', path.join(directory, `${name}.swiftmodule`),
    path.join(repositoryRoot, 'tests/fixtures/quantumleap', `${name}.swift`)])));
  assertFinished('packages', results);
  for (const result of results) assert.ok(result.ok, result.stderr);
  return directory;
}

const typecheck = (files, { conditions = [], extension = false, modules } = {}) => swiftc(['-typecheck', ...(modules ? ['-I', modules] : []), ...(extension ? ['-application-extension'] : []),
  ...conditions.flatMap(name => ['-D', name]), ...files]);

function swiftc(options) {
  const args = ['swiftc', '-swift-version', '5', '-sdk', sdk, '-target', target, ...options];
  return new Promise(resolve => execFile('xcrun', args, { encoding: 'utf8', timeout: SWIFTC_TIMEOUT_MS, maxBuffer: 1 << 24 }, (error, stdout, stderr) => {
    // execFile reports its own timeout as a killed child; that says nothing about what the compiler would have found.
    const stopped = Boolean(error) && (error.killed || Boolean(error.signal) || error.code === 'ETIMEDOUT');
    const reason = stopped ? `swiftc was terminated before finishing (signal ${error.signal ?? 'none'}, code ${error.code ?? 'none'}, timeout ${SWIFTC_TIMEOUT_MS} ms)\n` : '';
    resolve({ ok: !error, stopped, stderr: reason + (stderr || String(error ?? '')) });
  }));
}

// A compiler that never finished must not be read as a diagnostic, in either direction.
function assertFinished(label, results) {
  for (const result of results) assert.ok(!result.stopped, `${label}: ${result.stderr}`);
}

test('the simulator check uses the shipped minimum iOS version and package version', { timeout: testTimeout }, async () => {
  assert.equal(config.minimumOS, '17.0');
  const { pins } = JSON.parse(await fs.readFile(path.join(repositoryRoot, PACKAGE_RESOLVED), 'utf8'));
  assert.equal(pins.find(pin => pin.identity === 'quantumleap').state.version, QUANTUMLEAP_VERSION);
  for (const name of PACKAGE_MODULES) assert.ok((await fs.readFile(path.join(repositoryRoot, 'tests/fixtures/quantumleap', `${name}.swift`), 'utf8')).startsWith(`// The declarations of ${name} ${QUANTUMLEAP_VERSION} `), 'the declarations follow the pinned version');
});

for (const [flavor, configuration] of [['standard', 'Release'], ['public-hme', 'Release'], ['public-hme', 'Debug'], ['debug-hme', 'Debug']]) {
  test(`${flavor} ${configuration} app and extension typecheck for the iOS simulator`, { skip, timeout: testTimeout * 2 }, async context => {
    const conditions = conditionsOf(flavor, configuration);
    const modules = await packageModules(await workspace(context));
    // The extension gets no package module, as its target links none.
    const results = await Promise.all([typecheck(targetFiles(repositoryRoot, 'app'), { conditions, modules }), typecheck(targetFiles(repositoryRoot, 'extension'), { conditions, extension: true })]);
    assertFinished(flavor, results);
    results.forEach((result, index) => assert.ok(result.ok, `${flavor} ${index ? 'extension' : 'app'}\n${result.stderr}`));
  });
}

test('the keyboard and its host settings typecheck for the iOS simulator', { skip, timeout: testTimeout * 2 }, async context => {
  const directory = await workspace(context), project = path.join(directory, 'project');
  await copyProjectInputs(project);
  await composeKeyboardHostFiles({ project, repositoryRoot });
  const conditions = conditionsOf('debug-hme', 'Debug'), modules = await packageModules(directory);
  const [keyboard, host] = await Promise.all([
    typecheck(KEYBOARD_SOURCES.map(name => path.join(repositoryRoot, 'release/keyboard', name)), { conditions, extension: true }),
    typecheck(targetFiles(project, 'app'), { conditions, modules }),
  ]);
  assertFinished('keyboard', [keyboard, host]);
  assert.ok(keyboard.ok, keyboard.stderr);
  assert.ok(host.ok, host.stderr);
});

const guarded = condition => `#if ${condition}\nlet wrong: Int = "text"\n#endif\n`;
const applicationProbe = 'import UIKit\n@MainActor func probe() { _ = UIApplication.shared }\n';
const mismatch = /cannot convert value of type 'String'/;

// Proof that the checks above can fail. One test each: every probe loads its own SDK modules and needs its own budget.
const PROBES = [
  { name: 'notices errors inside the public HME flavor', source: guarded('IFAKERX_HME_PUBLIC'), options: { conditions: conditionsOf('public-hme') }, diagnostic: mismatch },
  { name: 'notices errors inside the debug HME flavor', source: guarded('DEBUG && IFAKERX_HME_EXPERIMENT'), options: { conditions: conditionsOf('debug-hme') }, diagnostic: mismatch },
  { name: 'notices newer iOS APIs', source: 'import SwiftUI\nstruct Probe: View { var body: some View { MeshGradient(width: 2, height: 2, points: [], colors: []) } }\n', diagnostic: /only available in iOS 18/ },
  { name: 'accepts an API of the minimum iOS version', source: 'import SwiftUI\nstruct Probe: View { var body: some View { ContentUnavailableView("x", systemImage: "x") } }\n' },
  { name: 'notices a package that the target does not link', source: 'import QuantumLeapUI\n', diagnostic: /no such module 'QuantumLeapUI'/ },
  { name: 'notices APIs barred from extensions', source: applicationProbe, options: { extension: true }, diagnostic: /unavailable in application extensions/ },
  { name: 'accepts the same API outside an extension', source: applicationProbe },
];

for (const { name, source, options, diagnostic } of PROBES) {
  test(`the check ${name}`, { skip, timeout: testTimeout }, async context => {
    const file = path.join(await workspace(context), 'probe.swift');
    await fs.writeFile(file, source);
    const result = await typecheck([file], options);
    assertFinished(name, [result]);
    if (diagnostic) assert.match(result.stderr, diagnostic);
    assert.equal(result.ok, !diagnostic, result.stderr);
  });
}
