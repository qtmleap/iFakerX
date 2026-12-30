import test from 'node:test';
import assert from 'node:assert/strict';
import * as flavor from '../scripts/release/artifact-flavor.mjs';
import * as build from '../experimental/hme/build.ts';
import { compiledSource } from './helpers/native-sources.js';

const settings = (name, { configuration = 'Release', opt = '-O', conditions = 'IFAKERX_HME_PUBLIC' } = {}) =>
  `Build settings for action build and target "${name}":\n    CONFIGURATION = ${configuration}\n    SWIFT_OPTIMIZATION_LEVEL = ${opt}\n    SWIFT_ACTIVE_COMPILATION_CONDITIONS = ${conditions}\n`;
const both = (options) => settings('App', options) + settings('App Extension', options);

test('public-hme flavor basics', () => {
  assert.ok(flavor.ARTIFACT_FLAVORS.includes('public-hme'));
  assert.deepEqual(flavor.hmeCompilationArguments('public-hme'), ['IFAKERX_ARTIFACT_FLAVOR=public-hme', 'IFAKERX_FLAVOR_CONDITIONS=IFAKERX_HME_PUBLIC']);
  assert.deepEqual(flavor.hostLocaleFilesFor('public-hme'), flavor.hostLocaleFilesFor('debug-hme'));
  assert.equal(flavor.validateArtifactFlavor({ reportSchemaVersion: 2, artifactFlavor: 'public-hme' }, ['public-hme']), 'public-hme');
  assert.deepEqual(flavor.hmeCompilationArguments('standard'), ['IFAKERX_ARTIFACT_FLAVOR=standard', 'IFAKERX_FLAVOR_CONDITIONS=']);
});

test('public build settings validation', () => {
  const ok = (options) => flavor.validateBuildSettingsOutput(both(options), { appName: 'App', flavor: 'public-hme' });
  assert.equal(ok({}), true);
  assert.equal(ok({ opt: '-Osize' }), true);
  assert.throws(() => ok({ configuration: 'Debug' }));
  assert.throws(() => ok({ opt: '-Onone' }));
  assert.throws(() => ok({ conditions: 'DEBUG IFAKERX_HME_PUBLIC' }));
  assert.throws(() => ok({ conditions: 'IFAKERX_HME_PUBLIC IFAKERX_HME_EXPERIMENT' }));
  assert.throws(() => ok({ conditions: '' }));
  assert.throws(() => flavor.validateBuildSettingsOutput(settings('App'), { appName: 'App', flavor: 'public-hme' }));
  assert.equal(flavor.validateBuildSettingsOutput(both({ configuration: 'Debug', opt: '-Onone', conditions: 'DEBUG IFAKERX_HME_EXPERIMENT' }), { appName: 'App', flavor: 'debug-hme' }), true);
});

const APP = 'iFakerX';
const EXTENSION = 'iFakerX_Extension';
const MODULES = { appModule: APP, extensionModule: EXTENSION };

test('public compile log validation', () => {
  const line = (module, extra = '') => `swiftc -module-name ${module} -O -D IFAKERX_HME_PUBLIC ${extra} a.swift`;
  const check = (...lines) => flavor.validateCompileLog(lines.join('\n'), 'public-hme', MODULES);
  assert.equal(check(line(APP), line(EXTENSION)), true);
  assert.equal(check(line(APP), line(APP), line(EXTENSION)), true);
  assert.throws(() => check(line(APP)), /missing for the app or extension/);
  assert.throws(() => check(line(APP), line(EXTENSION, '-D DEBUG')), /Debug or experimental/);
  assert.throws(() => check(line(APP), line(EXTENSION, '-D IFAKERX_HME_EXPERIMENT')), /Debug or experimental/);
  assert.throws(() => check(line(APP), `swiftc -module-name ${EXTENSION} -Onone -D IFAKERX_HME_PUBLIC a.swift`), /optimization/);
  assert.throws(() => check(line(APP), `swiftc -module-name ${EXTENSION} -D IFAKERX_HME_PUBLIC a.swift`), /optimization/);
});

