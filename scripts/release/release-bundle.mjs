import fs from 'node:fs/promises';
import path from 'node:path';
import { STAGED_RESOURCE_FILES, validateConfig, listFiles, sha256 } from './preflight.mjs';
import { validateArtifactFlavor, hostLocaleFilesFor, findExperimentMarkers, findForbiddenHmeMarkers, validatePublicHmePayload } from './artifact-flavor.mjs';
import { APP_NATIVE_FILES, isPackageResource } from './host-assembly.mjs';
import { write, runCommand, execute } from './release-io.mjs';
import { parsePropertyList } from './plist.mjs';
import { hasExpectedAppURLTypes } from './app-links.mjs';
import { validateKeyboardManifest, validateKeyboardResources, validateKeyboardInfo, keyboardBundleEntries, KEYBOARD_TARGET, KEYBOARD_NATIVE_FILES } from './keyboard-contract.mjs';

export async function readPlistJson(run, args, label, options) {
  const result = await run('plutil', args, options);
  if (result?.code === 0) return JSON.parse(result.stdout);
  const detail = `${result?.stderr || ''}\n${result?.stdout || ''}`.trim().split(/\r?\n/)[0]?.slice(0, 200);
  if (args.includes('json') && /invalid object in plist for destination format/i.test(detail || '')) {
    const xml = await run('plutil', args.map((arg) => (arg === 'json' ? 'xml1' : arg)), options);
    if (xml?.code === 0) return parsePropertyList(xml.stdout);
  }
  throw new Error(`plutil failed (${label}) with exit code ${result?.code ?? 'unknown'}${detail ? `: ${detail}` : ''}`);
}

