import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { release, fixture, nativeRunner, config, write, repository } from './helpers/release-fixtures.js';

const links = await import('../scripts/release/app-links.mjs').catch(() => ({}));
const scenePlist = '<?xml version="1.0"?><plist version="1.0"><dict><key>UIApplicationSceneManifest</key><dict><key>UIApplicationSupportsMultipleScenes</key><false/><key>UISceneConfigurations</key><dict><key>UIWindowSceneSessionRoleApplication</key><array><dict><key>UISceneDelegateClassName</key><string>$(PRODUCT_MODULE_NAME).SceneDelegate</string><key>UISceneStoryboardFile</key><string>Main</string></dict></array></dict></dict></dict></plist>';

test('app URL registration preserves the packager scene manifest and rejects duplicate registration', () => {
  assert.equal(typeof links.patchAppInfoPlist, 'function');
  const patched = links.patchAppInfoPlist(scenePlist);
  const dom = new JSDOM(patched, { contentType: 'text/xml' });
  try {
    assert.equal(dom.window.document.querySelector('parsererror'), null);
    const keys = [...dom.window.document.querySelectorAll('key')].map(key => key.textContent);
    assert.equal(keys.filter(key => key === 'CFBundleURLTypes').length, 1);
    assert.ok(keys.includes('UIApplicationSceneManifest'));
    assert.ok(keys.includes('UISceneStoryboardFile'));
    assert.ok([...dom.window.document.querySelectorAll('string')].some(element => element.textContent === 'jp.qleap.ifakerx'));
    assert.ok(patched.includes('<string>$(PRODUCT_MODULE_NAME).SceneDelegate</string>'));
    assert.ok(patched.includes('<string>Main</string>'));
  } finally { dom.window.close(); }
  assert.throws(() => links.patchAppInfoPlist(patched), /URL|registration/);
  assert.throws(() => links.patchAppInfoPlist(scenePlist.replace('$(PRODUCT_MODULE_NAME).SceneDelegate', 'OtherDelegate')), /Unsupported/);
  for (const invalid of ['{}', '<plist><array/></plist>', '<plist><dict/></plist>']) assert.throws(() => links.patchAppInfoPlist(invalid));
});

test('only the exact containing-app URL registration passes the bundle gate', () => {
  assert.equal(typeof links.hasExpectedAppURLTypes, 'function');
  const expected = [{ CFBundleURLName: 'jp.qleap.ifakerx.settings', CFBundleTypeRole: 'Viewer', CFBundleURLSchemes: ['jp.qleap.ifakerx'] }];
  assert.equal(links.hasExpectedAppURLTypes(expected), true);
  for (const invalid of [undefined, [], [...expected, ...expected], [{ ...expected[0], CFBundleURLSchemes: ['https'] }], [{ ...expected[0], extra: true }]]) {
    assert.equal(links.hasExpectedAppURLTypes(invalid), false);
  }
});

test('prepare installs scene forwarding and URL types without dropping the generated storyboard', async context => {
  const root = await fixture(context);
  await write(path.join(root, 'release/host/SceneDelegate.swift'), await fs.readFile(path.join(repository, 'release/host/SceneDelegate.swift')));
  const native = nativeRunner(root, []);
  const run = async (command, args, options) => {
    const result = await native(command, args, options);
    if (command === 'xcrun') {
      const generated = path.join(args[args.indexOf('--project-location') + 1], config.appName, config.appName);
      await write(path.join(generated, 'Info.plist'), scenePlist);
      await write(path.join(generated, 'SceneDelegate.swift'), 'import UIKit\n');
    }
    return result;
  };
  const report = await release.prepareRelease({ repositoryRoot: root, outputDir: path.join(root, 'prepared'), run });
  const host = path.join(root, 'prepared', report.projectRelativeDir, config.appName);
  const plist = await fs.readFile(path.join(host, 'Info.plist'), 'utf8');
  assert.match(plist, /CFBundleURLTypes/);
  assert.match(plist, /UISceneStoryboardFile/);
  assert.equal(await fs.readFile(path.join(host, 'SceneDelegate.swift'), 'utf8'), await fs.readFile(path.join(repository, 'release/host/SceneDelegate.swift'), 'utf8'));
});

test('release stages only the app launcher and rejects altered launcher bytes', async context => {
  const root = await fixture(context);
  const output = path.join(root, 'staged');
  await release.stageRelease({ repositoryRoot: root, outputDir: output });
  for (const filename of ['options.html', 'options.js', 'options.css']) {
    assert.equal(await fs.readFile(path.join(output, 'extension', filename), 'utf8'),
      await fs.readFile(path.join(root, 'release', filename), 'utf8'));
    await fs.appendFile(path.join(output, 'extension', filename), '\nchanged-launcher');
    await assert.rejects(release.validateExtension({ extensionDir: path.join(output, 'extension'), sourceDir: path.join(root, 'extension'), config }), /resource changed/i);
    await fs.copyFile(path.join(root, 'release', filename), path.join(output, 'extension', filename));
  }
  const html = await fs.readFile(path.join(output, 'extension/options.html'), 'utf8');
  assert.doesNotMatch(html, /<form|<input|exclude-list|site-list|Site settings/);
  for (const filename of ['options.html', 'options.js', 'options.css']) {
    const source = path.join(root, 'release', filename);
    const original = await fs.readFile(source);
    await fs.appendFile(source, '\nchanged-source');
    await assert.rejects(release.preflightRelease({ repositoryRoot: root }), /Unaudited app launcher/);
    await fs.writeFile(source, original);
  }
});
