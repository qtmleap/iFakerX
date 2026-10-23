import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { validatePng } from '../scripts/release/preflight.mjs';
import { release, config, write, fixture, nativeRunner, stagedWithModifiedBundles, hmeStrings, archivedStandard } from './helpers/release-fixtures.js';

test('reports carry schema 2 and the standard flavor in every phase', async (context) => {
  const root = await fixture(context);
  const run = nativeRunner(root, []);
  assert.deepEqual([(await release.preflightRelease({ repositoryRoot: root })).artifactFlavor, (await release.preflightRelease({ repositoryRoot: root })).reportSchemaVersion], ['standard', 2]);
  const prepared = await release.prepareRelease({ repositoryRoot: root, outputDir: path.join(root, 'prepared'), run });
  const archived = await release.archiveRelease({ preparedDir: path.join(root, 'prepared'), outputDir: path.join(root, 'archived'), run });
  const exported = await release.exportRelease({ archiveDir: path.join(root, 'archived'), outputDir: path.join(root, 'exported'), run });
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(root, 'prepared/report.json'))).artifactFlavor, 'standard');
  for (const report of [prepared, archived, exported]) assert.deepEqual([report.reportSchemaVersion, report.artifactFlavor], [2, 'standard']);
});

test('archive and export reject missing unknown experimental or legacy report flavors before any command or output', async (context) => {
  const variants = [
    ['missing flavor', (report) => { delete report.artifactFlavor; }],
    ['unknown flavor', (report) => { report.artifactFlavor = 'debug-other'; }],
    ['non-string flavor', (report) => { report.artifactFlavor = ['standard']; }],
    ['experimental flavor', (report) => { report.artifactFlavor = 'debug-hme'; }],
    ['missing schema', (report) => { delete report.reportSchemaVersion; }],
    ['old schema', (report) => { report.reportSchemaVersion = 1; }],
    ['future schema', (report) => { report.reportSchemaVersion = 3; }],
  ];
  for (const [name, mutate] of variants) {
    const root = await fixture(context);
    const run = nativeRunner(root, []);
    await release.prepareRelease({ repositoryRoot: root, outputDir: path.join(root, 'prepared'), run });
    await release.archiveRelease({ preparedDir: path.join(root, 'prepared'), outputDir: path.join(root, 'archived'), run });
    for (const directory of ['prepared', 'archived']) {
      const reportPath = path.join(root, directory, 'report.json');
      const original = await fs.readFile(reportPath, 'utf8');
      const report = JSON.parse(original);
      mutate(report);
      await fs.writeFile(reportPath, JSON.stringify(report));
      const calls = [];
      const counted = async (command, args, options) => { calls.push(command); return run(command, args, options); };
      const attempt = directory === 'prepared'
        ? release.archiveRelease({ preparedDir: path.join(root, 'prepared'), outputDir: path.join(root, 'blocked-archive'), run: counted })
        : release.exportRelease({ archiveDir: path.join(root, 'archived'), outputDir: path.join(root, 'blocked-export'), run: counted });
      await assert.rejects(attempt, /flavor|schema/i, `${name}/${directory}`);
      assert.deepEqual(calls, [], `${name}/${directory}`);
      await assert.rejects(fs.access(path.join(root, directory === 'prepared' ? 'blocked-archive' : 'blocked-export')), undefined, `${name}/${directory}`);
      await fs.writeFile(reportPath, original);
    }
  }
});

