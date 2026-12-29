import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { HOST_SWIFT_FILES, HOST_SOURCE_TARGETS } from '../scripts/release/host-sources.mjs';
import { hostRoot, repositoryRoot, policyTestSources } from './helpers/native-sources.js';

const MAX_LINES = 400;
const lines = (file) => fs.readFileSync(file, 'utf8').split('\n').length - (fs.readFileSync(file, 'utf8').endsWith('\n') ? 1 : 0);
const walk = (directory) => fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? walk(path.join(directory, entry.name)) : [path.join(directory, entry.name)]);

test('every native host Swift file is listed once in the shared manifest and stays below the size limit', () => {
  const actual = walk(hostRoot).filter((file) => file.endsWith('.swift')).map((file) => path.relative(hostRoot, file)).sort();
  assert.deepEqual(actual, [...HOST_SWIFT_FILES]);
  for (const target of Object.values(HOST_SOURCE_TARGETS)) assert.equal(new Set(target).size, target.length, 'no duplicate manifest entries');
  for (const file of actual) assert.ok(lines(path.join(hostRoot, file)) < MAX_LINES, `${file} exceeds ${MAX_LINES} lines`);
});

test('each native host Swift file imports the frameworks its own declarations use', () => {
  for (const name of HOST_SWIFT_FILES) {
    const source = fs.readFileSync(path.join(hostRoot, name), 'utf8');
    assert.match(source, /^import Foundation$/m, `${name} imports Foundation itself`);
    if (/\b(SHA256|CryptoKit)\b/.test(source)) assert.match(source, /^import CryptoKit$/m, `${name} imports CryptoKit`);
    if (/\b(flock|fsync|unlink|O_RDONLY|LOCK_EX)\b/.test(source)) assert.match(source, /^import Darwin$/m, `${name} imports Darwin`);
    if (/\b(View|ButtonStyle|AppStorage|NavigationStack)\b/.test(source) && /^#if canImport\(UIKit\)/m.test(source)) assert.match(source, /^import SwiftUI$/m, `${name} imports SwiftUI`);
    if (/\bUIHostingController|UIViewController|UIDevice|\.systemBackground\b/.test(source)) assert.match(source, /^import UIKit$/m, `${name} imports UIKit`);
    if (/\bSFSafari/.test(source)) assert.match(source, /^import SafariServices$/m, `${name} imports SafariServices`);
    if (/\bObservableObject\b/.test(source)) assert.match(source, /^import Combine$/m, `${name} imports Combine`);
  }
});

test('cross-file helpers are internal while single-file helpers stay file-scoped', () => {
  const read = (name) => fs.readFileSync(path.join(hostRoot, name), 'utf8');
  const all = HOST_SWIFT_FILES.map((name) => [name, read(name)]);
  // A private or fileprivate top-level declaration must not be referenced from another file.
  for (const [name, source] of all) {
    for (const [, symbol] of source.matchAll(/^(?:fileprivate|private) (?:func|let|struct|class|enum) (\w+)/gm)) {
      for (const [other, text] of all) if (other !== name) assert.doesNotMatch(text, new RegExp(`\\b${symbol}\\b`), `${symbol} is file-scoped in ${name} but used by ${other}`);
    }
  }
  // Only the shared policy helpers are widened to internal; the origin and password-policy helpers stay file-scoped.
  const core = read('Policy/NativePolicyCore.swift');
  for (const symbol of ['NativePolicyKey', 'nativeStrictContainer', 'nativeWholeNumber', 'nativeIsUUID', 'nativeIsHash', 'nativeIsProfile', 'nativeEncode', 'nativeMaxDocumentBytes']) assert.match(core, new RegExp(`^(?:struct|func|let) ${symbol}\\b`, 'm'));
  assert.match(read('Policy/NativeOrigin.swift'), /^private func nativeIsJSSpace/m);
  assert.match(read('Policy/NativePolicyModels.swift'), /^private let nativeTriggers/m);
});

test('maintained native test and release sources stay below the size limit', () => {
  const roots = ['scripts/release', 'scripts/native-policy-tests', 'scripts/native-host-ui', 'tests/helpers'];
  const files = [...roots.flatMap((root) => walk(path.join(repositoryRoot, root))),
    ...fs.readdirSync(path.join(repositoryRoot, 'tests')).filter((name) => /^(native-|release)/.test(name)).map((name) => path.join(repositoryRoot, 'tests', name)),
    ...['generate-xcodeproj.rb', 'stage-extension-resources.mjs', 'native-policy-wire.swift', 'test-native-hme.swift', 'test-native-host.swift', 'test-native-settings-model.swift'].map((name) => path.join(repositoryRoot, 'scripts', name))]
    .filter((file) => fs.statSync(file).isFile());
  for (const file of files) assert.ok(lines(file) < MAX_LINES, `${path.relative(repositoryRoot, file)} exceeds ${MAX_LINES} lines`);
});

test('native policy test sources are split by role and keep main.swift last', () => {
  const files = policyTestSources();
  assert.equal(path.basename(files.at(-1)), 'main.swift');
  assert.equal(new Set(files).size, files.length);
});
