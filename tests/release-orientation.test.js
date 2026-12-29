import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { readProjectTargets, validateCheckedInProject } from '../scripts/release/checked-in-project.mjs';
import { parsePropertyList } from '../scripts/release/plist.mjs';
import { PROJECT_TEXT, config, edit, projectFixture, repository } from './helpers/checked-in-project.js';

const PHONE = ['UIInterfaceOrientationPortrait'];
const PAD = ['UIInterfaceOrientationPortrait', 'UIInterfaceOrientationPortraitUpsideDown', 'UIInterfaceOrientationLandscapeLeft', 'UIInterfaceOrientationLandscapeRight'];
const read = filename => fs.readFile(path.join(repository, filename), 'utf8');

test('both app configurations restrict iPhone to portrait and preserve all iPad orientations', async () => {
  const targets = readProjectTargets(await read(PROJECT_TEXT));
  for (const [name, settings] of Object.entries(targets.iFakerX.configurations)) {
    assert.equal(settings.INFOPLIST_KEY_UISupportedInterfaceOrientations_iPhone, PHONE.join(' '), name);
    assert.equal(settings.INFOPLIST_KEY_UISupportedInterfaceOrientations_iPad, PAD.join(' '), name);
    // Xcode uses the file as it is, so the settings above do not reach the app by themselves.
    assert.equal(settings.GENERATE_INFOPLIST_FILE, 'NO', name);
  }
  const info = parsePropertyList(await read('iFakerX/App/Info.plist'));
  assert.deepEqual(info.UISupportedInterfaceOrientations, PHONE);
  assert.deepEqual(info['UISupportedInterfaceOrientations~ipad'], PAD);
  for (const settings of Object.values(targets['iFakerX Extension'].configurations)) assert.ok(Object.keys(settings).every(key => !key.includes('UISupportedInterfaceOrientations')));
  assert.ok(Object.keys(parsePropertyList(await read('iFakerX/Extension/Info.plist'))).every(key => !key.includes('UISupportedInterfaceOrientations')));
});

test('project validation rejects a missing changed or duplicated iPhone orientation setting', async (context) => {
  const setting = /\t+INFOPLIST_KEY_UISupportedInterfaceOrientations_iPhone = [^;]+;\n/;
  for (const [replacement, expected] of [['', /UISupportedInterfaceOrientations_iPhone/], ['$&$&', /Duplicate project file key/],
    ['INFOPLIST_KEY_UISupportedInterfaceOrientations_iPhone = "UIInterfaceOrientationPortrait UIInterfaceOrientationLandscapeLeft";\n', /UISupportedInterfaceOrientations_iPhone/]]) {
    const root = await projectFixture(context);
    await validateCheckedInProject({ repositoryRoot: root, config });
    await edit(root, PROJECT_TEXT, setting, replacement);
    await assert.rejects(validateCheckedInProject({ repositoryRoot: root, config }), expected, replacement);
  }
});
