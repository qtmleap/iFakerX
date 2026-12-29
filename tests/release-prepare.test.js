import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { validatePng } from '../scripts/release/preflight.mjs';
import { release, repository, config, privacy, png, write, fixture, prepare } from './helpers/release-fixtures.js';
import { PROJECT_TEXT, displayNameSetting, edit, projectFixture } from './helpers/checked-in-project.js';
import { HOST_SWIFT_FILES } from '../scripts/release/host-sources.mjs';
import { projectFingerprint, readProjectTargets, validateCheckedInProject } from '../scripts/release/checked-in-project.mjs';
import { parseProjectFile, parsePropertyList } from '../scripts/release/plist.mjs';

const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

test('prepare freezes the staged extension and the hashes of the checked-in project', async (context) => {
  const root = await fixture(context);
  const before = await projectFingerprint(root);
  const report = await prepare(root);
  assert.equal(report.phase, 'prepared');
  assert.equal(report.privacyIncluded, true);
  assert.equal(report.privacySha256, sha256(privacy));
  assert.deepEqual(report.hostLocalizations, { 'en.lproj/Localizable.strings': { test: 'Test' }, 'ja.lproj/Localizable.strings': { test: 'Test' } });
  assert.equal(report.hmeSourceFingerprint, undefined);
  assert.deepEqual(report.projectFingerprint, before);
  assert.deepEqual(await projectFingerprint(root), before, 'preparing leaves the project alone');
  assert.deepEqual((await fs.readdir(path.join(root, 'prepared'))).sort(), ['extension', 'report.json']);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(root, 'prepared/report.json'), 'utf8')), report);
  await assert.rejects(prepare(root), /exist/i);
});

test('prepare refuses a project that Xcode 27 converted, and a damaged one', async (context) => {
  const root = await fixture(context);
  const filename = path.join(root, PROJECT_TEXT);
  const source = await fs.readFile(filename, 'utf8');
  await fs.rename(filename, path.join(path.dirname(filename), 'project.xcproj'));
  await assert.rejects(prepare(root), /ENOENT.*project\.pbxproj/);
  for (const [damaged, expected] of [[source.slice(0, source.length / 2), /Unsupported project file syntax/], [`${source}\nextra`, /trailing content/], ['{}', /Unsupported checked-in project/]]) {
    await fs.writeFile(filename, damaged);
    await assert.rejects(release.prepareRelease({ repositoryRoot: root, outputDir: path.join(root, `damaged-${damaged.length}`) }), expected);
  }
});

test('the project and property list readers refuse duplicate keys and unknown syntax', () => {
  assert.deepEqual({ ...parseProjectFile('// !$*UTF8*$!\n{ a = "b \\"c\\""; /* note */ d = (e, "f g", ); }') }, { a: 'b "c"', d: ['e', 'f g'] });
  assert.throws(() => parseProjectFile('{ a = b; a = c; }'), /Duplicate project file key/);
  for (const source of ['{ a = b }', '{ a = ; }', '( a b )', '{ a = <00>; }', '']) assert.throws(() => parseProjectFile(source), /Unsupported project file syntax/, source);
  const plist = body => parsePropertyList(`<plist version="1.0">${body}</plist>`);
  assert.deepEqual(plist('<dict><key>a</key><true/><key>b</key><array><string>x &amp; y</string><integer>2</integer></array></dict>'), { a: true, b: ['x & y', 2] });
  assert.throws(() => plist('<dict><key>a</key><true/><key>a</key><false/></dict>'), /duplicate/);
  for (const body of ['', '<dict><key>a</key></dict>', '<dict/><dict/>', '<unknown>AA==</unknown>']) assert.throws(() => plist(body), /Unsupported/, body);
  assert.throws(() => parsePropertyList('{}'), /Unsupported property list/);
});

test('prepare includes the actual native launch flow, which reads both Safari API identifiers from Info.plist', async (context) => {
  const root = await fixture(context);
  for (const filename of HOST_SWIFT_FILES) await write(path.join(root, 'release/host', filename), await fs.readFile(path.join(repository, 'release/host', filename)));
  const source = await release.assembleHostSource({ repositoryRoot: root, target: 'app' });
  assert.match(source, /UIHostingController/);
  assert.doesNotMatch(source, /loadFileURL|WKWebView|import WebKit/);
  assert.match(source, /forInfoDictionaryKey: "IFakerXExtensionBundleIdentifier"/);
  assert.match(source, /getStateOfExtension\(withIdentifier: identifier\)/);
  assert.match(source, /openExtensionsSettings\(forIdentifiers: \[identifier\]\)/);
  assert.doesNotMatch(source, /jp\.qleap\.ifakerx\.Extension|__[A-Z_]+__/);
  const report = await prepare(root);
  const filename = 'release/host/App/ViewController.swift';
  assert.equal(report.projectFingerprint[filename], sha256(await fs.readFile(path.join(root, filename))));
  const { configurations } = readProjectTargets(await fs.readFile(path.join(root, PROJECT_TEXT), 'utf8'))[config.appName];
  for (const settings of Object.values(configurations)) assert.equal(settings.IFAKERX_EXTENSION_BUNDLE_ID, `${config.bundleId}.Extension`);
});