test('standard artifacts reject experiment content disguised as standard in binaries javascript and resources', async (context) => {
  for (const mutation of ['app-binary', 'extension-binary', 'extension-js', 'extra-localization', 'extension-localization']) {
    const root = await fixture(context);
    const native = nativeRunner(root, []);
    await release.prepareRelease({ repositoryRoot: root, outputDir: path.join(root, 'prepared'), run: native });
    const run = async (command, args, options) => {
      const result = await native(command, args, options);
      if (command === 'xcodebuild' && args.includes('archive')) {
        const app = path.join(args[args.indexOf('-archivePath') + 1], `Products/Applications/${config.appName}.app`);
        const extension = path.join(app, `PlugIns/${config.appName} Extension.appex`);
        if (mutation === 'app-binary') await write(path.join(app, config.appName), 'binary NativeHmeBridge hme-journal.v1.json');
        if (mutation === 'extension-binary') await write(path.join(extension, `${config.appName} Extension`), 'binary IFAKERX_HME_EXPERIMENT');
        if (mutation === 'extension-js') {
          const report = JSON.parse(await fs.readFile(path.join(root, 'prepared/report.json'), 'utf8'));
          const content = `${await fs.readFile(path.join(extension, 'inline.js'), 'utf8')}\nconst c = "ifakerx-hme";`;
          await fs.writeFile(path.join(extension, 'inline.js'), content);
          report.resources['inline.js'] = crypto.createHash('sha256').update(content).digest('hex');
          await fs.writeFile(path.join(root, 'prepared/report.json'), JSON.stringify(report));
        }
        if (mutation === 'extra-localization') for (const language of ['en', 'ja']) await write(path.join(app, `${language}.lproj/ExperimentalHme.strings`), '"hme" = "x";\n');
        if (mutation === 'extension-localization') await write(path.join(extension, 'en.lproj/ExperimentalHme.strings'), '"hme" = "x";\n');
      }
      return result;
    };
    await assert.rejects(release.archiveRelease({ preparedDir: path.join(root, 'prepared'), outputDir: path.join(root, 'archived'), run }), undefined, mutation);
    await assert.rejects(fs.access(path.join(root, 'archived/report.json')), undefined, mutation);
  }
});

test('Safari localized manifest descriptions accept 112 characters and reject 113 in every locale', async (context) => {
  const root = await fixture(context);
  const extensionDir = path.join(root, 'extension');
  const manifestPath = path.join(extensionDir, 'manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  for (const key of ['extension_description', 'extension_description_local_test']) {
    manifest.description = `__MSG_${key}__`;
    await write(manifestPath, JSON.stringify(manifest));
    for (const language of ['en', 'ja']) {
      const filename = path.join(extensionDir, `_locales/${language}/messages.json`);
      const catalog = JSON.parse(await fs.readFile(filename, 'utf8'));
      catalog[key].message = 'a'.repeat(113);
      await write(filename, JSON.stringify(catalog));
      await assert.rejects(release.validateExtension({ extensionDir }), /Manifest description exceeds 112 characters/);
      catalog[key].message = 'a'.repeat(112);
      await write(filename, JSON.stringify(catalog));
      await release.validateExtension({ extensionDir });
    }
  }
});

test('validateExtensionWithBuilder checks supplied inline and background builders while the public validator keeps the fixed builder', async (context) => {
  const { extensionDir, sourceDir, builder, staged, inline, background } = await stagedWithModifiedBundles(context);
  assert.equal(typeof release.validateExtensionWithBuilder, 'function');
  const profileArgs = { extensionDir, sourceDir, config: staged.config };
  const supplied = { buildInlineScript: () => inline, buildBackgroundScript: () => background };
  const result = await release.validateExtensionWithBuilder({ ...profileArgs, ...supplied });
  assert.equal(result.addressRows, 47);
  assert.equal(typeof result.resources['inline.js'], 'string');
  await assert.rejects(release.validateExtension(profileArgs), /Stale generated inline bundle/);
  await assert.rejects(release.validateExtensionWithBuilder({ ...profileArgs, ...supplied, buildInlineScript: () => `${inline}x` }), /Stale generated inline bundle/);
  await assert.rejects(release.validateExtensionWithBuilder({ ...profileArgs, ...supplied, buildBackgroundScript: () => `${background}x` }), /Stale generated background bundle/);
  await assert.rejects(release.validateExtensionWithBuilder({ ...profileArgs, buildInlineScript: supplied.buildInlineScript }), /builder functions/);
  await write(path.join(extensionDir, 'popup.js'), `${await fs.readFile(path.join(extensionDir, 'popup.js'), 'utf8')}\n//changed`);
  await assert.rejects(release.validateExtensionWithBuilder({ ...profileArgs, ...supplied }), /Staged resource changed: popup\.js/);
  await write(path.join(extensionDir, 'popup.js'), await fs.readFile(path.join(sourceDir, 'popup.js')));
  await write(path.join(extensionDir, 'extra-hme.js'), 'x');
  await assert.rejects(release.validateExtensionWithBuilder({ ...profileArgs, ...supplied }), /whitelist/);
  await fs.rm(path.join(extensionDir, 'extra-hme.js'));
  await write(path.join(extensionDir, 'manifest.json'), (await fs.readFile(path.join(extensionDir, 'manifest.json'), 'utf8')).replace('"scripting"', '"scripting", "tabs"'));
  await assert.rejects(release.validateExtensionWithBuilder({ ...profileArgs, ...supplied }), /permissions/i);
  assert.equal(typeof builder.buildInlineScript, 'function');
});

