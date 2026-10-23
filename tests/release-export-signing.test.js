import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { validatePng } from '../scripts/release/preflight.mjs';
import { release, repository, config, syntheticCertificateSha1, otherCertificateBytes, appProfileUuid, extensionProfileUuid, unrelatedProfileUuid, extensionBundleId, leakMarker, write, fixture, archivedFixture, signingDocument, writeSigning, countingRunner } from './helpers/release-fixtures.js';

test('export with a signing file pins certificate and per-bundle profiles in manual ExportOptions and the report', async (context) => {
  const { root, native } = await archivedFixture(context);
  const signingPath = await writeSigning(root);
  const { run, observedCalls } = countingRunner(native);
  const exported = await release.exportRelease({ archiveDir: path.join(root, 'archived'), outputDir: path.join(root, 'exported'), signingPath, run });
  assert.equal(exported.phase, 'exported');
  assert.equal(exported.distributionValidated, true);
  assert.deepEqual(exported.signing, {
    mode: 'manual-existing', certificateSha1: syntheticCertificateSha1,
    profiles: { [config.bundleId]: appProfileUuid, [extensionBundleId]: extensionProfileUuid },
  });
  const options = await fs.readFile(path.join(root, 'exported/ExportOptions.plist'), 'utf8');
  assert.match(options, /<key>method<\/key>\s*<string>app-store-connect<\/string>/);
  assert.match(options, /<key>destination<\/key>\s*<string>export<\/string>/);
  assert.match(options, /<key>teamID<\/key>\s*<string>5Q94QJ7G98<\/string>/);
  assert.match(options, /<key>signingStyle<\/key>\s*<string>manual<\/string>/);
  assert.match(options, new RegExp(`<key>signingCertificate</key>\\s*<string>${syntheticCertificateSha1}</string>`));
  assert.match(options, new RegExp(`<key>provisioningProfiles</key>\\s*<dict>\\s*<key>${config.bundleId.replaceAll('.', '\\.')}</key>\\s*<string>${appProfileUuid}</string>\\s*<key>${extensionBundleId.replaceAll('.', '\\.')}</key>\\s*<string>${extensionProfileUuid}</string>\\s*</dict>`));
  assert.doesNotMatch(options, /automatic|<string>upload<\/string>/);
  const exportCall = observedCalls.find((entry) => entry.command === 'xcodebuild' && entry.args.includes('-exportArchive'));
  assert.equal(exportCall.args.includes('-allowProvisioningUpdates'), false);
  const certificateCalls = observedCalls.filter((entry) => entry.command === 'codesign' && entry.args.some((argument) => argument.startsWith('--extract-certificates=')));
  assert.equal(certificateCalls.length >= 2, true);
  const serializedReport = await fs.readFile(path.join(root, 'exported/report.json'), 'utf8');
  assert.equal(serializedReport.includes(signingPath), false);
  assert.equal((await fs.readdir(path.join(root, 'exported'))).some((filename) => filename.startsWith('profile-check-')), false);
});

