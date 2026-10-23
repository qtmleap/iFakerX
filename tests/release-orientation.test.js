import test from 'node:test';
import assert from 'node:assert/strict';
import { patchProject } from '../scripts/release/project.mjs';
import { config, projectTemplate } from './helpers/release-fixtures.js';

test('both app configurations restrict iPhone to portrait and preserve all iPad orientations', () => {
  const template = projectTemplate();
  const project = patchProject(template, config);
  const phone = 'INFOPLIST_KEY_UISupportedInterfaceOrientations_iPhone = "UIInterfaceOrientationPortrait";';
  const pad = 'INFOPLIST_KEY_UISupportedInterfaceOrientations_iPad = "UIInterfaceOrientationPortrait UIInterfaceOrientationPortraitUpsideDown UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight";';
  assert.equal(project.split(phone).length - 1, 2);
  assert.equal(project.split(pad).length - 1, 2);
  const extensionConfigurations = [...project.matchAll(/\/\* (?:Debug|Release) configuration for PBXNativeTarget "iFakerXBeta Extension" \*\/ = \{[\s\S]*?\n\t\t\};/g)];
  assert.equal(extensionConfigurations.length, 2);
  for (const [block] of extensionConfigurations) assert.doesNotMatch(block, /UISupportedInterfaceOrientations/);
});

test('project patch rejects a missing or duplicated iPhone orientation setting', () => {
  const template = projectTemplate();
  const setting = /INFOPLIST_KEY_UISupportedInterfaceOrientations_iPhone = [^;]+;/;
  assert.throws(() => patchProject(template.replace(setting, ''), config), /orientation.*count/i);
  assert.throws(() => patchProject(template.replace(setting, '$&\n\t\t\t\t$&'), config), /orientation.*count/i);
});
