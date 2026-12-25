import test from 'node:test';
import assert from 'node:assert/strict';
import * as flavor from '../scripts/release/artifact-flavor.mjs';
import { composeHmeHostSource } from '../experimental/hme/build.mjs';
import * as build from '../experimental/hme/build.mjs';

const PUBLIC_ARG = 'SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) IFAKERX_HME_PUBLIC';
const settings = (name, { configuration = 'Release', opt = '-O', conditions = 'IFAKERX_HME_PUBLIC' } = {}) =>
  `Build settings for action build and target "${name}":\n    CONFIGURATION = ${configuration}\n    SWIFT_OPTIMIZATION_LEVEL = ${opt}\n    SWIFT_ACTIVE_COMPILATION_CONDITIONS = ${conditions}\n`;
const both = (options) => settings('App', options) + settings('App Extension', options);

test('public-hme flavor basics', () => {
  assert.ok(flavor.ARTIFACT_FLAVORS.includes('public-hme'));
  assert.deepEqual(flavor.hmeCompilationArguments('public-hme'), [PUBLIC_ARG]);
  assert.deepEqual(flavor.hostLocaleFilesFor('public-hme'), flavor.hostLocaleFilesFor('debug-hme'));
  assert.equal(flavor.validateArtifactFlavor({ reportSchemaVersion: 2, artifactFlavor: 'public-hme' }, ['public-hme']), 'public-hme');
  assert.deepEqual(flavor.hmeCompilationArguments('standard'), []);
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
  const app = Buffer.from('hme-setup-address hme-selected-address');
  const ext = Buffer.from('NativeHmeStore hme-catalog.v1.json get-preferences get-selected');
  assert.equal(flavor.validatePublicHmePayload({ appBytes: app, extensionBytes: ext }), true);
  assert.throws(() => flavor.validatePublicHmePayload({ appBytes: Buffer.from('hme-setup-address'), extensionBytes: ext }));
  assert.throws(() => flavor.validatePublicHmePayload({ appBytes: app, extensionBytes: Buffer.from('NativeHmeStore hme-catalog.v1.json get-preferences') }));
  assert.throws(() => flavor.validatePublicHmePayload({ appBytes: app, extensionBytes: Buffer.from('ifakerx-hme get-preferences get-selected') }));
  assert.throws(() => flavor.validatePublicHmePayload({ appBytes: app, extensionBytes: Buffer.concat([ext, Buffer.from('approve-create')]) }));
  assert.throws(() => flavor.validatePublicHmePayload({ appBytes: Buffer.concat([app, Buffer.from('www.icloud.com')]), extensionBytes: ext }));
});

test('composeHmeHostSource public flavor', async () => {
  const { assembleHostSource } = await import('../scripts/release/release.mjs');
  const config = JSON.parse(await (await import('node:fs/promises')).readFile(new URL('../release/config.json', import.meta.url), 'utf8'));
  const root = new URL('../', import.meta.url).pathname;
  for (const target of ['app', 'extension']) {
    const standardSource = await assembleHostSource({ repositoryRoot: root, config, target });
    const debug = await composeHmeHostSource({ standardSource, target, repositoryRoot: root, config });
    const debugDefault = await composeHmeHostSource({ standardSource, target, repositoryRoot: root, config, artifactFlavor: 'debug-hme' });
    assert.equal(debugDefault, debug);
    assert.match(debug, /#if DEBUG && IFAKERX_HME_EXPERIMENT/);
    const pub = await composeHmeHostSource({ standardSource, target, repositoryRoot: root, config, artifactFlavor: 'public-hme' });
    assert.match(pub, /#if IFAKERX_HME_PUBLIC/);
    assert.doesNotMatch(pub, /IFAKERX_HME_EXPERIMENT|#if DEBUG/);
    if (target === 'app') assert.match(pub, /IFAKERX_HME_PUBLIC_V1/);
  }
  await assert.rejects(() => composeHmeHostSource({ standardSource: '', target: 'app', repositoryRoot: root, config, artifactFlavor: 'standard' }));
});

test('prepareHmeRelease exported', () => {
  assert.equal(typeof build.prepareHmeRelease, 'function');
  assert.equal(typeof build.prepareHmeDevelopment, 'function');
});

test('public flags cannot contaminate standard or debug-only compilation', () => {
  assert.throws(() => flavor.validateBuildSettingsOutput(both({ conditions: 'IFAKERX_HME_PUBLIC' }), { appName: 'App', flavor: 'standard' }));
  assert.throws(() => flavor.validateBuildSettingsOutput(both({ configuration: 'Debug', conditions: 'DEBUG IFAKERX_HME_EXPERIMENT IFAKERX_HME_PUBLIC' }), { appName: 'App', flavor: 'debug-hme' }));
  assert.throws(() => flavor.validateCompileLog('swiftc -O -D IFAKERX_HME_PUBLIC file.swift', 'standard'));
});