test('export signing file is validated before any command runs or the output directory is created', async (context) => {
  const { root, native } = await archivedFixture(context);
  const profileMap = (changes) => ({ ...signingDocument().provisioningProfiles, ...changes });
  const largeContent = JSON.stringify(signingDocument({ padding: leakMarker.repeat(1024) }));
  const invalidCases = {
    'invalid-json': `{ ${leakMarker}`,
    'array-root': JSON.stringify([signingDocument()]),
    'null-root': 'null',
    'oversized': largeContent,
    'extra-root-key': JSON.stringify(signingDocument({ [leakMarker]: true })),
    'prototype-key': `{"__proto__":{"${leakMarker}":1},"teamId":"${config.teamId}","certificateSha1":"${syntheticCertificateSha1}","provisioningProfiles":{}}`,
    'missing-team': JSON.stringify({ certificateSha1: syntheticCertificateSha1, provisioningProfiles: signingDocument().provisioningProfiles }),
    'wrong-team': JSON.stringify(signingDocument({ teamId: 'ABCDE12345' })),
    'invalid-team': JSON.stringify(signingDocument({ teamId: leakMarker })),
    'short-sha1': JSON.stringify(signingDocument({ certificateSha1: syntheticCertificateSha1.slice(1) })),
    'long-sha1': JSON.stringify(signingDocument({ certificateSha1: `${syntheticCertificateSha1}0` })),
    'sha1-final-newline': JSON.stringify(signingDocument({ certificateSha1: `${syntheticCertificateSha1}\n` })),
    'non-hex-sha1': JSON.stringify(signingDocument({ certificateSha1: `${leakMarker}`.padEnd(40, 'z').slice(0, 40) })),
    'colon-sha1': JSON.stringify(signingDocument({ certificateSha1: syntheticCertificateSha1.match(/../g).join(':') })),
    'numeric-sha1': JSON.stringify(signingDocument({ certificateSha1: 12345 })),
    'profiles-array': JSON.stringify(signingDocument({ provisioningProfiles: [appProfileUuid, extensionProfileUuid] })),
    'missing-app-profile': JSON.stringify(signingDocument({ provisioningProfiles: { [extensionBundleId]: extensionProfileUuid } })),
    'missing-extension-profile': JSON.stringify(signingDocument({ provisioningProfiles: { [config.bundleId]: appProfileUuid } })),
    'extra-profile-bundle': JSON.stringify(signingDocument({ provisioningProfiles: profileMap({ 'jp.other.publisher': appProfileUuid }) })),
    'wrong-bundle-case': JSON.stringify(signingDocument({ provisioningProfiles: { [config.bundleId.toUpperCase()]: appProfileUuid, [extensionBundleId]: extensionProfileUuid } })),
    'non-uuid-profile': JSON.stringify(signingDocument({ provisioningProfiles: profileMap({ [config.bundleId]: leakMarker }) })),
    'braced-uuid': JSON.stringify(signingDocument({ provisioningProfiles: profileMap({ [config.bundleId]: `{${appProfileUuid}}` }) })),
    'uuid-with-whitespace': JSON.stringify(signingDocument({ provisioningProfiles: profileMap({ [config.bundleId]: ` ${appProfileUuid}` }) })),
    'uuid-final-newline': JSON.stringify(signingDocument({ provisioningProfiles: profileMap({ [config.bundleId]: `${appProfileUuid}\n` }) })),
    'uuid-not-string': JSON.stringify(signingDocument({ provisioningProfiles: profileMap({ [config.bundleId]: [appProfileUuid] }) })),
    'empty-file': '',
  };
  const signingPath = path.join(root, 'signing.json');
  const outputDir = path.join(root, 'exported');
  const assertRejectedWithoutSideEffects = async (label, calls, error) => {
    assert.equal(error.message.includes(leakMarker), false, label);
    assert.equal(error.message.includes(syntheticCertificateSha1), false, label);
    assert.equal(calls.length, 0, label);
    await assert.rejects(fs.access(outputDir), undefined, label);
  };
  for (const [label, content] of Object.entries(invalidCases)) {
    await write(signingPath, content);
    const { run, observedCalls } = countingRunner(native);
    const error = await release.exportRelease({ archiveDir: path.join(root, 'archived'), outputDir, signingPath, run }).then(() => null, (caught) => caught);
    assert.ok(error, label);
    await assertRejectedWithoutSideEffects(label, observedCalls, error);
  }
  await fs.rm(signingPath, { force: true });
  const missing = countingRunner(native);
  const missingError = await release.exportRelease({ archiveDir: path.join(root, 'archived'), outputDir, signingPath, run: missing.run }).then(() => null, (caught) => caught);
  assert.ok(missingError, 'missing-file');
  await assertRejectedWithoutSideEffects('missing-file', missing.observedCalls, missingError);
  const linkedTarget = path.join(root, 'signing-target.json');
  await write(linkedTarget, JSON.stringify(signingDocument()));
  await fs.symlink(linkedTarget, signingPath);
  const linked = countingRunner(native);
  const linkedError = await release.exportRelease({ archiveDir: path.join(root, 'archived'), outputDir, signingPath, run: linked.run }).then(() => null, (caught) => caught);
  assert.ok(linkedError, 'symlink');
  await assertRejectedWithoutSideEffects('symlink', linked.observedCalls, linkedError);
  await fs.unlink(signingPath);
  await fs.mkdir(signingPath);
  const directory = countingRunner(native);
  const directoryError = await release.exportRelease({ archiveDir: path.join(root, 'archived'), outputDir, signingPath, run: directory.run }).then(() => null, (caught) => caught);
  assert.ok(directoryError, 'directory');
  await assertRejectedWithoutSideEffects('directory', directory.observedCalls, directoryError);
});

test('export normalizes uppercase certificate hex from the signing file', async (context) => {
  const { root, native } = await archivedFixture(context);
  const signingPath = await writeSigning(root, signingDocument({ certificateSha1: syntheticCertificateSha1.toUpperCase() }));
  const exported = await release.exportRelease({ archiveDir: path.join(root, 'archived'), outputDir: path.join(root, 'exported'), signingPath, run: native });
  assert.equal(exported.signing.mode, 'manual-existing');
  assert.equal(exported.signing.certificateSha1.toLowerCase(), syntheticCertificateSha1);
});

