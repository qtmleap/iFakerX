import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { validatePng } from '../scripts/release/preflight.mjs';
import { release, repository, config, privacy, png, write, fixture, projectTemplate, nativeRunner } from './helpers/release-fixtures.js';
import { HOST_SWIFT_FILES } from '../scripts/release/host-sources.mjs';

test('prepare uses a fresh copied project and fills host icons and both privacy manifests', async (context) => {
  assert.equal(typeof release.prepareRelease, 'function');
  const root = await fixture(context);
  const calls = [];
  const report = await release.prepareRelease({ repositoryRoot: root, outputDir: path.join(root, 'prepared'), run: nativeRunner(root, calls) });
  assert.equal(report.phase, 'prepared');
  assert.equal(report.privacyIncluded, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, 'xcrun');
  for (const flag of ['safari-web-extension-packager', '--ios-only', '--copy-resources', '--no-open', '--no-prompt']) assert.ok(calls[0].args.includes(flag), flag);
  assert.equal(calls[0].args.includes('--force'), false);
  const generated = path.join(root, 'prepared', report.projectRelativeDir);
  const catalog = JSON.parse(await fs.readFile(path.join(generated, `${config.appName}/Assets.xcassets/AppIcon.appiconset/Contents.json`)));
  assert.deepEqual(catalog.images, [{ filename: 'icon-1024.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }]);
  assert.deepEqual((await fs.readdir(path.join(generated, `${config.appName}/Assets.xcassets/AppIcon.appiconset`))).sort(), ['Contents.json', 'icon-1024.png']);
  const largeIcon = JSON.parse(await fs.readFile(path.join(generated, `${config.appName}/Assets.xcassets/LargeIcon.imageset/Contents.json`)));
  assert.equal(largeIcon.images[0].filename, 'icon-1024.png');
  assert.match(await fs.readFile(path.join(generated, `${config.appName}/ViewController.swift`), 'utf8'), /jp\.ifakerx\.probe\.Extension/);
  assert.match(await fs.readFile(path.join(generated, `${config.appName}/Resources/Base.lproj/Main.html`), 'utf8'), /iFakerX Beta 0\.1\.0/);
  assert.deepEqual(Object.keys(report.hostResources).sort(), ['Base.lproj/Main.html', 'Style.css']);
  const handler = await fs.readFile(path.join(generated, `${config.appName} Extension/SafariWebExtensionHandler.swift`), 'utf8');
  assert.match(handler, /completeRequest\(returningItems: nil\)/);
  assert.doesNotMatch(handler, /os_log|userInfo|SFExtensionMessageKey/);
  for (const relative of [`${config.appName}/Resources/PrivacyInfo.xcprivacy`, `${config.appName} Extension/Resources/PrivacyInfo.xcprivacy`]) assert.equal(await fs.readFile(path.join(generated, relative), 'utf8'), privacy);
  await assert.rejects(release.prepareRelease({ repositoryRoot: root, outputDir: path.join(root, 'prepared'), run: nativeRunner(root, calls) }), /exist/i);
  assert.equal(calls.length, 1);
});

test('prepare says that Xcode 26.x is required when the packager writes the Xcode 27 project layout', async (context) => {
  for (const layout of [[], [config.appName]]) {
    const root = await fixture(context);
    const run = async (_command, args) => {
      const parent = args[args.indexOf('--project-location') + 1];
      await write(path.join(parent, ...layout, `${config.appName}.xcodeproj/project.xcproj`), '{}\n');
      return { code: 0 };
    };
    await assert.rejects(release.prepareRelease({ repositoryRoot: root, outputDir: path.join(root, 'prepared'), run }),
      { message: /Xcode 27\+ project\.xcproj layout, which is not yet supported.*Xcode 26\.x/ });
  }
});

test('prepare keeps the generic layout error when the packager writes no project file', async (context) => {
  const root = await fixture(context);
  await assert.rejects(release.prepareRelease({ repositoryRoot: root, outputDir: path.join(root, 'prepared'), run: async () => ({ code: 0 }) }),
    { message: 'Packager did not create exactly one known project layout' });
});

test('prepare includes the actual native launch flow and resolves both Safari API identifiers', async (context) => {
  const root = await fixture(context);
  for (const filename of HOST_SWIFT_FILES) await write(path.join(root, 'release/host', filename), await fs.readFile(path.join(repository, 'release/host', filename)));
  const source = await release.assembleHostSource({ repositoryRoot: root, config, target: 'app' });
  assert.match(source, /UIHostingController/);
  assert.doesNotMatch(source, /loadFileURL/);
  const report = await release.prepareRelease({ repositoryRoot: root, outputDir: path.join(root, 'prepared'), run: nativeRunner(root, []) });
  const relative = `${config.appName}/ViewController.swift`;
  const generated = await fs.readFile(path.join(root, 'prepared', report.projectRelativeDir, relative), 'utf8');
  assert.equal(generated, await release.assembleHostSource({ repositoryRoot: root, config, target: 'app' }));
  assert.equal((generated.match(/jp\.ifakerx\.probe\.Extension/g) || []).length, 2);
  assert.equal(report.projectFingerprint[relative], crypto.createHash('sha256').update(generated).digest('hex'));
});

test('prepare preserves original alpha for in-app artwork while distribution icons stay opaque', async (context) => {
  const root = await fixture(context);
  const original = await fs.readFile(path.join(root, 'release/assets/icon-source.png'));
  const report = await release.prepareRelease({ repositoryRoot: root, outputDir: path.join(root, 'prepared'), run: nativeRunner(root, []) });
  const asset = path.join(root, 'prepared', report.projectRelativeDir, `${config.appName}/Assets.xcassets/LargeIcon.imageset`);
  const catalog = JSON.parse(await fs.readFile(path.join(asset, 'Contents.json')));
  const image = await fs.readFile(path.join(asset, catalog.images[0].filename));
  assert.deepEqual(image, original, 'In-app artwork must not have the black matte used for distribution icons');
  assert.throws(() => validatePng(original, 1024), /Transparent/);
  assert.doesNotThrow(() => validatePng(original, 1024, { allowTransparency: true }));
  for (const size of [48, 96, 128, 1024]) {
    const icon = await fs.readFile(path.join(root, 'prepared/extension/icons', `icon-${size}.png`));
    validatePng(icon, size, { allowTransparency: true });
    assert.throws(() => validatePng(icon, size), /Transparent/);
  }
});

test('preflight rejects missing or malformed in-app artwork without relaxing distribution icon checks', async (context) => {
  for (const mutation of ['missing', 'wrong-size', 'corrupt']) {
    const root = await fixture(context);
    const source = path.join(root, 'release/assets/icon-source.png');
    if (mutation === 'missing') await fs.unlink(source);
    if (mutation === 'wrong-size') await fs.writeFile(source, png(128, 0));
    if (mutation === 'corrupt') await fs.writeFile(source, 'not a PNG');
    await assert.rejects(release.preflightRelease({ repositoryRoot: root }));
  }
});

test('project patch supports the packager nested extension Resources group without adding privacy to the wrong group', () => {
  const nested = projectTemplate()
    .replace('\t\t\t\tDDDDDDDDDDDDDDDDDDDDDDDD /* manifest.json */,', '\t\t\t\t333333333333333333333333 /* Resources */,\n\t\t\t\t444444444444444444444444 /* SafariWebExtensionHandler.swift */,')
    .replace('/* End PBXGroup section */', '\t\t333333333333333333333333 /* Resources */ = {\n\t\t\tisa = PBXGroup;\n\t\t\tchildren = (\n\t\t\t\tDDDDDDDDDDDDDDDDDDDDDDDD /* manifest.json */,\n\t\t\t);\n\t\t\tname = Resources;\n\t\t\tpath = "iFakerXBeta Extension";\n\t\t\tsourceTree = SOURCE_ROOT;\n\t\t};\n/* End PBXGroup section */');
  const patched = release.patchProject(nested, config);
  assert.match(patched, /CCCCCCCCCCCCCCCCCCCCCCCC \/\* iFakerXBeta Extension \*\/ = \{[\s\S]*?FACADE000000000000000004 \/\* PrivacyInfo\.xcprivacy \*\//);
  assert.equal((patched.match(/PrivacyInfo\.xcprivacy in Resources \*\//g) || []).length, 4);
});

test('trusted host token replacement keeps literal dollars and escapes display names for HTML', async (context) => {
  const root = await fixture(context);
  await write(path.join(root, 'release/config.json'), JSON.stringify({ ...config, displayName: 'iFakerX $& <Local>' }));
  const report = await release.prepareRelease({ repositoryRoot: root, outputDir: path.join(root, 'prepared'), run: nativeRunner(root, []) });
  const html = await fs.readFile(path.join(root, 'prepared', report.projectRelativeDir, `${config.appName}/Resources/Base.lproj/Main.html`), 'utf8');
  assert.match(html, /iFakerX \$&amp; &lt;Local&gt; 0\.1\.0/);
  assert.doesNotMatch(html, /__DISPLAY_NAME__|__VERSION__|<Local>/);
});
