import fs from 'node:fs/promises';
import { validateConfig } from './preflight.mjs';
import { readHostSources } from './host-sources.mjs';

export async function assembleHostSource({ repositoryRoot, config: input, target }) {
  const config = validateConfig(input);
  if (!['app', 'extension'].includes(target)) throw new Error('Invalid native source target');
  const source = await readHostSources(repositoryRoot, target);
  const result = source.replaceAll('__APP_GROUP_IDENTIFIER__', () => `group.${config.bundleId}`)
    .replaceAll('__EXTENSION_BUNDLE_IDENTIFIER__', () => `${config.bundleId}.Extension`)
    .replaceAll('__DISPLAY_NAME__', () => config.displayName).replaceAll('__VERSION__', () => config.version);
  if (/__[A-Z_]+__/.test(result)) throw new Error('Unresolved native source placeholder');
  return result;
}

export const HOST_RESOURCE_FILES = ['Base.lproj/Main.html', 'Style.css'];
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
export const APP_NATIVE_FILES = ['Info.plist', 'embedded.mobileprovision', '_CodeSignature/CodeResources', 'PrivacyInfo.xcprivacy',
  'PkgInfo', 'Icon.png', 'Assets.car', 'AppIcon60x60@2x.png', 'AppIcon76x76@2x~ipad.png',
  'Base.lproj/Main.storyboardc/UIViewController-BYZ-38-t0r.nib',
  'Base.lproj/Main.storyboardc/BYZ-38-t0r-view-8bC-Xf-vdC.nib', 'Base.lproj/Main.storyboardc/Info.plist',
  'Base.lproj/LaunchScreen.storyboardc/01J-lp-oVM-view-Ze5-6b-2t3.nib',
  'Base.lproj/LaunchScreen.storyboardc/UIViewController-01J-lp-oVM.nib', 'Base.lproj/LaunchScreen.storyboardc/Info.plist'];
