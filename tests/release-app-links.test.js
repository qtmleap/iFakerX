import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { release, fixture, prepare, config, write, repository } from './helpers/release-fixtures.js';
import { edit, projectFixture } from './helpers/checked-in-project.js';
import { validateCheckedInProject } from '../scripts/release/checked-in-project.mjs';
import { parsePropertyList } from '../scripts/release/plist.mjs';

const links = await import('../scripts/release/app-links.mjs').catch(() => ({}));
const APP_INFO = 'iFakerX/App/Info.plist', EXTENSION_INFO = 'iFakerX/Extension/Info.plist';

test('the app registers its Settings URL once, starts with SceneDelegate and has no storyboard', async () => {
  const info = parsePropertyList(await fs.readFile(path.join(repository, APP_INFO), 'utf8'));
  assert.deepEqual(info.CFBundleURLTypes, [{ CFBundleTypeRole: 'Viewer', CFBundleURLName: 'jp.qleap.ifakerx.settings', CFBundleURLSchemes: ['jp.qleap.ifakerx'] }]);
  assert.equal(info.UIApplicationSceneManifest.UIApplicationSupportsMultipleScenes, false);
  assert.deepEqual(info.UIApplicationSceneManifest.UISceneConfigurations.UIWindowSceneSessionRoleApplication,
    [{ UISceneConfigurationName: 'Default Configuration', UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate' }]);
  assert.equal(Object.hasOwn(parsePropertyList(await fs.readFile(path.join(repository, EXTENSION_INFO), 'utf8')), 'CFBundleURLTypes'), false);
});

test('project validation rejects a changed URL registration, scene delegate or extension declaration', async context => {
  const registration = /\t<key>CFBundleURLTypes<\/key>\n\t<array>[\s\S]*?\n\t<\/array>\n/;
  const added = key => [/<dict>\n/, `<dict>\n\t${key}\n`];
  for (const [filename, [pattern, replacement], expected] of [
    [APP_INFO, [registration, '$&$&'], /duplicate property list key/],
    [APP_INFO, [registration, ''], /Settings URL registration/],
    [APP_INFO, ['<string>jp.qleap.ifakerx</string>', '<string>https</string>'], /Settings URL registration/],
    [APP_INFO, ['<string>jp.qleap.ifakerx</string>', '$&<string>other</string>'], /Settings URL registration/],
    [APP_INFO, ['$(PRODUCT_MODULE_NAME).SceneDelegate', 'OtherDelegate'], /SceneDelegate and no storyboard/],
    [APP_INFO, [/<key>UISceneDelegateClassName<\/key>/, '<key>UISceneStoryboardFile</key><string>Main</string>$&'], /SceneDelegate and no storyboard/],
    [APP_INFO, added('<key>UIMainStoryboardFile</key><string>Main</string>'), /SceneDelegate and no storyboard/],
    [APP_INFO, ['$(IFAKERX_EXTENSION_BUNDLE_ID)', '$(UNKNOWN)'], /app Info\.plist value: IFakerXExtensionBundleIdentifier/],
    [APP_INFO, ['$(IFAKERX_APP_GROUP_ID)', 'group.jp.other.publisher'], /app Info\.plist value: IFakerXAppGroupIdentifier/],
    [APP_INFO, added('<key>ITSAppUsesNonExemptEncryption</key><false/>'), /app Info\.plist value: ITSAppUsesNonExemptEncryption/],
    [EXTENSION_INFO, ['$(IFAKERX_APP_GROUP_ID)', 'group.jp.other.publisher'], /extension Info\.plist value: IFakerXAppGroupIdentifier/],
    [EXTENSION_INFO, added('<key>CFBundleURLTypes</key><array/>'), /must not register/],
    [EXTENSION_INFO, ['com.apple.Safari.web-extension', 'com.apple.widgetkit-extension'], /Safari extension declaration/],
    [EXTENSION_INFO, ['.SafariWebExtensionHandler', '.OtherHandler'], /Safari extension declaration/],
  ]) {
    const root = await projectFixture(context);
    await edit(root, filename, pattern, typeof replacement === 'string' && pattern.toString().includes('$(') ? () => replacement : replacement);
    await assert.rejects(validateCheckedInProject({ repositoryRoot: root, config }), expected, `${filename} ${pattern}`);
  }
});

test('only the exact containing-app URL registration passes the bundle gate', () => {
  assert.equal(typeof links.hasExpectedAppURLTypes, 'function');
  const expected = [{ CFBundleURLName: 'jp.qleap.ifakerx.settings', CFBundleTypeRole: 'Viewer', CFBundleURLSchemes: ['jp.qleap.ifakerx'] }];
  assert.equal(links.hasExpectedAppURLTypes(expected), true);
  for (const invalid of [undefined, [], [...expected, ...expected], [{ ...expected[0], CFBundleURLSchemes: ['https'] }], [{ ...expected[0], extra: true }]]) {
    assert.equal(links.hasExpectedAppURLTypes(invalid), false);
  }
});

test('prepare records the scene forwarding and URL registration that ship', async context => {
  const root = await fixture(context);
  const scene = await fs.readFile(path.join(repository, 'release/host/SceneDelegate.swift'), 'utf8');
  await write(path.join(root, 'release/host/SceneDelegate.swift'), scene);
  const { projectFingerprint } = await prepare(root);
  for (const filename of ['release/host/SceneDelegate.swift', APP_INFO, EXTENSION_INFO]) {
    assert.equal(projectFingerprint[filename], createHash('sha256').update(await fs.readFile(path.join(root, filename))).digest('hex'), filename);
  }
  assert.match(scene, /window\.rootViewController = ViewController\(\)/);
  assert.match(scene, /urlContexts\.first\(where: \{ HostAppLink\.isSettings\(\$0\.url\) \}\)/);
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
