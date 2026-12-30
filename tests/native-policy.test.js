import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { normalizeSiteOrigin } from '../release/location-profile.ts';
import { validateSettings } from '../extension/src/site-settings.ts';
import { hostSourceFiles, readHostGroup, policyTestSources } from './helpers/native-sources.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const sharedSources = hostSourceFiles('policy');
const swiftTests = policyTestSources();
const fixturePath = path.join(root, 'tests/fixtures/native-policy-vectors.json');
const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
const passwordPolicy = { length: 32, digits: true, lowercase: true, uppercase: true, symbols: true };
const passwordCases = [
  ['default', passwordPolicy, true], ['minimum', { ...passwordPolicy, length: 8 }, true], ['maximum', { ...passwordPolicy, length: 128 }, true],
  ['below', { ...passwordPolicy, length: 7 }, false], ['above', { ...passwordPolicy, length: 129 }, false],
  ['fraction', { ...passwordPolicy, length: 32.5 }, false], ['string', { ...passwordPolicy, length: '32' }, false],
  ['numeric-bool', { ...passwordPolicy, digits: 1 }, false], ['unknown', { ...passwordPolicy, extra: true }, false],
  ['missing', { length: 32, digits: true, lowercase: true, uppercase: true }, false], ['null', null, false],
  ['all-off', { length: 32, digits: false, lowercase: false, uppercase: false, symbols: false }, false],
];
for (const [name, value, valid] of passwordCases) for (const location of ['defaultBehavior', 'siteOverrides']) {
  const behavior = { trigger: 'load', mode: 'confirm', autoApproved: false, fillPassword: true, fillTel: false, nameStyle: 'any', passwordPolicy: value };
  const policy = { version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [] };
  if (location === 'defaultBehavior') policy.defaultBehavior = behavior;
  else policy.siteOverrides.push({ origin: 'https://signup.example.org', ...behavior });
  fixture.policies.push({ name: `password ${location} ${name}`, json: JSON.stringify(policy), expected: valid ? policy : null, ...(!valid ? { decodeRejects: true } : {}) });
}
const MAX_DOCUMENT_BYTES = 131072;
const ERROR_CODES = ['native-settings-absent', 'native-unavailable', 'native-invalid-settings', 'native-unsupported',
  'native-invalid-request', 'native-profile-unavailable', 'native-already-active', 'native-busy', 'migration-pending',
  'migration-missing', 'migration-stale', 'stale-settings'];

