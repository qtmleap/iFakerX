import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { composeHmeHostSource } from '../experimental/hme/build.mjs';
import { assembleHostSource } from '../scripts/release/release.mjs';
import { findExperimentMarkers } from '../scripts/release/artifact-flavor.mjs';
import { publicSourceFingerprint } from '../scripts/release/public-hme.mjs';
import { repositoryRoot } from './helpers/native-sources.js';
import { runHmeHarness } from './helpers/hme-native-harness.js';

test('several addresses and per-site exclusions are managed by revision and fail closed', { skip: process.platform !== 'darwin', timeout: 60000 }, () => {
  assert.match(runHmeHarness('test-native-hme-site-rules.swift'), /Native HME site rule checks passed/);
});

test('site rules ship in both HME targets, their UI only in the app, and neither in the standard flavor', async () => {
  const root = await fs.realpath(repositoryRoot);
  const config = JSON.parse(await fs.readFile(new URL('../release/config.json', import.meta.url), 'utf8'));
  const count = (source, text) => source.split(text).length - 1;
  for (const target of ['app', 'extension']) {
    const standardSource = await assembleHostSource({ repositoryRoot: root, config, target });
    assert.deepEqual(findExperimentMarkers(standardSource), [], target);
    for (const artifactFlavor of ['debug-hme', 'public-hme']) {
      const composed = await composeHmeHostSource({ repositoryRoot: root, standardSource, target, config, artifactFlavor });
      assert.equal(count(composed, 'struct HmeSiteRules:'), 1, `${artifactFlavor} ${target}`);
      for (const text of ['class HmeSettingsModel', 'struct HmeSiteRulesSection', 'struct HmeSettingsView:']) assert.equal(count(composed, text), target === 'app' ? 1 : 0, `${artifactFlavor} ${target} ${text}`);
      if (artifactFlavor === 'public-hme') assert.doesNotMatch(composed, /#if DEBUG/);
    }
  }
  for (const marker of ['HmeSiteRule', 'hme-site-rules']) assert.deepEqual(findExperimentMarkers(marker), [marker]);
  const fingerprint = await publicSourceFingerprint(root);
  for (const name of ['HmeSiteRules', 'HmeSettingsModel', 'HmeSiteRulesView']) assert.ok(Object.hasOwn(fingerprint, `experimental/hme/native/${name}.swift`), name);
});
