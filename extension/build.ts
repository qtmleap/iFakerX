// Builds the scripts that Safari loads. `bun extension/build.ts` writes them; the release scripts and tests call the functions from Node or Bun.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkProfile, type BundleRequest } from './bun-worker.ts';
import { PROFILE } from './src/location-profile.ts';
import type { LocationProfile } from './src/types.ts';

// A copy of this directory builds from its own sources.
const ownDirectory = path.dirname(fileURLToPath(import.meta.url));

export interface BuildOptions {
  profile?: LocationProfile | null;
}

// What the page script only evaluates once the background has allowed the page.
export const PAGE_FEATURES: Readonly<Record<string, string>> = Object.freeze({ 'src/__page-features.ts': `
import * as analyzer from './analyzer.ts';
export { analyzer };
export { generatePageCandidate as generateCandidate } from './candidate.ts';
export { generatePhoneCandidate } from './phone.ts';
export { NAME_STYLES } from './generator-core.ts';
export { createInlineController as createController } from './inline-controller.ts';
` });

const INLINE = `
import { installPage } from './page-controller.ts';
import { isProfileLocation } from './location-profile.ts';

function start() {
  const isAllowedLocation = location => isProfileLocation(location);
  if (!document.defaultView || document.defaultView.top !== document.defaultView || !isAllowedLocation(new URL(document.location.href))) return;
  if (globalThis.__iFakerXInlineStarted) return;
  globalThis.__iFakerXInlineStarted = true;
  installPage({ document, browserApi: globalThis.browser, isAllowedLocation, loadFeatures: () => require('./__page-features.ts') }).catch(() => {});
}
start();
`;

const BACKGROUND = `
import { installBackground } from './background.ts';
installBackground();
`;

// Everything that a bundle can be made of, by the time and size of each file. A missing file counts as well.
function inputState(directory: string): string[] {
  const root = path.dirname(directory);
  const listed = ['src', '../release', '../experimental/hme'].flatMap(folder => {
    const location = path.join(directory, folder);
    return fs.existsSync(location) ? fs.readdirSync(location).filter(name => name.endsWith('.ts')).sort().map(name => path.join(location, name)) : [];
  });
  return [...listed, ...['build.ts', 'bun-worker.ts', 'name-data.js', 'phone-data.js'].map(name => path.join(directory, name)), path.join(root, 'tsconfig.json')].map(filename => {
    const stat = fs.statSync(filename, { bigint: true, throwIfNoEntry: false });
    return stat ? [filename, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':') : filename;
  });
}

const bundles = new Map<string, string>();

export function bundle(request: BundleRequest, extensionDir = ownDirectory): string {
  const directory = fs.realpathSync(extensionDir);
  const input = JSON.stringify(request), key = JSON.stringify([directory, input, inputState(directory)]);
  let script = bundles.get(key);
  if (script === undefined) {
    // The same Bun when it runs this file already.
    const command = process.versions.bun ? process.execPath : 'bun';
    try {
      script = execFileSync(command, [path.join(directory, 'bun-worker.ts')], { cwd: path.dirname(directory), input, encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      const { code, stderr } = error as { code?: string; stderr?: string };
      throw new Error(code === 'ENOENT' ? 'Bundling requires Bun on the PATH' : `Bundling ${request.entry} failed: ${stderr || (error as Error).message}`, { cause: error });
    }
    bundles.set(key, script);
  }
  return script;
}

export function buildInlineScript({ profile = PROFILE }: BuildOptions = {}): string {
  return bundle({ entry: 'src/__inline.ts', files: { 'src/__inline.ts': INLINE, ...PAGE_FEATURES }, format: 'iife', minify: true, profile: checkProfile(profile) });
}

export function buildBackgroundScript({ profile = PROFILE }: BuildOptions = {}): string {
  return bundle({ entry: 'src/__background.ts', files: { 'src/__background.ts': BACKGROUND }, format: 'iife', minify: true,
    profile: checkProfile(profile), lazyNames: true });
}

export function buildContentScript(): string {
  return "(() => { 'use strict'; })();\n";
}

export function buildPopupScript({ profile = PROFILE }: BuildOptions = {}): string {
  return bundle({ entry: 'src/popup.ts', format: 'esm', minify: true, profile: checkProfile(profile) });
}

export function buildOptionsScript({ profile = PROFILE }: BuildOptions = {}): string {
  return bundle({ entry: 'src/options.ts', format: 'esm', minify: true, profile: checkProfile(profile) });
}

/** The options page of a release only opens the app. It stays readable, as its hash is audited. */
export function buildReleaseOptionsScript(): string {
  return bundle({ entry: '../release/options.ts', format: 'esm', minify: false, profile: null });
}

export function buildAll(): void {
  const scripts: Record<string, string> = { 'content.js': buildContentScript(), 'inline.js': buildInlineScript(), 'background-entry.js': buildBackgroundScript(),
    'popup.js': buildPopupScript(), 'options.js': buildOptionsScript(), '../release/options.js': buildReleaseOptionsScript() };
  for (const [filename, script] of Object.entries(scripts)) fs.writeFileSync(path.join(ownDirectory, filename), script);
}

if (import.meta.main) buildAll();
