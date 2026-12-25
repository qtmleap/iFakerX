import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PRODUCT_FILES, ICON_SIZES, validateExtension, preflightRelease, fingerprint, sha256 } from './preflight.mjs';
import { REPORT_SCHEMA_VERSION } from './artifact-flavor.mjs';
import { patchProject } from './project.mjs';
import { patchAppInfoPlist, RELEASE_UI_FILES } from './app-links.mjs';
import { STANDALONE_APP_SOURCES } from './host-sources.mjs';
import { assembleHostSource, parseStrings, HOST_RESOURCE_FILES, HOST_LOCALE_FILES } from './host-assembly.mjs';
import { write, escapeHtml, reportTo, newOutput, runCommand, execute } from './release-io.mjs';

export async function stageRelease({ repositoryRoot, outputDir, configPath } = {}) {
  const destination = await newOutput(outputDir);
  const report = await preflightRelease({ repositoryRoot, configPath });
  const root = path.resolve(repositoryRoot);
  const extensionDir = path.join(destination, 'extension');
  for (const filename of PRODUCT_FILES) await write(path.join(extensionDir, filename), await fs.readFile(path.join(root, RELEASE_UI_FILES.includes(filename) ? 'release' : 'extension', filename)));
  await fs.cp(path.join(root, 'extension/data'), path.join(extensionDir, 'data'), { recursive: true, force: false, errorOnExist: true });
  for (const size of ICON_SIZES) await write(path.join(extensionDir, `icons/icon-${size}.png`), await fs.readFile(path.join(root, `release/assets/extension-icon-${size}.png`)));
  const manifestPath = path.join(extensionDir, 'manifest.json');
  const manifest = JSON.parse(await fs.readFile(path.join(root, 'release/manifest.json'), 'utf8'));
  await write(path.join(extensionDir, 'location-profile.js'), await fs.readFile(path.join(root, 'release/location-profile.js')));
  const builder = await import(pathToFileURL(path.join(root, 'extension/build.js')).href);
  const profile = { kind: 'permission-scoped-https' };
  await write(path.join(extensionDir, 'inline.js'), builder.buildInlineScript({ profile }));
  await write(path.join(extensionDir, 'background-entry.js'), builder.buildBackgroundScript({ profile }));
  manifest.name = report.config.displayName;
  manifest.action.default_title = report.config.displayName;
  manifest.version = report.config.version;
  manifest.icons = Object.fromEntries(ICON_SIZES.map((size) => [size, `icons/icon-${size}.png`]));
  await write(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  const validated = await validateExtension({ extensionDir, sourceDir: path.join(root, 'extension'), config: report.config });
  return reportTo(destination, { ...report, reportSchemaVersion: REPORT_SCHEMA_VERSION, artifactFlavor: 'standard', phase: 'staged', resources: validated.resources, appleValidation: 'not-run', upload: 'not-run', testFlight: 'not-released' });
}

async function directoriesWithProjectFile(candidates, appName, filename) {
  const matches = [];
  for (const candidate of candidates) {
    try {
      const info = await fs.lstat(path.join(candidate, `${appName}.xcodeproj`, filename));
      if (info.isFile() && !info.isSymbolicLink()) matches.push(candidate);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return matches;
}

async function generatedProject(projectParent, appName) {
  const candidates = [projectParent, path.join(projectParent, appName)];
  const matches = await directoriesWithProjectFile(candidates, appName, 'project.pbxproj');
  if (matches.length === 0 && (await directoriesWithProjectFile(candidates, appName, 'project.xcproj')).length > 0) {
    throw new Error('Packager created the Xcode 27+ project.xcproj layout, which is not yet supported. Select Xcode 26.x with xcode-select (or DEVELOPER_DIR) and prepare into a new output directory.');
  }
  if (matches.length !== 1) throw new Error('Packager did not create exactly one known project layout');
  return matches[0];
}

export async function prepareRelease({ repositoryRoot, outputDir, configPath, run = runCommand } = {}) {
  const staged = await stageRelease({ repositoryRoot, outputDir, configPath });
  const destination = path.resolve(outputDir);
  const root = path.resolve(repositoryRoot);
  const projectParent = path.join(destination, 'project');
  const config = staged.config;
  await execute(run, 'xcrun', ['safari-web-extension-packager', path.join(destination, 'extension'),
    '--project-location', projectParent, '--app-name', config.appName, '--bundle-identifier', config.bundleId,
    '--ios-only', '--copy-resources', '--no-open', '--no-prompt'], { cwd: root, logPath: path.join(destination, 'prepare.log') });
  const generated = await generatedProject(projectParent, config.appName);
  const projectFile = path.join(generated, `${config.appName}.xcodeproj/project.pbxproj`);
  await write(projectFile, patchProject(await fs.readFile(projectFile, 'utf8'), config));
  const host = path.join(generated, config.appName);
  const extension = path.join(generated, `${config.appName} Extension`);
  const targets = {
    'Main.html': path.join(host, 'Resources/Base.lproj/Main.html'),
    'Style.css': path.join(host, 'Resources/Style.css'),
    'ViewController.swift': path.join(host, 'ViewController.swift'),
    'SafariWebExtensionHandler.swift': path.join(extension, 'SafariWebExtensionHandler.swift'),
  };
  for (const filename of ['Main.html', 'Style.css']) {
    const source = await fs.readFile(path.join(root, 'release/host', filename), 'utf8');
    await write(targets[filename], source.replaceAll('__EXTENSION_BUNDLE_IDENTIFIER__', () => `${config.bundleId}.Extension`)
      .replaceAll('__DISPLAY_NAME__', () => filename === 'Main.html' ? escapeHtml(config.displayName) : config.displayName)
      .replaceAll('__VERSION__', () => config.version));
  }
  await write(targets['ViewController.swift'], await assembleHostSource({ repositoryRoot: root, config, target: 'app' }));
  await write(targets['SafariWebExtensionHandler.swift'], await assembleHostSource({ repositoryRoot: root, config, target: 'extension' }));
  for (const filename of STANDALONE_APP_SOURCES) {
    await write(path.join(host, filename), await fs.readFile(path.join(root, 'release/host', filename)));
  }
  const hostInfo = path.join(host, 'Info.plist');
  await write(hostInfo, patchAppInfoPlist(await fs.readFile(hostInfo, 'utf8')));
  const hostLocalizations = {};
  for (const filename of HOST_LOCALE_FILES) {
    const source = await fs.readFile(path.join(root, 'release/host', filename), 'utf8');
    hostLocalizations[filename] = parseStrings(source);
    await write(path.join(host, 'Resources', filename), source);
  }
  if (JSON.stringify(Object.keys(hostLocalizations[HOST_LOCALE_FILES[0]])) !== JSON.stringify(Object.keys(hostLocalizations[HOST_LOCALE_FILES[1]]))) throw new Error('Native localization keys differ');
  for (const [filename, target] of [['App.entitlements', host], ['Extension.entitlements', extension]]) {
    const source = (await fs.readFile(path.join(root, 'release/host', filename), 'utf8')).replaceAll('__APP_GROUP_IDENTIFIER__', () => `group.${config.bundleId}`);
    if (/__[A-Z_]+__/.test(source)) throw new Error('Unresolved entitlement placeholder');
    await write(path.join(target, filename), source);
  }
  const privacy = await fs.readFile(path.join(root, 'release/PrivacyInfo.xcprivacy'));
  for (const folder of [path.join(host, 'Resources'), path.join(extension, 'Resources')]) await write(path.join(folder, 'PrivacyInfo.xcprivacy'), privacy);
  const appIcons = path.join(host, 'Assets.xcassets/AppIcon.appiconset');
  await fs.rm(appIcons, { recursive: true, force: true });
  await write(path.join(appIcons, 'icon-1024.png'), await fs.readFile(path.join(root, 'release/assets/icon-1024.png')));
  await write(path.join(appIcons, 'Contents.json'), `${JSON.stringify({ images: [{ filename: 'icon-1024.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }], info: { author: 'xcode', version: 1 } }, null, 2)}\n`);
  await write(path.join(host, 'Resources/Icon.png'), await fs.readFile(path.join(root, 'release/assets/icon-128.png')));
  const largeIcon = path.join(host, 'Assets.xcassets/LargeIcon.imageset');
  await write(path.join(largeIcon, 'icon-1024.png'), await fs.readFile(path.join(root, 'release/assets/icon-source.png')));
  await write(path.join(largeIcon, 'Contents.json'), `${JSON.stringify({ images: [{ filename: 'icon-1024.png', idiom: 'universal', scale: '1x' }], info: { author: 'xcode', version: 1 } }, null, 2)}\n`);
  const copiedResources = await fingerprint(path.join(extension, 'Resources'));
  const expectedResources = { ...staged.resources, 'PrivacyInfo.xcprivacy': sha256(privacy) };
  if (JSON.stringify(copiedResources) !== JSON.stringify(Object.fromEntries(Object.entries(expectedResources).sort(([first], [second]) => first.localeCompare(second, 'en'))))) {
    const entries = Object.entries(copiedResources);
    if (entries.length !== Object.keys(expectedResources).length || entries.some(([filename, hash]) => expectedResources[filename] !== hash)) throw new Error('Generated extension resources differ from staged resources');
  }
  return reportTo(destination, { ...staged, reportSchemaVersion: REPORT_SCHEMA_VERSION, artifactFlavor: 'standard', phase: 'prepared', privacyIncluded: true,
    privacySha256: sha256(privacy), projectRelativeDir: path.relative(destination, generated), hostLocalizations,
    hostResources: Object.fromEntries(await Promise.all(HOST_RESOURCE_FILES.map(async (filename) => [filename, sha256(await fs.readFile(path.join(host, 'Resources', filename)))]))),
    projectFingerprint: await fingerprint(generated) });
}