test('public compile log needs two distinct modules carrying the flag', () => {
  const line = (module) => `/usr/bin/swiftc -module-name ${module} -O -DIFAKERX_HME_PUBLIC a.swift`;
  const rejects = (...lines) => assert.throws(() => flavor.validateCompileLog(lines.join('\n'), 'public-hme', MODULES), /missing for the app or extension/);
  assert.equal(flavor.validateCompileLog(`${line(APP)}\n${line(EXTENSION)}`, 'public-hme', MODULES), true);
  rejects(line(APP), line(APP));
  rejects(line(EXTENSION), line(EXTENSION));
  rejects('swiftc -O -D IFAKERX_HME_PUBLIC a.swift', 'swiftc -O -D IFAKERX_HME_PUBLIC b.swift');
  rejects(line(APP), 'swiftc -O -D IFAKERX_HME_PUBLIC b.swift');
  // The second target compiling without the flag is not evidence for it.
  rejects(line(APP), `swiftc -module-name ${EXTENSION} -O a.swift`);
  rejects(line(APP), `echo -module-name ${EXTENSION} -O -D IFAKERX_HME_PUBLIC`);
});

test('compile log accepts only the expected modules, one per command', () => {
  assert.deepEqual(flavor.compileModulesFor(APP), MODULES);
  for (const [name, condition] of [['public-hme', 'IFAKERX_HME_PUBLIC'], ['debug-hme', 'IFAKERX_HME_EXPERIMENT']]) {
    const line = (module) => `swiftc -module-name ${module} -O -D ${condition} a.swift`;
    const check = (modules, ...lines) => () => flavor.validateCompileLog(lines.join('\n'), name, modules);
    const keyboard = { ...MODULES, additionalModules: ['iFakerXKeyboard'] };
    for (const present of [APP, EXTENSION]) {
      assert.throws(check(MODULES, line(present), line('iFakerXKeyboard')), /Unexpected module/);
      assert.throws(check(keyboard, line(present), line('iFakerXKeyboard')), /missing for the app or extension/);
    }
    for (const unrelated of ['Other', `${APP}Tests`, `${EXTENSION}2`]) {
      assert.throws(check(MODULES, line(unrelated), line('Another')), /Unexpected module/);
      assert.throws(check(MODULES, line(APP), line(EXTENSION), line(unrelated)), /Unexpected module/);
    }
    assert.throws(check(MODULES, `${line(APP)} -module-name ${EXTENSION}`), /Multiple module names/);
    assert.throws(check(MODULES, line(APP), `${line(EXTENSION)} -module-name ${EXTENSION}`), /Multiple module names/);
    assert.equal(check(keyboard, line(APP), line(EXTENSION), line('iFakerXKeyboard'))(), true);
    for (const missing of [undefined, {}, { appModule: APP }, { appModule: APP, extensionModule: APP }])
      assert.throws(check(missing, line(APP), line(EXTENSION)), /module names are required/);
  }
});

test('forbidden markers and payload validation', () => {
  for (const marker of ['maildomainws', 'www.icloud.com', 'startIcloudJob', 'function icloudJob', 'approve-create', 'needs-creation'])
    assert.deepEqual(flavor.findForbiddenHmeMarkers(Buffer.from(`x${marker}y`)), [marker]);
  assert.deepEqual(flavor.findForbiddenHmeMarkers('clean ifakerx-hme'), []);
  assert.ok(flavor.findExperimentMarkers(Buffer.from('ifakerx-hme')).includes('ifakerx-hme'));
  const app = Buffer.from('hme-setup-address hme-apple-receiver');
  const ext = Buffer.from('NativeHmeStore hme-catalog.v1.json get-preferences get-selected');
  assert.equal(flavor.validatePublicHmePayload({ appBytes: app, extensionBytes: ext }), true);
  assert.throws(() => flavor.validatePublicHmePayload({ appBytes: Buffer.from('hme-setup-address'), extensionBytes: ext }));
  assert.throws(() => flavor.validatePublicHmePayload({ appBytes: app, extensionBytes: Buffer.from('NativeHmeStore hme-catalog.v1.json get-preferences') }));
  assert.throws(() => flavor.validatePublicHmePayload({ appBytes: app, extensionBytes: Buffer.from('ifakerx-hme get-preferences get-selected') }));
  assert.throws(() => flavor.validatePublicHmePayload({ appBytes: app, extensionBytes: Buffer.concat([ext, Buffer.from('approve-create')]) }));
  assert.throws(() => flavor.validatePublicHmePayload({ appBytes: Buffer.concat([app, Buffer.from('www.icloud.com')]), extensionBytes: ext }));
});