test('manual export rejects a payload certificate or embedded profile that differs from the pinned signing file', async (context) => {
  const { root, native } = await archivedFixture(context);
  const unpackedKind = (args) => (args.at(-1).includes('.appex') ? 'extension' : 'app');
  const scenarios = {
    'pinned-certificate-differs': { signing: signingDocument({ certificateSha1: crypto.createHash('sha1').update(otherCertificateBytes).digest('hex') }) },
    'payload-app-certificate-differs': { override: async (command, args, result) => {
      if (command === 'codesign' && args.some((argument) => argument.startsWith('--extract-certificates=')) && args.at(-1).includes('/unpacked/') && unpackedKind(args) === 'app') await write(`${args.find((argument) => argument.startsWith('--extract-certificates=')).slice('--extract-certificates='.length)}0`, otherCertificateBytes);
      return result;
    } },
    'payload-extension-certificate-differs': { override: async (command, args, result) => {
      if (command === 'codesign' && args.some((argument) => argument.startsWith('--extract-certificates=')) && args.at(-1).includes('/unpacked/') && unpackedKind(args) === 'extension') await write(`${args.find((argument) => argument.startsWith('--extract-certificates=')).slice('--extract-certificates='.length)}0`, otherCertificateBytes);
      return result;
    } },
    'pinned-app-profile-differs': { signing: signingDocument({ provisioningProfiles: { [config.bundleId]: unrelatedProfileUuid, [extensionBundleId]: extensionProfileUuid } }) },
    'pinned-extension-profile-differs': { signing: signingDocument({ provisioningProfiles: { [config.bundleId]: appProfileUuid, [extensionBundleId]: unrelatedProfileUuid } }) },
    'swapped-profiles': { signing: signingDocument({ provisioningProfiles: { [config.bundleId]: extensionProfileUuid, [extensionBundleId]: appProfileUuid } }) },
    'embedded-app-profile-differs': { override: async (command, args, result) => {
      if (command === 'plutil' && args.at(-1).endsWith('app-profile.plist') && args[args.indexOf('-extract') + 1] === 'UUID') return { code: 0, stdout: JSON.stringify(unrelatedProfileUuid) };
      return result;
    } },
    'embedded-extension-profile-differs': { override: async (command, args, result) => {
      if (command === 'plutil' && args.at(-1).endsWith('extension-profile.plist') && args[args.indexOf('-extract') + 1] === 'UUID') return { code: 0, stdout: JSON.stringify(unrelatedProfileUuid) };
      return result;
    } },
  };
  for (const [label, scenario] of Object.entries(scenarios)) {
    const signingPath = await writeSigning(root, scenario.signing || signingDocument());
    const run = async (command, args, options) => {
      const result = await native(command, args, options);
      return scenario.override ? scenario.override(command, args, result) : result;
    };
    await assert.rejects(release.exportRelease({ archiveDir: path.join(root, 'archived'), outputDir: path.join(root, 'exported'), signingPath, run }), undefined, label);
    await assert.rejects(fs.access(path.join(root, 'exported/report.json')), undefined, label);
    assert.equal((await fs.readdir(path.join(root, 'exported'))).some((filename) => filename.startsWith('profile-check-')), false, label);
    await fs.rm(path.join(root, 'exported'), { recursive: true, force: true });
  }
});

test('release CLI accepts signing for export only and rejects duplicate or extra options before any phase runs', async (context) => {
  const root = await fixture(context);
  const script = path.join(repository, 'scripts/release/release.mjs');
  const invoke = (...argumentsList) => spawnSync(process.execPath, [script, ...argumentsList], { cwd: root, encoding: 'utf8', timeout: 10000 });
  const rejectedMessage = /Invalid or duplicate release command option/;
  const archiveDir = path.join(root, 'missing-archive');
  const outputDir = path.join(root, 'cli-output');
  const signingPath = path.join(root, 'signing.json');
  const exportBase = ['export', '--archive', archiveDir, '--output', outputDir];
  const accepted = invoke(...exportBase, '--signing', signingPath);
  assert.equal(accepted.status, 1);
  assert.doesNotMatch(accepted.stderr, rejectedMessage);
  for (const argumentsList of [
    [...exportBase, '--signing', signingPath, '--signing', signingPath],
    [...exportBase, '--signing'],
    [...exportBase, '--signing', signingPath, '--extra', 'value'],
    ['archive', '--prepared', path.join(root, 'prepared'), '--output', outputDir, '--signing', signingPath],
    ['prepare', '--root', root, '--config', path.join(root, 'release/config.json'), '--output', outputDir, '--signing', signingPath],
    ['stage', '--root', root, '--config', path.join(root, 'release/config.json'), '--output', outputDir, '--signing', signingPath],
    ['preflight', '--root', root, '--config', path.join(root, 'release/config.json'), '--signing', signingPath],
  ]) {
    const result = invoke(...argumentsList);
    assert.equal(result.status, 1, argumentsList.join(' '));
    assert.match(result.stderr, rejectedMessage, argumentsList.join(' '));
  }
  await assert.rejects(fs.access(outputDir));
});
