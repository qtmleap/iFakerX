import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assembleHostSource } from '../../scripts/release/host-assembly.mjs';
import { flavorConditions } from '../../scripts/release/artifact-flavor.mjs';
import { HOST_SOURCE_TARGETS, HOST_SWIFT_FILES, POLICY_SOURCES, SETTINGS_SOURCES, APP_SOURCES, EXTENSION_SOURCES } from '../../scripts/release/host-sources.mjs';

export const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));
export const hostRoot = path.join(repositoryRoot, 'release/host');
export const policyTestsRoot = path.join(repositoryRoot, 'scripts/native-policy-tests');
export const HOST_GROUPS = Object.freeze({ policy: POLICY_SOURCES, settings: SETTINGS_SOURCES, app: APP_SOURCES, extension: EXTENSION_SOURCES });

export function hostSourceFiles(group) {
  const names = HOST_GROUPS[group] ?? HOST_SOURCE_TARGETS[group];
  if (!names) throw new Error(`Unknown native source group: ${group}`);
  return names.map((name) => path.join(hostRoot, name));
}

export function readHostGroup(group) {
  return hostSourceFiles(group).map((file) => fs.readFileSync(file, 'utf8')).join('\n');
}

export function policyTestSources() {
  return [...fs.readdirSync(policyTestsRoot).filter((name) => name.endsWith('.swift') && name !== 'main.swift').sort().map((name) => path.join(policyTestsRoot, name)),
    path.join(policyTestsRoot, 'main.swift')];
}

export function writeFakeHostSources(root, write, contents = {}) {
  return Promise.all(HOST_SWIFT_FILES.map((name) =>
    write(path.join(root, 'release/host', name), contents[name] ?? `// fake ${name}\n`)));
}

export function readHostFile(name) {
  return fs.readFileSync(path.join(hostRoot, name), 'utf8');
}

const experiment = names => names.has('DEBUG') && names.has('IFAKERX_HME_EXPERIMENT');
// Only these may guard flavor code, so an unknown or misspelled condition fails here instead of shipping.
const FLAVOR_GUARDS = new Map([
  ['IFAKERX_HME_PUBLIC || (DEBUG && IFAKERX_HME_EXPERIMENT)', names => names.has('IFAKERX_HME_PUBLIC') || experiment(names)],
  ['IFAKERX_HME_PUBLIC', names => names.has('IFAKERX_HME_PUBLIC')],
  ['DEBUG && IFAKERX_HME_EXPERIMENT', experiment],
  ['DEBUG', names => names.has('DEBUG')],
]);

/** What the Swift compiler sees of a source under the given conditions. Platform conditions stay as they are. */
export function activeSource(source, conditions) {
  const names = new Set(conditions), frames = [], kept = [];
  for (const line of source.split('\n')) {
    const [, directive, expression] = /^\s*#(if|elseif|else|endif)\b\s*(.*?)\s*$/.exec(line) ?? [];
    if (directive === 'if') {
      const flavored = /IFAKERX|DEBUG/.test(expression), guard = FLAVOR_GUARDS.get(expression);
      if (flavored && !guard) throw new Error(`Unknown flavor condition: ${expression}`);
      frames.push({ flavored, active: !flavored || guard(names) });
      if (flavored) continue;
    } else if (directive && frames.at(-1).flavored) {
      if (directive === 'elseif') throw new Error('Unsupported flavor branch');
      if (directive === 'else') frames.at(-1).active = !frames.at(-1).active;
      else frames.pop();
      continue;
    }
    if (frames.every(frame => frame.active)) kept.push(line);
    if (directive === 'endif') frames.pop();
  }
  if (frames.length) throw new Error('Unterminated compilation condition');
  return kept.join('\n');
}

/** The source of a target that a flavor really compiles. Without `debugHooks`, plain `#if DEBUG` blocks (UI test launch hooks) are left out. */
export async function compiledSource(target, artifactFlavor, configuration = 'Release', { debugHooks = true } = {}) {
  const source = await assembleHostSource({ repositoryRoot, target, artifactFlavor });
  const compared = debugHooks ? source : source.replace(/^ *#if DEBUG\n[\s\S]*?^ *#endif\n/gm, '');
  return activeSource(compared, flavorConditions(artifactFlavor, configuration).split(' '));
}
