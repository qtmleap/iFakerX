import { ARTIFACT_FLAVORS } from './artifact-flavor.mjs';
import { readHostSources } from './host-sources.mjs';

/** The Swift that Xcode compiles into a target, as one text for source checks. Nothing builds from it. */
export async function assembleHostSource({ repositoryRoot, target, artifactFlavor = 'standard' }) {
  if (!['app', 'extension'].includes(target)) throw new Error('Invalid native source target');
  if (!ARTIFACT_FLAVORS.includes(artifactFlavor)) throw new Error('Unknown or missing artifact flavor');
  const result = await readHostSources(repositoryRoot, target, { hme: artifactFlavor !== 'standard' });
  if (/__[A-Z_]+__/.test(result)) throw new Error('Unresolved native source placeholder');
  return result;
}

export const HOST_LOCALE_FILES = ['en.lproj/Localizable.strings', 'ja.lproj/Localizable.strings'];

export function parseStrings(source) {
  const result = {};
  const expression = /\s*("(?:\\.|[^"\\])*")\s*=\s*("(?:\\.|[^"\\])*")\s*;/y;
  let offset = 0;
  while (offset < source.length && source.slice(offset).trim()) {
    expression.lastIndex = offset;
    const match = expression.exec(source);
    if (!match) throw new Error('Unsupported localization source');
    const key = JSON.parse(match[1]);
    if (Object.hasOwn(result, key)) throw new Error('Duplicate localization key');
    result[key] = JSON.parse(match[2]);
    offset = expression.lastIndex;
  }
  if (!Object.keys(result).length) throw new Error('Empty localization source');
  return Object.fromEntries(Object.entries(result).sort());
}
// What Xcode itself puts into the containing app.
export const APP_NATIVE_FILES = Object.freeze(['Info.plist', 'embedded.mobileprovision', '_CodeSignature/CodeResources', 'PrivacyInfo.xcprivacy',
  'PkgInfo', 'Assets.car', 'AppIcon60x60@2x.png', 'AppIcon76x76@2x~ipad.png']);
export const PACKAGE_BUNDLES = Object.freeze(['Core', 'Logging', 'Metrics', 'UI'].map((name) => `QuantumLeap_QuantumLeap${name}.bundle`));
const PACKAGE_RESOURCE = /^(?:Info\.plist|PrivacyInfo\.xcprivacy|Assets\.car|[A-Za-z][A-Za-z0-9-]*\.lproj\/[A-Za-z0-9_-]+\.strings)$/;

/** Whether a file of the containing app belongs to a resource bundle of the pinned QuantumLeap package. */
export function isPackageResource(filename) {
  const separator = filename.indexOf('/');
  return PACKAGE_BUNDLES.includes(filename.slice(0, separator)) && PACKAGE_RESOURCE.test(filename.slice(separator + 1));
}
