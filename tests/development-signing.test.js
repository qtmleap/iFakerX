import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { readProjectTargets } from '../scripts/release/checked-in-project.mjs';
import { parseProjectFile } from '../scripts/release/plist.mjs';
import { manualSigningArguments } from '../scripts/release/release-io.mjs';

const development = await import('../scripts/release/development.mjs').catch(() => ({}));
const team = '5Q94QJ7G98';
const bundleId = 'jp.qleap.ifakerx';
const certificate = 'e610317b894db8584e669d703ed8a9fab395c693';
const device = '00008100-0000000000000000';
const profileUuid = '11111111-2222-4333-8444-555555555555';
const entitlement = { 'get-task-allow': true, 'application-identifier': `${team}.${bundleId}`,
  'com.apple.developer.team-identifier': team, 'com.apple.security.application-groups': [`group.${bundleId}`] };
const valid = () => ({ bundleId, teamId: team, appGroup: `group.${bundleId}`, deviceId: device,
  pinnedProfile: profileUuid, pinnedCertificate: certificate, certificateSha1: certificate,
  entitlements: structuredClone(entitlement), profile: { uuid: profileUuid, teamIds: [team], prefixes: [team],
    devices: [device], expires: '2027-10-01T00:00:00Z', certificateSha1s: [certificate],
    entitlements: structuredClone(entitlement), provisionsAllDevices: false }, now: new Date('2026-10-17T00:00:00Z') });

test('manual signing pins each target by its own setting and disables debug dylibs', async () => {
  const extensionUuid = '66666666-7777-4888-8999-aaaaaaaaaaaa';
  const signing = { certificateSha1: certificate, profiles: { [bundleId]: profileUuid, [`${bundleId}.Extension`]: extensionUuid } };
  assert.deepEqual(manualSigningArguments({ bundleId }, signing), ['IFAKERX_CODE_SIGN_STYLE=Manual', `IFAKERX_CODE_SIGN_IDENTITY=${certificate}`,
    `IFAKERX_APP_PROFILE_SPECIFIER=${profileUuid}`, `IFAKERX_EXTENSION_PROFILE_SPECIFIER=${extensionUuid}`, 'ENABLE_DEBUG_DYLIB=NO']);
  // Those names only work because the project routes the signing of exactly these two targets through them.
  const source = await fs.readFile(new URL('../iFakerX.xcodeproj/project.pbxproj', import.meta.url), 'utf8');
  const targets = readProjectTargets(source);
  for (const [name, specifier] of [['iFakerX', 'IFAKERX_APP_PROFILE_SPECIFIER'], ['iFakerX Extension', 'IFAKERX_EXTENSION_PROFILE_SPECIFIER']]) {
    for (const settings of Object.values(targets[name].configurations)) {
      assert.deepEqual([settings.CODE_SIGN_STYLE, settings.PROVISIONING_PROFILE_SPECIFIER], ['$(IFAKERX_CODE_SIGN_STYLE)', `$(${specifier})`], name);
      assert.deepEqual([settings.CODE_SIGN_IDENTITY, settings.DEVELOPMENT_TEAM], ['$(IFAKERX_CODE_SIGN_IDENTITY)', '$(IFAKERX_DEVELOPMENT_TEAM)'], name);
      assert.deepEqual([settings.IFAKERX_CODE_SIGN_STYLE, settings.IFAKERX_CODE_SIGN_IDENTITY, settings.IFAKERX_DEVELOPMENT_TEAM, settings[specifier]],
        ['Automatic', 'Apple Development', team, ''], name);
      assert.equal(Object.hasOwn(settings, 'ENABLE_DEBUG_DYLIB'), false, name);
    }
  }
  const { objects, rootObject } = parseProjectFile(source);
  for (const identifier of objects[objects[rootObject].buildConfigurationList].buildConfigurations) {
    for (const key of ['CODE_SIGN_IDENTITY', 'DEVELOPMENT_TEAM']) assert.equal(Object.hasOwn(objects[identifier].buildSettings, key), false, `project-level ${key}`);
  }
});

test('development verifier accepts only the exact group-capable M3 development identity', () => {
  assert.equal(typeof development.validateDevelopmentMetadata, 'function');
  assert.equal(development.validateDevelopmentMetadata(valid()), true);
});

test('development verifier rejects old wildcard/distribution profiles and all mismatched identity metadata', () => {
  assert.equal(typeof development.validateDevelopmentMetadata, 'function');
  const mutations = [
    input => { input.entitlements['get-task-allow'] = false; },
    input => { input.entitlements['com.apple.security.application-groups'] = []; },
    input => { input.entitlements['com.apple.security.application-groups'].push('group.unrelated'); },
    input => { input.profile.entitlements['com.apple.security.application-groups'] = []; },
    input => { input.profile.entitlements['application-identifier'] = `${team}.*`; },
    input => { input.profile.entitlements['get-task-allow'] = false; },
    input => { input.profile.devices = []; },
    input => { input.profile.provisionsAllDevices = true; },
    input => { input.profile.expires = '2026-01-01T00:00:00Z'; },
    input => { input.profile.expires = 'not a date'; },
    input => { input.profile.uuid = '66666666-2222-4333-8444-555555555555'; },
    input => { input.profile.teamIds = ['OTHERTEAM0']; },
    input => { input.profile.prefixes = ['OTHERTEAM0']; },
    input => { input.profile.certificateSha1s = ['a'.repeat(40)]; },
    input => { input.certificateSha1 = 'b'.repeat(40); },
    input => { input.entitlements['application-identifier'] += '.Extension'; },
  ];
  for (const mutate of mutations) {
    const input = valid();
    mutate(input);
    assert.throws(() => development.validateDevelopmentMetadata(input), /development/i);
  }
});
