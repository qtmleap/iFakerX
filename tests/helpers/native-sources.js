import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