test('the project keeps the original alpha for in-app artwork while distribution icons stay opaque', async (context) => {
  const root = await fixture(context);
  const original = await fs.readFile(path.join(root, 'release/assets/icon-source.png'));
  await prepare(root);
  const catalogs = path.join(root, 'iFakerX/App/Assets.xcassets');
  for (const [catalog, bytes] of [['AppIcon.appiconset', png(1024)], ['LargeIcon.imageset', original]]) {
    const { images } = JSON.parse(await fs.readFile(path.join(catalogs, catalog, 'Contents.json'), 'utf8'));
    assert.deepEqual(images.map(image => image.filename), ['icon-1024.png'], catalog);
    assert.deepEqual(await fs.readFile(path.join(catalogs, catalog, 'icon-1024.png')), bytes, catalog);
  }
  assert.throws(() => validatePng(original, 1024), /Transparent/);
  assert.doesNotThrow(() => validatePng(original, 1024, { allowTransparency: true }));
  for (const size of [48, 96, 128, 1024]) {
    const icon = await fs.readFile(path.join(root, 'prepared/extension/icons', `icon-${size}.png`));
    validatePng(icon, size, { allowTransparency: true });
    assert.throws(() => validatePng(icon, size), /Transparent/);
  }
});

test('the asset catalogs hold exactly the audited icons', async (context) => {
  for (const [catalog, asset] of [['AppIcon.appiconset', 'icon-1024.png'], ['LargeIcon.imageset', 'icon-source.png']]) {
    const folder = `iFakerX/App/Assets.xcassets/${catalog}`;
    const mutations = [
      [root => fs.writeFile(path.join(root, folder, 'icon-1024.png'), 'other icon'), new RegExp(`differs from release/assets/${asset}`)],
      [root => fs.writeFile(path.join(root, folder, 'dark.png'), 'extra'), /Unexpected files/],
      [root => edit(root, `${folder}/Contents.json`, 'icon-1024.png', 'dark.png'), /Unexpected images/],
    ];
    for (const [mutate, expected] of mutations) {
      const root = await projectFixture(context);
      await validateCheckedInProject({ repositoryRoot: root, config });
      await mutate(root);
      await assert.rejects(validateCheckedInProject({ repositoryRoot: root, config }), expected, catalog);
    }
  }
});

test('preflight rejects missing or malformed in-app artwork without relaxing distribution icon checks', async (context) => {
  for (const [mutation, expected] of [['missing', /ENOENT.*icon-source/], ['wrong-size', /1024px/], ['corrupt', /Invalid PNG/]]) {
    const root = await fixture(context);
    const source = path.join(root, 'release/assets/icon-source.png');
    if (mutation === 'missing') await fs.unlink(source);
    if (mutation === 'wrong-size') await fs.writeFile(source, png(128, 0));
    if (mutation === 'corrupt') await fs.writeFile(source, 'not a PNG');
    await assert.rejects(release.preflightRelease({ repositoryRoot: root }), expected, mutation);
  }
});

test('a display name with special characters reaches the manifest unchanged', async (context) => {
  const root = await fixture(context);
  const displayName = 'iFakerX $& <Local>';
  await write(path.join(root, 'release/config.json'), JSON.stringify({ ...config, displayName }));
  for (const [suffix, pattern] of [['', /INFOPLIST_KEY_CFBundleDisplayName = "iFakerX Beta";/g], [' Extension', /INFOPLIST_KEY_CFBundleDisplayName = "iFakerX Beta Extension";/g]]) {
    const setting = displayNameSetting(`${displayName}${suffix}`);
    await edit(root, PROJECT_TEXT, pattern, () => setting);
  }
  await prepare(root);
  const manifest = JSON.parse(await fs.readFile(path.join(root, 'prepared/extension/manifest.json'), 'utf8'));
  assert.deepEqual([manifest.name, manifest.action.default_title], [displayName, displayName]);
});
