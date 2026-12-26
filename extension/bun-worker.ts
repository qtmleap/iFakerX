// Runs one Bun.build for extension/build.ts. Bundling is asynchronous and needs Bun, while the release scripts and tests ask for a bundle
// synchronously from Node, so build.ts starts this file as a process: a request as JSON on stdin, the script on stdout.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LocationProfile } from './src/types.ts';

const extensionDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.dirname(extensionDir);
const sourceDir = path.join(extensionDir, 'src');
const PROFILE_KINDS = ['debug-local', 'debug-lan', 'permission-scoped-https'];
const LOCATION_PROFILE = /(?:^|\/)location-profile\.ts$/;
const LAZY_NAMES = path.join(sourceDir, '__lazy-names.ts');

export interface BundleRequest {
  /** Relative to the extension directory, as are the paths of `files`. */
  entry: string;
  /** Sources that exist only in this bundle, such as its bootstrap. */
  files?: Record<string, string>;
  format: 'esm' | 'iife';
  minify: boolean;
  /** `injected` leaves the location rules to globalThis.testLocationProfile. Null is for scripts that have none. */
  profile: LocationProfile | 'injected' | null;
  lazyNames?: boolean;
}

export function checkProfile(profile: LocationProfile | null | undefined): LocationProfile {
  if (!profile || !PROFILE_KINDS.includes(profile.kind)) throw new Error('Unknown build profile');
  return profile;
}

/** Every import of the location rules, by whichever path, gets those of the profile. A production script holds no debug rules at all. */
function profileSwapPlugin(profile: LocationProfile | 'injected'): BunPlugin {
  const debugRules = path.join(sourceDir, 'location-profile.ts');
  if (profile === 'injected') return { name: 'profile-swap', setup(build) {
    build.onLoad({ filter: LOCATION_PROFILE }, () => ({ loader: 'ts',
      contents: 'export const { PROFILE, normalizeSiteOrigin, isProfileLocation } = (globalThis as any).testLocationProfile;\n' }));
  } };
  const { kind } = checkProfile(profile);
  const target = kind === 'permission-scoped-https' ? path.join(repoRoot, 'release/location-profile.ts') : debugRules;
  return { name: 'profile-swap', setup(build) {
    build.onResolve({ filter: LOCATION_PROFILE }, () => ({ path: target }));
    if (target === debugRules) build.onLoad({ filter: LOCATION_PROFILE }, async () => {
      const parts = (await Bun!.file(debugRules).text()).split(/^export const PROFILE = Object\.freeze\(.*\);$/m);
      if (parts.length !== 2) throw new Error('Unsupported location profile source');
      return { loader: 'ts', contents: parts.join(`export const PROFILE = Object.freeze(${JSON.stringify(profile)});`) };
    });
  } };
}

/** A nonpersistent background restarts often, so the name pools are only built by the first request that needs them. */
function lazyNameDataPlugin(): BunPlugin {
  return { name: 'lazy-name-data', setup(build) {
    build.onResolve({ filter: /(?:^|\/)name-candidate\.ts$/ }, ({ importer }) => importer === LAZY_NAMES ? undefined : { path: LAZY_NAMES });
  } };
}
// Bun wraps a module that is only required in a function that runs once, and with it everything that only this module imports.
const LAZY_NAMES_SOURCE = `export const pickName = options => require('./name-candidate.ts').pickName(options);\n`;

async function bundle({ entry, files = {}, format, minify, profile, lazyNames = false }: BundleRequest): Promise<string> {
  const virtual = Object.fromEntries(Object.entries(files).map(([name, source]) => [path.join(extensionDir, name), source]));
  if (lazyNames) virtual[LAZY_NAMES] = LAZY_NAMES_SOURCE;
  const { outputs } = await Bun!.build({ entrypoints: [path.join(extensionDir, entry)], files: virtual, root: repoRoot, target: 'browser', format, minify,
    banner: format === 'iife' ? "'use strict';" : undefined, // Modules are strict, but Bun drops that from an iife.
    plugins: [...(profile ? [profileSwapPlugin(profile)] : []), ...(lazyNames ? [lazyNameDataPlugin()] : [])] });
  if (outputs.length !== 1) throw new Error(`Expected one script for ${entry}`);
  return outputs[0].text();
}

if (import.meta.main) await Bun!.write(Bun!.stdout, await bundle(JSON.parse(await Bun!.stdin.text()) as BundleRequest));