test('native bundle validation admits debug-hme only for development with exactly the two experimental localizations', async (context) => {
  const { app, run, report, experimental } = await archivedStandard(context);
  const extraFiles = async () => { for (const language of ['en', 'ja']) await write(path.join(app, `${language}.lproj/ExperimentalHme.strings`), hmeStrings[language]); };
  assert.equal(await release.validateNativeBundle({ appPath: app, report, run }), true);
  assert.equal(await release.validateNativeBundle({ appPath: app, report, run, development: true }), true);
  await assert.rejects(release.validateNativeBundle({ appPath: app, report: experimental, run, development: true }), /ENOENT|localization/i);
  await assert.rejects(release.validateNativeBundle({ appPath: app, report: experimental, run }), /flavor/i);
  await extraFiles();
  assert.equal(await release.validateNativeBundle({ appPath: app, report: experimental, run, development: true }), true);
  await assert.rejects(release.validateNativeBundle({ appPath: app, report: experimental, run }), /flavor/i);
  await assert.rejects(release.validateNativeBundle({ appPath: app, report, run, development: true }), /localization|Unexpected containing app resource/i);
  await assert.rejects(release.validateNativeBundle({ appPath: app, report: { ...experimental, artifactFlavor: 'other' }, run, development: true }), /flavor/i);
  await assert.rejects(release.validateNativeBundle({ appPath: app, report: { ...experimental, reportSchemaVersion: undefined }, run, development: true }), /schema/i);
  await write(path.join(app, 'fr.lproj/ExperimentalHme.strings'), hmeStrings.en);
  await assert.rejects(release.validateNativeBundle({ appPath: app, report: experimental, run, development: true }), /Unexpected containing app resource/);
  await fs.rm(path.join(app, 'fr.lproj'), { recursive: true });
  await write(path.join(app, 'en.lproj/ExperimentalHme.strings'), hmeStrings.en.replace('Use', 'Tampered'));
  await assert.rejects(release.validateNativeBundle({ appPath: app, report: experimental, run, development: true }), /localization mismatch/i);
});

test('debug-hme extension resources stay on the standard allowlist and only inline and background may differ', async (context) => {
  const { app, run, experimental } = await archivedStandard(context);
  for (const language of ['en', 'ja']) await write(path.join(app, `${language}.lproj/ExperimentalHme.strings`), hmeStrings[language]);
  const extension = path.join(app, `PlugIns/${config.appName} Extension.appex`);
  const inline = `${await fs.readFile(path.join(extension, 'inline.js'), 'utf8')}\n//ifakerx-hme experiment\n`;
  await fs.writeFile(path.join(extension, 'inline.js'), inline);
  const changed = { ...experimental, resources: { ...experimental.resources, 'inline.js': crypto.createHash('sha256').update(inline).digest('hex') } };
  assert.equal(await release.validateNativeBundle({ appPath: app, report: changed, run, development: true }), true);
  await write(path.join(extension, 'hme-extra.js'), 'x');
  await assert.rejects(release.validateNativeBundle({ appPath: app, report: { ...changed, resources: { ...changed.resources, 'hme-extra.js': crypto.createHash('sha256').update('x').digest('hex') } }, run, development: true }), /allowlist/i);
  await assert.rejects(release.validateNativeBundle({ appPath: app, report: experimental, run, development: true }), /resource/i);
});
