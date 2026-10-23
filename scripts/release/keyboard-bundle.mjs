import path from 'node:path';
import { validateConfig } from './preflight.mjs';
import { validateNativeBundle } from './release-bundle.mjs';
import { validateDevelopmentSignatures } from './development.mjs';
import { validateBuildSettingsOutput } from './artifact-flavor.mjs';
import { KEYBOARD_TARGET, KEYBOARD_BUNDLE_ID, validateKeyboardConfig, validateKeyboardManifest, same } from './keyboard-contract.mjs';
import { runCommand } from './release-io.mjs';

export function validateKeyboardBuildSettings(output, { config, signing }) {
  validateKeyboardConfig(validateConfig(config));
  const headers = [...String(output).matchAll(/^Build settings for action \S+ and target (.+):\s*$/gm)];
  const sections = headers.map((header, index) => ({ target: header[1].replace(/^"(.+)"$/, '$1'),
    full: String(output).slice(header.index, headers[index + 1]?.index),
    body: String(output).slice(header.index + header[0].length, headers[index + 1]?.index) }));
  const targets = [config.appName, `${config.appName} Extension`, KEYBOARD_TARGET];
  if (!same([...new Set(sections.map(section => section.target))].sort(), targets.sort())) throw new Error('Build settings must cover exactly the app Safari and keyboard targets');
  validateBuildSettingsOutput(sections.filter(section => section.target !== KEYBOARD_TARGET).map(section => section.full).join(''), { appName: config.appName, flavor: 'debug-hme' });
  for (const section of sections) {
    const value = key => {
      const found = [...section.body.matchAll(new RegExp(`^\\s*${key} = (.*)$`, 'gm'))];
      if (found.length !== 1) throw new Error(`Missing or duplicate keyboard build setting: ${key}`);
      return found[0][1].trim();
    };
    const bundleId = section.target === KEYBOARD_TARGET ? KEYBOARD_BUNDLE_ID : config.bundleId + (section.target.endsWith(' Extension') ? '.Extension' : '');
    if (value('PRODUCT_BUNDLE_IDENTIFIER') !== bundleId || value('CODE_SIGN_STYLE') !== 'Manual' || value('ENABLE_DEBUG_DYLIB') !== 'NO' ||
      value('IPHONEOS_DEPLOYMENT_TARGET') !== config.minimumOS || value('DEVELOPMENT_TEAM') !== config.teamId ||
      value('PROVISIONING_PROFILE_SPECIFIER').toLowerCase() !== signing.profiles[bundleId]?.toLowerCase() ||
      value('CODE_SIGN_IDENTITY').toLowerCase() !== signing.certificateSha1) throw new Error('Pinned keyboard development build settings mismatch');
    if (section.target === KEYBOARD_TARGET) {
      const conditions = value('SWIFT_ACTIVE_COMPILATION_CONDITIONS').split(/\s+/);
      if (!conditions.includes('DEBUG') || !conditions.includes('IFAKERX_HME_EXPERIMENT') || conditions.includes('IFAKERX_HME_PUBLIC')) throw new Error('Keyboard compilation conditions mismatch');
      if (value('APPLICATION_EXTENSION_API_ONLY') !== 'YES') throw new Error('Keyboard extension-only APIs required');
    }
  }
  return true;
}

export async function validateKeyboardDevelopmentBundle({ appPath, report, signing, deviceId, logDir = path.dirname(appPath), run = runCommand }) {
  validateKeyboardManifest(report);
  await validateNativeBundle({ appPath, report, run, logDir, development: true, keyboard: true });
  await validateDevelopmentSignatures({ appPath, report, signing, deviceId, logDir, run, keyboard: true });
  return true;
}
