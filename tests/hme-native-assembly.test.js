import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { assembleHostSource } from '../scripts/release/release.mjs';
import { findExperimentMarkers, findForbiddenHmeMarkers } from '../scripts/release/artifact-flavor.mjs';
import { HME_SOURCE_TARGETS } from '../scripts/release/host-sources.mjs';
import { activeSource, compiledSource, readHostFile, repositoryRoot } from './helpers/native-sources.js';
import { HME_SOURCES } from './helpers/hme-native-harness.js';

const native = name => fs.readFile(path.join(repositoryRoot, 'experimental/hme/native', name), 'utf8');
const INCOMPLETE = [[], ['DEBUG'], ['IFAKERX_HME_EXPERIMENT']];

test('HME native code compiles only in its flavors and leaves the standard app without a trace', async () => {
  for (const target of ['app', 'extension']) {
    assert.deepEqual(findExperimentMarkers(await compiledSource(target, 'standard')), [], target);
    assert.deepEqual(findExperimentMarkers(await compiledSource(target, 'standard', 'Debug')), [], target);
    assert.equal(await assembleHostSource({ repositoryRoot, target }), await assembleHostSource({ repositoryRoot, target, artifactFlavor: 'standard' }));
    for (const artifactFlavor of ['debug-hme', 'public-hme']) {
      const source = await compiledSource(target, artifactFlavor);
      assert.match(source, /class NativeHmeStore/);
      assert.doesNotMatch(source, /__APP_GROUP_IDENTIFIER__/);
      assert.deepEqual(findForbiddenHmeMarkers(source), []);
      if (target === 'app') {
        assert.match(source, /HmeSettingsLink\(model: hmeModel, split: split\)/);
        assert.match(source, /case \.hme:\s*HmeSettingsView\(model: hmeModel\)/);
        assert.match(source, /label\.tag\(HostSettingsDestination\.hme\)/);
        assert.doesNotMatch(source, /NavigationLink\(value: HostSettingsDestination\.hme\)/);
        assert.match(source, /Toggle\(HmeStrings.text\("hme-switch"\)/);
        assert.match(source, /hme-apple-receiver/);
        assert.doesNotMatch(source, /systemEmail/);
        assert.match(source, /if await hmeModel\.confirmed\(\{ hmeModel\.reset\(\) \}\) \{ model\.reset\(\) \}/, 'HME is reset before the app settings');
        assert.match(source, /\.modifier\(HmeResetFailureAlert\(model: hmeModel, retry: \{ resetAppSettings\(\) \}\)\)/);
      } else assert.match(source, /message\["channel"\] as\? String == "ifakerx-hme" \{\s*NativeHmeBridge\(store: \.appGroup\(\)\)/);
    }
  }
  await assert.rejects(assembleHostSource({ repositoryRoot, target: 'app', artifactFlavor: 'other' }), /flavor/);
});

test('every HME file is one guarded block, and half of a condition enables nothing', async () => {
  assert.deepEqual((await fs.readdir(path.join(repositoryRoot, 'experimental/hme/native'))).sort(), [...HME_SOURCES].sort());
  assert.deepEqual([...HME_SOURCE_TARGETS.app].sort(), [...HME_SOURCES].sort());
  for (const name of HME_SOURCES) {
    const source = await native(name);
    for (const conditions of INCOMPLETE) assert.equal(activeSource(source, conditions).trim(), '', `${name} ${conditions}`);
    for (const conditions of [['IFAKERX_HME_PUBLIC'], ['DEBUG', 'IFAKERX_HME_EXPERIMENT']]) assert.match(activeSource(source, conditions), /^import Foundation$/m, name);
  }
  for (const name of ['App/HostRootView.swift', 'App/HostModels.swift', 'SafariWebExtensionHandler.swift']) {
    for (const conditions of INCOMPLETE) assert.deepEqual(findExperimentMarkers(activeSource(readHostFile(name), conditions)), [], `${name} ${conditions}`);
  }
});

test('the reader of compilation conditions follows branches and refuses unknown guards', () => {
  const source = 'a\n#if IFAKERX_HME_PUBLIC\nb\n#if os(iOS)\nc\n#else\nd\n#endif\n#else\ne\n#endif\nf';
  assert.equal(activeSource(source, []), 'a\ne\nf');
  assert.equal(activeSource(source, ['IFAKERX_HME_PUBLIC']), 'a\nb\n#if os(iOS)\nc\n#else\nd\n#endif\nf');
  for (const guard of ['IFAKERX_HME_PUBLlC', '!IFAKERX_HME_PUBLIC', 'IFAKERX_HME_EXPERIMENT', '!DEBUG']) assert.throws(() => activeSource(`#if ${guard}\n#endif`, []), /Unknown flavor condition/, guard);
  assert.throws(() => activeSource('#if IFAKERX_HME_PUBLIC\na', []), /Unterminated/);
});