const canonical = (value) => Array.isArray(value) ? `[${value.map(canonical).join(',')}]`
  : value && typeof value === 'object'
    ? `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
    : JSON.stringify(value);

test('golden origin vectors still equal production JS normalization', () => {
  assert.ok(fixture.origins.length >= 60);
  for (const { input, expected } of fixture.origins) {
    let actual = null;
    try { actual = normalizeSiteOrigin(input); } catch {}
    assert.equal(actual, expected, JSON.stringify(input));
  }
  const accepted = fixture.origins.filter((vector) => vector.expected);
  assert.ok(accepted.length >= 20 && accepted.length < fixture.origins.length);
  for (const { expected } of accepted) assert.equal(normalizeSiteOrigin(expected), expected, `${expected} must be canonical/idempotent`);
  for (const probe of ['https://example.org:8443', 'https://example.org:0', 'https://bücher.example', 'http://example.org',
    'https://example.org:65536', 'https://[::1]', 'https://example.org:00443', '\nhttps://example.org\t']) {
    assert.ok(fixture.origins.some((vector) => vector.input === probe), `missing vector ${JSON.stringify(probe)}`);
  }
});

test('golden policy vectors still equal production JS settings validation', () => {
  const names = new Set();
  for (const vector of fixture.policies) {
    assert.ok(!names.has(vector.name), `duplicate vector ${vector.name}`);
    names.add(vector.name);
    let expected = null;
    try { expected = validateSettings(JSON.parse(vector.json)); } catch {}
    assert.deepEqual(vector.expected, expected, vector.name);
  }
  const rejected = fixture.policies.filter((vector) => vector.expected === null);
  const accepted = fixture.policies.filter((vector) => vector.expected !== null);
  assert.ok(accepted.length >= 15 && rejected.length >= 30);
  assert.ok(fixture.policies.some((vector) => vector.decodeRejects === true && /"scopeConfirmed":1/.test(vector.json)), 'Bool-vs-number vector present');
  for (const required of ['exactly 100 excluded origins', '101 excluded origins', 'exactly 100 site overrides', '101 site overrides',
    'override auto without approval',
    'manual trigger forces confirm even when auto approved', 'top-level unknown key', 'override unknown key']) {
    assert.ok(names.has(required), `missing policy vector: ${required}`);
  }
  for (const vector of fixture.policies) {
    if (vector.decodeRejects) assert.equal(vector.expected, null, `${vector.name}: Codable-rejected shapes must be JS-rejected`);
  }
});

test('fixture hash vectors follow the specified sorted-key SHA-256 input', () => {
  assert.ok(fixture.hashes.length >= 2);
  for (const vector of fixture.hashes) {
    const policy = validateSettings(JSON.parse(vector.policy));
    const text = canonical({ schemaVersion: 1, sourceProfile: vector.sourceProfile, policy });
    assert.equal(vector.canonical, text);
    assert.ok(!text.includes('candidateId') && !text.includes('"hash"'));
    assert.equal(vector.sha256, crypto.createHash('sha256').update(text).digest('hex'));
    assert.match(vector.sha256, /^[0-9a-f]{64}$/);
  }
  assert.deepEqual(fixture.errorCodes, ERROR_CODES);
  assert.equal(fixture.limits.maxDocumentBytes, MAX_DOCUMENT_BYTES);
  assert.equal(fixture.limits.maxEntries, 100);
  const oversize = JSON.stringify({ version: 3, scopeConfirmed: false, excludedOrigins: Array.from({ length: 100 }, (_, i) => `https://${'a'.repeat(60)}${i}.example.org`), siteOverrides: [] });
  assert.ok(Buffer.byteLength(oversize) < MAX_DOCUMENT_BYTES, 'maximum legitimate policy fits comfortably below the byte bound');
});

