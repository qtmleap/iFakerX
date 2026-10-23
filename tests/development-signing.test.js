import test from 'node:test';
import assert from 'node:assert/strict';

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

test('development project disables debug dylibs without relaxing bundle verification', () => {
  const appName = 'iFakerXBeta';
  const signing = { certificateSha1: certificate, profiles: { [bundleId]: profileUuid, [`${bundleId}.Extension`]: profileUuid } };
  const source = [appName, `${appName} Extension`].flatMap((target, targetIndex) => ['Debug', 'Release'].map((configuration, index) =>
    `${String(targetIndex * 2 + index).padStart(24, '0')} /* ${configuration} configuration for PBXNativeTarget "${target}" */ = {\n\t\t\tisa = XCBuildConfiguration;\n\t\t\tbuildSettings = {\n\t\t\t\tCODE_SIGN_STYLE = Automatic;\n\t\t\t};\n\t\t\tname = ${configuration};\n\t\t};`)).join('\n');
  const patched = development.patchDevelopmentSigning(source, { appName, bundleId }, signing);
  assert.equal((patched.match(/ENABLE_DEBUG_DYLIB = NO;/g) || []).length, 4);
  assert.equal((patched.match(/CODE_SIGN_STYLE = Manual;/g) || []).length, 4);
  assert.throws(() => development.patchDevelopmentSigning(source.replace('CODE_SIGN_STYLE = Automatic;', 'CODE_SIGN_STYLE = Automatic;\n\t\t\t\tENABLE_DEBUG_DYLIB = YES;'), { appName, bundleId }, signing), /Unexpected inherited development signing/);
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
