import { validateArtifactFlavor } from './artifact-flavor.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { listFiles, sha256 } from './preflight.mjs';
import { execute } from './release-io.mjs';

export const KEYBOARD_TARGET = 'iFakerXKeyboard';
export const KEYBOARD_BUNDLE_ID = 'jp.qleap.ifakerx.Keyboard';
export const KEYBOARD_PRIVACY_SHA256 = '921b1a56bddd02cdaa565dacd69133f9070aeae0679383dd3490e713dc2e4442';
export const KEYBOARD_SOURCES = Object.freeze(['ProfileDataset.swift', 'AliasSelection.swift', 'KeyboardAliasPresenter.swift', 'KeyboardEnvironment.swift', 'KeyboardViewController.swift']);
export const KEYBOARD_DATA_FILES = Object.freeze(['KeyboardData/names.json', 'KeyboardData/index.json',
  ...Array.from({ length: 47 }, (_, index) => `KeyboardData/data/addresses-${String(index + 1).padStart(2, '0')}.json`)].sort());
export const KEYBOARD_LOCALES = Object.freeze(['en.lproj/Localizable.strings', 'ja.lproj/Localizable.strings']);
export const KEYBOARD_NATIVE_FILES = Object.freeze(['Info.plist', KEYBOARD_TARGET, 'embedded.mobileprovision', '_CodeSignature/CodeResources']);
export const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
export const sorted = input => Object.fromEntries(Object.entries(input).sort(([left], [right]) => left.localeCompare(right, 'en')));

export function validateKeyboardConfig(config) {
  if (config.bundleId !== 'jp.qleap.ifakerx' || config.teamId !== '5Q94QJ7G98' || config.minimumOS !== '16.4') throw new Error('Keyboard requires the pinned main app team and deployment target');
  return config;
}

export function keyboardBundleEntries(appPath, config) {
  return [['app', appPath, config.bundleId], ['extension', `${appPath}/PlugIns/${config.appName} Extension.appex`, `${config.bundleId}.Extension`],
    ['keyboard', `${appPath}/PlugIns/${KEYBOARD_TARGET}.appex`, KEYBOARD_BUNDLE_ID]];
}

export function validateKeyboardManifest(report) {
  validateArtifactFlavor(report, ['debug-hme']);
  validateKeyboardConfig(report.config);
  const manifest = report.keyboard;
  const files = [...KEYBOARD_DATA_FILES, 'PrivacyInfo.xcprivacy'].sort();
  if (!manifest || manifest.schemaVersion !== 1 || manifest.target !== KEYBOARD_TARGET || manifest.bundleId !== KEYBOARD_BUNDLE_ID ||
    !manifest.resources || !same(Object.keys(manifest.resources).sort(), files) ||
    Object.values(manifest.resources).some(hash => typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) ||
    report.privacySha256 !== KEYBOARD_PRIVACY_SHA256 || manifest.resources['PrivacyInfo.xcprivacy'] !== report.privacySha256 ||
    !manifest.localizations || !same(Object.keys(manifest.localizations).sort(), [...KEYBOARD_LOCALES].sort())) throw new Error('Invalid keyboard resource manifest');
  const dictionaries = KEYBOARD_LOCALES.map(filename => manifest.localizations[filename]);
  if (dictionaries.some(value => !value || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length || Object.values(value).some(text => typeof text !== 'string')) ||
    !same(Object.keys(dictionaries[0]).sort(), Object.keys(dictionaries[1]).sort())) throw new Error('Invalid keyboard localization manifest');
  return manifest;
}

export function validateKeyboardInfo(info) {
  const extension = info.NSExtension;
  const attributes = { IsASCIICapable: true, PrefersRightToLeft: false, PrimaryLanguage: 'ja-JP', RequestsOpenAccess: false };
  if (info.CFBundlePackageType !== 'XPC!' || info.CFBundleExecutable !== KEYBOARD_TARGET ||
    extension?.NSExtensionPointIdentifier !== 'com.apple.keyboard-service' || extension?.NSExtensionPrincipalClass !== `${KEYBOARD_TARGET}.KeyboardViewController` ||
    !same(Object.keys(extension).sort(), ['NSExtensionAttributes', 'NSExtensionPointIdentifier', 'NSExtensionPrincipalClass']) ||
    !same(sorted(extension.NSExtensionAttributes || {}), sorted(attributes))) throw new Error('Keyboard extension declaration mismatch');
  return true;
}

export function validateKeyboardEntitlements(values, { profile = false } = {}) {
  const permitted = ['application-identifier', 'com.apple.developer.team-identifier', 'get-task-allow', 'com.apple.security.application-groups'];
  if (profile) permitted.push('keychain-access-groups');
  if (!values || Object.keys(values).some(key => !permitted.includes(key)) ||
    Object.hasOwn(values, 'keychain-access-groups') && !same(values['keychain-access-groups'], ['5Q94QJ7G98.*', 'com.apple.token'])) throw new Error('Prohibited keyboard entitlement');
  return true;
}

export async function validateKeyboardResources({ appPath, report, run }) {
  const manifest = validateKeyboardManifest(report);
  const directory = path.join(appPath, 'PlugIns', `${KEYBOARD_TARGET}.appex`);
  const expected = [...KEYBOARD_NATIVE_FILES, ...Object.keys(manifest.resources), ...KEYBOARD_LOCALES].sort();
  if (!same(await listFiles(directory), expected)) throw new Error('Unexpected keyboard resource');
  for (const [filename, hash] of Object.entries(manifest.resources)) {
    if (sha256(await fs.readFile(path.join(directory, filename))) !== hash) throw new Error(`Keyboard resource mismatch: ${filename}`);
  }
  for (const filename of KEYBOARD_LOCALES) {
    const actual = JSON.parse((await execute(run, 'plutil', ['-convert', 'json', '-o', '-', path.join(directory, filename)])).stdout);
    if (!same(sorted(actual), sorted(manifest.localizations[filename]))) throw new Error(`Keyboard localization mismatch: ${filename}`);
  }
  return true;
}