test('NativePolicy.swift exposes the exact Shared Interfaces (static contract)', () => {
  assert.ok(sharedSources.every((file) => fs.existsSync(file)), 'every release/host/Policy source in the manifest must exist');
  const source = readHostGroup('policy');
  for (const pattern of [
    /import Foundation/, /import CryptoKit/,
    /struct NativeSiteOverride\b[^{]*Codable[^{]*Equatable|struct NativeSiteOverride\b[^{]*Equatable[^{]*Codable/,
    /struct NativePolicy\b[^{]*(Codable|Equatable)/, /static (let|var) defaults/, /func validated\(\) throws -> NativePolicy/,
    /enum NativeOrigin/, /static func normalize\(_ input: String\) throws -> String/,
    /struct NativePolicySnapshot\b/, /struct NativeMigrationReceipt\b/, /struct NativeMigrationCandidate\b/,
    /struct NativePolicyError\b[^{]*Error|struct NativePolicyError\b/, /let code: String/,
    /final class NativePolicyStore|class NativePolicyStore|struct NativePolicyStore/,
    /init\(directory: URL\?/, /static func appGroup\(\)/, /forInfoDictionaryKey: "IFakerXAppGroupIdentifier"/, /identifier\.hasPrefix\("group\."\)/,
    /func readSnapshot\(\) throws/, /func savePolicy\(_ policy: NativePolicy, expectedRevision: String\?\) throws -> NativePolicySnapshot/,
    /func readPending\(\) throws -> NativeMigrationCandidate\?/,
    /func stageImport\(_ policy: NativePolicy, sourceProfile: String\) throws -> NativeMigrationCandidate/,
    /func adoptPending\(candidateId: String, hash: String, sourceProfile: String, expectedRevision: String\?\) throws -> NativePolicySnapshot/,
    /func discardPending\(candidateId: String\) throws/, /func resetPolicy\(\) throws -> NativePolicySnapshot/,
    /NativePolicyBridge/, /func response\(to .*\[String: ?Any\], sourceProfile: String\?\) -> \[String: ?Any\]/,
    /protocol NativePolicyFileIO/, /NativePolicySystemIO/, /settings\.v1\.json/, /pending-migration\.json/, /settings\.lock/,
    /131072/, /flock/, /LOCK_NB/,
  ]) assert.match(source, pattern);
  for (const code of ERROR_CODES) assert.ok(source.includes(`"${code}"`), `error code ${code}`);
  assert.ok(!source.includes('native-timeout'), 'native-timeout is background-only');
  assert.doesNotMatch(source, /UserDefaults|NSFileCoordinator|\.modificationDate|contentModificationDateKey|print\(|NSLog|os_log/, 'no private fallback, per-file coordinators, timestamps or logging');
  assert.doesNotMatch(source, /containerURL\(forSecurityApplicationGroupIdentifier:\s*"group\./, 'the group identifier comes from Info.plist, which takes it from the project');
});

test('NativePolicy.swift initializes without consent, fails closed on known loss and never edits an unprepared false policy (static contract)', () => {
  const source = readHostGroup('policy');
  assert.match(source, /func prepareForApp\(\) throws -> NativePolicySnapshot/);
  assert.match(source, /settings\.initialized\.v1/);
  assert.match(source, /init\(version: Int = 3, scopeConfirmed: Bool = true/, 'defaults carry the compatibility flag as true');
  const prepare = source.slice(source.indexOf('func prepareForApp()'), source.indexOf('private func unadoptedPending'));
  assert.ok(/try markInitialized\(automaticRevision: fresh\.revision\)\s+try writeDocument\(fresh,/.test(prepare), 'sentinel is written before the first snapshot');
  assert.match(prepare, /isInitialized\(\) \{ throw NativePolicyError\("native-settings-absent"\)/, 'sentinel + absent settings fails closed');
  assert.match(prepare, /case \.invalid:\s+throw NativePolicyError\("native-invalid-settings"\)/);
  assert.match(prepare, /unadoptedPending\(state\) != nil \{ throw NativePolicyError\("migration-pending"\)/, 'a pending legacy candidate is preserved, never adopted or deleted here');
  assert.ok(!/removePending|discardPending/.test(prepare), 'prepareForApp never deletes a pending candidate');
  const bridge = source.slice(source.indexOf('struct NativePolicyBridge'));
  assert.ok(!/prepareForApp|markInitialized/.test(bridge), 'the extension-facing bridge stays read-only and never initializes');
  assert.ok(!/NativeActivationView/.test(readHostGroup('settings')));
});

const hostIsDarwin = process.platform === 'darwin';

test('native policy Swift tests compile and pass with real swiftc', {
  skip: hostIsDarwin ? false : `native Swift compilation requires Darwin xcrun swiftc; this host is ${process.platform}, so no native result is claimed`,
  timeout: 240000,
}, () => {
  assert.ok(sharedSources.every((file) => fs.existsSync(file)), 'every release/host/Policy source in the manifest must exist');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ifakerx-native-policy-'));
  try {
    const testFiles = swiftTests.map((file) => { const copy = path.join(directory, path.basename(file)); fs.copyFileSync(file, copy); return copy; });
    const expandedFixture = path.join(directory, 'vectors.json');
    fs.writeFileSync(expandedFixture, JSON.stringify(fixture));
    const binary = path.join(directory, 'native-policy-tests');
    const compile = spawnSync('xcrun', ['swiftc', ...sharedSources, ...testFiles, '-o', binary],
      { encoding: 'utf8', timeout: 200000 });
    assert.equal(compile.status, 0, `${compile.stdout}\n${compile.stderr}`);
    const run = spawnSync(binary, [expandedFixture], { encoding: 'utf8', timeout: 120000 });
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
    assert.match(run.stdout, /Corrupt pending checks done/);
    assert.match(run.stdout, /Host-first upgrade checks done/);
    assert.match(run.stdout, /Native policy tests passed \(\d+ checks\)/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('Linux hosts record an explicit native skip reason instead of a pass', { skip: hostIsDarwin }, () => {
  assert.notEqual(process.platform, 'darwin');
  assert.ok(fs.readFileSync(swiftTests.at(-1), 'utf8').includes('xcrun swiftc'));
});

test('NativePolicy.swift models the optional six-field defaultBehavior contract (static contract)', () => {
  const source = readHostGroup('policy');
  assert.match(source, /struct NativeBehavior: Codable, Equatable/);
  assert.match(source, /var defaultBehavior: NativeBehavior\?/);
  assert.match(source, /var effectiveDefaultBehavior: NativeBehavior/);
  assert.match(source, /optional: \["defaultBehavior"\]/);
  assert.match(source, /container\.contains\(NativePolicyKey\("defaultBehavior"\)\)/, 'presence is decided by key, so null fails closed');
  assert.match(source, /trigger == "load" \|\| trigger == "focus"/, 'defaults never accept manual');
  const save = source.slice(source.indexOf('func savePolicy('), source.indexOf('private static let initializedName'));
  assert.match(save, /unconfirmedSanitized\(\)/, 'unconfirmed defaults are sanitized before scope is confirmed');
  const sanitize = source.slice(source.indexOf('func importSanitized'), source.indexOf('struct NativeMigrationReceipt'));
  assert.match(sanitize, /unconfirmedSanitized\(\)/, 'imports sanitize defaults too');
  const encodeKeys = source.slice(source.indexOf('struct NativePolicy: Codable'), source.indexOf('struct NativeMigrationReceipt'));
  assert.doesNotMatch(encodeKeys, /func encode\(to/, 'synthesized encoding omits a nil defaultBehavior');
});

test('NativePolicy.swift models the optional strict passwordPolicy contract (static contract)', () => {
  const source = readHostGroup('policy');
  assert.match(source, /struct NativePasswordPolicy: Codable, Equatable/);
  assert.match(source, /required: \["length", "digits", "lowercase", "uppercase", "symbols"\]/, 'exact fields, no extras');
  assert.match(source, /lengthRange = 8 \.\.\. 128/);
  assert.match(source, /var passwordPolicy: NativePasswordPolicy\?/, 'optional so legacy hashes stay unchanged');
  assert.equal(source.match(/optional: \["passwordPolicy"\]/g).length, 2, 'site override and default behavior');
  assert.match(source, /container\.contains\(NativePolicyKey\("passwordPolicy"\)\)/, 'explicit null fails closed');
  assert.match(source, /passwordPolicy: \$0\.passwordPolicy\)/, 'unconfirmed sanitization preserves the policy');
  assert.match(source, /passwordPolicy: passwordPolicy\)\n    \}\n\}/, 'unarmed behavior preserves the policy');
  const views = readHostGroup('settings');
  assert.match(views, /Stepper\(value: \$policy\.length, in: NativePasswordPolicy\.lengthRange\)/);
  assert.match(views, /protectLastClass: true/);
  assert.match(views, /\(!site\.fillPassword \|\| passwordPolicy\.hasClass\)/, 'site editor rejects saving all classes off while passwords are filled');
  assert.match(views, /passwordPolicy: behavior\.passwordPolicy\)/, 'new sites copy the effective default policy');
  for (const language of ['en', 'ja']) {
    const strings = fs.readFileSync(new URL(`../release/host/${language}.lproj/Localizable.strings`, import.meta.url), 'utf8');
    for (const key of ['password-section', 'password-digits', 'password-lowercase', 'password-uppercase', 'password-symbols', 'password-length', 'password-footer', 'password-none']) {
      assert.match(strings, new RegExp(`^"${key}" = `, 'm'), `${language} ${key}`);
    }
  }
});
