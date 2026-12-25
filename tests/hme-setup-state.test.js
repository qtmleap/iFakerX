import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { composeHmeHostSource } from '../experimental/hme/build.mjs';
import { assembleHostSource } from '../scripts/release/release.mjs';
import { findExperimentMarkers } from '../scripts/release/artifact-flavor.mjs';
import { publicSourceFingerprint } from '../scripts/release/public-hme.mjs';
import { repositoryRoot } from './helpers/native-sources.js';
import { runHmeHarness } from './helpers/hme-native-harness.js';

test('setup state saves only a confirmed address and recovers from catalog conflicts', { skip: process.platform !== 'darwin', timeout: 60000 }, () => {
  assert.match(runHmeHarness('test-native-hme-setup.swift'), /Native HME setup checks passed/);
});

test('setup state ships once in HME apps and never in the extension or the standard app', async () => {
  const root = await fs.realpath(repositoryRoot);
  const config = JSON.parse(await fs.readFile(new URL('../release/config.json', import.meta.url), 'utf8'));
  for (const target of ['app', 'extension']) {
    const standardSource = await assembleHostSource({ repositoryRoot: root, config, target });
    assert.ok(!standardSource.includes('HmeSetup'), target);
    for (const artifactFlavor of ['debug-hme', 'public-hme']) {
      const composed = await composeHmeHostSource({ repositoryRoot: root, standardSource, target, config, artifactFlavor });
      assert.equal(composed.split('struct HmeSetupState').length - 1, target === 'app' ? 1 : 0, `${artifactFlavor} ${target}`);
    }
  }
  assert.deepEqual(findExperimentMarkers('HmeSetupState'), ['HmeSetup']);
  assert.ok(Object.hasOwn(await publicSourceFingerprint(root), 'experimental/hme/native/HmeSetupState.swift'));
});

test('setup state stays free of UI frameworks', async () => {
  const source = await fs.readFile(new URL('../experimental/hme/native/HmeSetupState.swift', import.meta.url), 'utf8');
  assert.deepEqual([...source.matchAll(/^import (\w+)$/gm)].map(match => match[1]), ['Foundation']);
});
