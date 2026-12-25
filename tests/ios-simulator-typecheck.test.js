import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { assembleHostSource } from '../scripts/release/host-assembly.mjs';
import { STANDALONE_APP_SOURCES } from '../scripts/release/host-sources.mjs';
import { KEYBOARD_SOURCES } from '../scripts/release/keyboard-contract.mjs';
import { composeKeyboardHostSource } from '../scripts/release/keyboard-composition.mjs';
import { composeHmeHostSource } from '../experimental/hme/build.mjs';
import { hostRoot, repositoryRoot } from './helpers/native-sources.js';

// The other native tests build for macOS, where UIKit and iOS branches are skipped. This one checks them for real.
const FLAVORS = { standard: [], 'public-hme': ['IFAKERX_HME_PUBLIC'], 'debug-hme': ['DEBUG', 'IFAKERX_HME_EXPERIMENT'] };
const lookup = process.platform === 'darwin' ? spawnSync('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path'], { encoding: 'utf8' }) : null;
const sdk = lookup?.status === 0 ? lookup.stdout.trim() : '';
const skip = sdk ? false : 'the iphonesimulator SDK is unavailable on this host';
const config = JSON.parse(await fs.readFile(path.join(repositoryRoot, 'release/config.json'), 'utf8'));
const target = `arm64-apple-ios${config.minimumOS}-simulator`;
// A cold module cache on a loaded machine needs far longer than a warm one.
const timeout = Number(process.env.IFAKERX_SWIFTC_TIMEOUT_MS || 60000);
assert.ok(Number.isInteger(timeout) && timeout > 0, 'IFAKERX_SWIFTC_TIMEOUT_MS must be a positive integer');

async function workspace(context) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ifakerx-typecheck-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

function typecheck(files, { conditions = [], extension = false } = {}) {
  const args = ['swiftc', '-typecheck', '-swift-version', '5', '-sdk', sdk, '-target', target, ...(extension ? ['-application-extension'] : []),
    ...conditions.flatMap(name => ['-D', name]), ...files];
  return new Promise(resolve => execFile('xcrun', args, { encoding: 'utf8', timeout, maxBuffer: 1 << 24 }, (error, stdout, stderr) => {
    // execFile reports its own timeout as a killed child; that says nothing about what the compiler would have found.
    const stopped = Boolean(error) && (error.killed || Boolean(error.signal) || error.code === 'ETIMEDOUT');
    const reason = stopped ? `swiftc was terminated before finishing (signal ${error.signal ?? 'none'}, code ${error.code ?? 'none'}, timeout ${timeout} ms)\n` : '';
    resolve({ ok: !error, stopped, stderr: reason + (stderr || String(error ?? '')) });
  }));
}

// A compiler that never finished must not be read as a diagnostic, in either direction.
function assertFinished(label, results) {
  for (const result of results) assert.ok(!result.stopped, `${label}: ${result.stderr}`);
}

async function hostSource(flavor, kind) {
  const standardSource = await assembleHostSource({ repositoryRoot, config, target: kind });
  return flavor === 'standard' ? standardSource
    : composeHmeHostSource({ repositoryRoot, standardSource, target: kind, config, artifactFlavor: flavor });
}

test('the simulator check uses the shipped minimum iOS version', () => assert.equal(config.minimumOS, '16.4'));

for (const [flavor, conditions] of Object.entries(FLAVORS)) {
  test(`${flavor} app and extension typecheck for the iOS simulator`, { skip }, async context => {
    const directory = await workspace(context);
    const app = path.join(directory, 'ViewController.swift');
    const extension = path.join(directory, 'SafariWebExtensionHandler.swift');
    await fs.writeFile(app, await hostSource(flavor, 'app'));
    await fs.writeFile(extension, await hostSource(flavor, 'extension'));
    const results = await Promise.all([
      typecheck([app, ...STANDALONE_APP_SOURCES.map(name => path.join(hostRoot, name))], { conditions }),
      typecheck([extension], { conditions, extension: true }),
    ]);
    assertFinished(flavor, results);
    results.forEach((result, index) => assert.ok(result.ok, `${flavor} ${index ? 'extension' : 'app'}\n${result.stderr}`));
  });
}

test('the keyboard and its host settings typecheck for the iOS simulator', { skip }, async context => {
  const app = path.join(await workspace(context), 'ViewController.swift');
  await fs.writeFile(app, await composeKeyboardHostSource({ source: await hostSource('debug-hme', 'app'), repositoryRoot }));
  const [keyboard, host] = await Promise.all([
    typecheck(KEYBOARD_SOURCES.map(name => path.join(repositoryRoot, 'release/keyboard', name)), { extension: true }),
    typecheck([app, ...STANDALONE_APP_SOURCES.map(name => path.join(hostRoot, name))], { conditions: FLAVORS['debug-hme'] }),
  ]);
  assertFinished('keyboard', [keyboard, host]);
  assert.ok(keyboard.ok, keyboard.stderr);
  assert.ok(host.ok, host.stderr);
});

test('the check notices errors inside each flavor, newer iOS APIs and APIs barred from extensions', { skip }, async context => {
  const directory = await workspace(context);
  const probe = async (name, source, options) => {
    const file = path.join(directory, `${name}.swift`);
    await fs.writeFile(file, source);
    return typecheck([file], options);
  };
  const guarded = condition => `#if ${condition}\nlet wrong: Int = "text"\n#endif\n`;
  // One at a time: each probe loads its own SDK modules, and five at once starve each other on a cold cache.
  const run = async (...args) => {
    const result = await probe(...args);
    assertFinished(args[0], [result]);
    return result;
  };
  const publicFlavor = await run('public', guarded('IFAKERX_HME_PUBLIC'), { conditions: FLAVORS['public-hme'] });
  const debugFlavor = await run('debug', guarded('DEBUG && IFAKERX_HME_EXPERIMENT'), { conditions: FLAVORS['debug-hme'] });
  const newer = await run('newer', 'import SwiftUI\nstruct Probe: View { var body: some View { ContentUnavailableView("x", systemImage: "x") } }\n');
  const barred = await run('barred', 'import UIKit\n@MainActor func probe() { _ = UIApplication.shared }\n', { extension: true });
  const clean = await run('clean', 'import UIKit\n@MainActor func probe() { _ = UIApplication.shared }\n');
  for (const result of [publicFlavor, debugFlavor]) assert.match(result.stderr, /cannot convert value of type 'String'/);
  assert.match(newer.stderr, /only available in iOS 17/);
  assert.match(barred.stderr, /unavailable in application extensions/);
  assert.ok(clean.ok, clean.stderr);
  assert.deepEqual([publicFlavor.ok, debugFlavor.ok, newer.ok, barred.ok], [false, false, false, false]);
});