export async function validateNativeBundle({ appPath, report, run = runCommand, logDir, development = false, artifactFlavor = 'standard', keyboard = false }) {
  if (typeof keyboard !== 'boolean') throw new Error('Invalid keyboard opt-in');
  if (!['standard', 'public-hme'].includes(artifactFlavor) || development && artifactFlavor !== 'standard') throw new Error('Invalid native artifact flavor');
  const flavor = validateArtifactFlavor(report, development ? ['standard', 'debug-hme'] : [artifactFlavor]);
  const config = validateConfig(report.config);
  const keyboardManifest = keyboard && development && flavor === 'debug-hme' ? validateKeyboardManifest(report) : null;
  if (keyboard && !keyboardManifest || !keyboard && report.keyboard) throw new Error('Keyboard requires explicit debug-hme development verification');
  const localeFiles = hostLocaleFilesFor(flavor);
  const extensions = await fs.readdir(path.join(appPath, 'PlugIns'));
  const expectedExtensions = [`${config.appName} Extension.appex`, ...(keyboardManifest ? [`${KEYBOARD_TARGET}.appex`] : [])].sort();
  if (JSON.stringify(extensions.sort()) !== JSON.stringify(expectedExtensions)) throw new Error('Unexpected embedded extension');
  const extension = path.join(appPath, 'PlugIns', `${config.appName} Extension.appex`);
  const allFiles = await listFiles(appPath);
  const debugFiles = [`${config.appName}.debug.dylib`, `PlugIns/${config.appName} Extension.appex/${config.appName} Extension.debug.dylib`];
  if (allFiles.some((filename) => /(?:\.debug|__preview)\.dylib$|(?:^|\/)(?:build\.[jt]s|bun-worker\.ts|package\.json|tsconfig\.json)$|\.[cm]?ts$/.test(filename) && !(development && debugFiles.includes(filename)))) throw new Error('Debug dylib or tooling found in archive');
  if (!report.hostLocalizations || JSON.stringify(Object.keys(report.hostLocalizations).sort()) !== JSON.stringify([...localeFiles].sort())) throw new Error('Missing native localization dictionaries');
  for (const [filename, expected] of Object.entries(report.hostLocalizations)) {
    const compiled = await readPlistJson(run, ['-convert', 'json', '-o', '-', path.join(appPath, filename)], filename);
    if (JSON.stringify(Object.fromEntries(Object.entries(compiled).sort())) !== JSON.stringify(expected)) throw new Error(`Native localization mismatch: ${filename}`);
  }
  for (let index = 0; index < localeFiles.length; index += 2) {
    if (JSON.stringify(Object.keys(report.hostLocalizations[localeFiles[index]]).sort()) !== JSON.stringify(Object.keys(report.hostLocalizations[localeFiles[index + 1]]).sort())) throw new Error('Native localization keys differ');
  }
  const appFiles = new Set([...APP_NATIVE_FILES, ...localeFiles, config.appName, ...(development ? debugFiles : [])]);
  if (keyboardManifest) for (const filename of [...KEYBOARD_NATIVE_FILES, ...Object.keys(keyboardManifest.resources), ...Object.keys(keyboardManifest.localizations)]) appFiles.add(`PlugIns/${KEYBOARD_TARGET}.appex/${filename}`);
  const extensionPrefix = `PlugIns/${config.appName} Extension.appex/`;
  if (allFiles.some((filename) => !filename.startsWith(extensionPrefix) && !appFiles.has(filename) && !isPackageResource(filename))) throw new Error('Unexpected containing app resource');
  const bundles = keyboardManifest ? keyboardBundleEntries(appPath, config) : [['app', appPath, config.bundleId], ['extension', extension, `${config.bundleId}.Extension`]];
  for (const [kind, directory, bundleId] of bundles) {
    const info = await readPlistJson(run, ['-convert', 'json', '-o', '-', path.join(directory, 'Info.plist')], `${kind} Info.plist`, { logPath: logDir && path.join(logDir, `${kind}-info.log`) });
    if (info.CFBundleIdentifier !== bundleId || info.CFBundleShortVersionString !== config.version || String(info.CFBundleVersion) !== config.build || info.MinimumOSVersion !== config.minimumOS) throw new Error(`Archive ${kind} identity version or deployment mismatch`);
    if (kind === 'app' && !hasExpectedAppURLTypes(info.CFBundleURLTypes)) throw new Error('Archive app Settings URL registration mismatch');
    if (kind !== 'app' && Object.hasOwn(info, 'CFBundleURLTypes')) throw new Error('Extension must not register containing app URLs');
    if (kind === 'keyboard') validateKeyboardInfo(info);
    if (kind === 'app' && (config.usesNonExemptEncryption === null ? Object.prototype.hasOwnProperty.call(info, 'ITSAppUsesNonExemptEncryption') : info.ITSAppUsesNonExemptEncryption !== config.usesNonExemptEncryption)) throw new Error('Archive encryption declaration mismatch');
    await execute(run, 'codesign', ['--verify', '--strict', directory], { logPath: logDir && path.join(logDir, `${kind}-signature-verify.log`) });
    const signature = await execute(run, 'codesign', ['-dv', '--verbose=4', directory], { logPath: logDir && path.join(logDir, `${kind}-signature-info.log`) });
    if (!new RegExp(`^TeamIdentifier=${config.teamId}$`, 'm').test(`${signature.stdout || ''}\n${signature.stderr || ''}`)) throw new Error(`Archive ${kind} signing team mismatch`);
    if (sha256(await fs.readFile(path.join(directory, 'PrivacyInfo.xcprivacy'))) !== report.privacySha256) throw new Error(`Archive ${kind} privacy artifact mismatch`);
  }
  const groupCheckDirectory = logDir || path.dirname(appPath);
  await fs.mkdir(groupCheckDirectory, { recursive: true });
  const temporary = await fs.mkdtemp(path.join(groupCheckDirectory, 'group-check-'));
  try {
    for (const [kind, directory] of bundles) {
      const entitlementsPath = path.join(temporary, `${kind}-entitlements.plist`);
      const signed = await execute(run, 'codesign', ['-d', '--entitlements', ':-', directory]);
      await write(entitlementsPath, signed.stdout || '');
      const entitlements = await readPlistJson(run, ['-convert', 'json', '-o', '-', entitlementsPath], `${kind} signed entitlements`);
      if (JSON.stringify(entitlements?.['com.apple.security.application-groups']) !== JSON.stringify([`group.${config.bundleId}`])) throw new Error(`Archive ${kind} signed shared group mismatch`);
      const profilePath = path.join(temporary, `${kind}-profile.plist`);
      await execute(run, 'security', ['cms', '-D', '-i', path.join(directory, 'embedded.mobileprovision'), '-o', profilePath]);
      const profileEntitlements = await readPlistJson(run, ['-extract', 'Entitlements', 'json', '-o', '-', profilePath], `${kind} profile entitlements`);
      if (JSON.stringify(profileEntitlements?.['com.apple.security.application-groups']) !== JSON.stringify([`group.${config.bundleId}`])) throw new Error(`Archive ${kind} profile shared group mismatch`);
    }
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
  if (!report.resources || JSON.stringify(Object.keys(report.resources).sort()) !== JSON.stringify([...STAGED_RESOURCE_FILES].sort())) throw new Error('Report resources differ from the fixed extension resource allowlist');
  for (const [filename, hash] of Object.entries(report.resources)) if (sha256(await fs.readFile(path.join(extension, filename))) !== hash) throw new Error(`Archive resource mismatch: ${filename}`);
  const nativeFiles = new Set(['Info.plist', `${config.appName} Extension`, 'embedded.mobileprovision', '_CodeSignature/CodeResources', 'PrivacyInfo.xcprivacy', ...(development ? [`${config.appName} Extension.debug.dylib`] : [])]);
  const actualResources = (await listFiles(extension)).filter((filename) => !nativeFiles.has(filename));
  if (actualResources.length !== Object.keys(report.resources).length || actualResources.some((filename) => !Object.prototype.hasOwnProperty.call(report.resources, filename))) throw new Error('Unexpected archive extension resource');
  if (keyboardManifest) await validateKeyboardResources({ appPath, report, run });
  if (flavor === 'standard') {
    for (const filename of allFiles) {
      const markers = findExperimentMarkers(await fs.readFile(path.join(appPath, filename)));
      if (markers.length) throw new Error(`Experimental code found in standard artifact: ${filename}`);
    }
  }
  if (flavor === 'public-hme') {
    for (const filename of allFiles) {
      if (findForbiddenHmeMarkers(await fs.readFile(path.join(appPath, filename))).length) throw new Error('Private HME code found in public artifact: ' + filename);
    }
    validatePublicHmePayload({ appBytes: await fs.readFile(path.join(appPath, config.appName)),
      extensionBytes: await fs.readFile(path.join(extension, config.appName + ' Extension')) });
  }
  return true;
}