test('the public and debug flavors compile the same HME code apart from their identifier', async () => {
  for (const target of ['app', 'extension']) {
    const debug = await compiledSource(target, 'debug-hme', 'Release', { debugHooks: false });
    const pub = await compiledSource(target, 'public-hme');
    assert.doesNotMatch(debug + pub, /#(?:if|elseif)[^\n]*(?:IFAKERX|DEBUG)/);
    assert.doesNotMatch(pub, /IFAKERX_HME_EXPERIMENT/);
    assert.doesNotMatch(debug, /IFAKERX_HME_PUBLIC/);
    assert.equal(pub.split('IFAKERX_HME_PUBLIC_V1').length - 1, target === 'app' ? 1 : 0);
    assert.equal(debug.replaceAll('IFAKERX_HME_EXPERIMENT_V1', 'IFAKERX_HME_PUBLIC_V1'), pub);
    assert.equal(await compiledSource(target, 'public-hme', 'Debug', { debugHooks: false }), pub);
    assert.doesNotMatch(pub, /IFakerXDebug/);
  }
  for (const [name, configuration] of [['debug-hme', 'Release'], ['public-hme', 'Debug']])
    assert.match(await compiledSource('app', name, configuration), /"-IFakerXDebugExtensionStatus"/, `${name} compiles the UI test hooks`);
});

test('prepareHmeRelease exported', () => {
  assert.equal(typeof build.prepareHmeRelease, 'function');
  assert.equal(typeof build.prepareHmeDevelopment, 'function');
});

test('public flags cannot contaminate standard or debug-only compilation', () => {
  assert.throws(() => flavor.validateBuildSettingsOutput(both({ conditions: 'IFAKERX_HME_PUBLIC' }), { appName: 'App', flavor: 'standard' }));
  assert.throws(() => flavor.validateBuildSettingsOutput(both({ configuration: 'Debug', conditions: 'DEBUG IFAKERX_HME_EXPERIMENT IFAKERX_HME_PUBLIC' }), { appName: 'App', flavor: 'debug-hme' }));
  assert.throws(() => flavor.validateCompileLog('swiftc -O -D IFAKERX_HME_PUBLIC file.swift', 'standard'));
  assert.throws(() => flavor.flavorConditions('public-hme', 'Profile'), /configuration/);
  // The project passes the selected flavor through, which must agree with the conditions.
  const selected = (value, conditions) => both({ conditions }).replace(/^    CONFIGURATION/gm, `    IFAKERX_ARTIFACT_FLAVOR = ${value}\n    CONFIGURATION`);
  assert.equal(flavor.validateBuildSettingsOutput(selected('public-hme', 'IFAKERX_HME_PUBLIC'), { appName: 'App', flavor: 'public-hme' }), true);
  assert.throws(() => flavor.validateBuildSettingsOutput(selected('standard', 'IFAKERX_HME_PUBLIC'), { appName: 'App', flavor: 'public-hme' }), /another artifact flavor/);
  assert.throws(() => flavor.validateBuildSettingsOutput(selected('public-hme', ''), { appName: 'App', flavor: 'standard' }), /another artifact flavor/);
});
