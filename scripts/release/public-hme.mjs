import fs from 'node:fs/promises';
import path from 'node:path';
import { assembleHostSource } from './host-assembly.mjs';
import { fingerprint, sha256 } from './preflight.mjs';
import { HME_LOCALE_FILES, findForbiddenHmeMarkers } from './artifact-flavor.mjs';
import { checkProjectFingerprint, projectFingerprint } from './checked-in-project.mjs';
import { HME_SOURCE_TARGETS } from './host-sources.mjs';
import { readHostLocalizations } from './release-stage.mjs';
import { validateHmeExtension } from '../../experimental/hme/build.ts';

const HME_INPUTS = ['build.ts', 'selected-background.ts', 'selected-page.ts', 'selected-client.ts',
  'authority.ts', 'email-analyzer.ts', 'registration-adapter.ts', 'types.ts',
  ...HME_SOURCE_TARGETS.app.map(filename => 'native/' + filename), ...HME_LOCALE_FILES.map(filename => 'locales/' + filename)];

export async function publicSourceFingerprint(repositoryRoot) {
  if (typeof repositoryRoot !== 'string' || !path.isAbsolute(repositoryRoot)) throw new Error('Explicit public source root required');
  const root = path.resolve(repositoryRoot);
  if (await fs.realpath(root) !== root) throw new Error('Public source root must not be a symlink');
  const result = await projectFingerprint(root);
  for (const directory of ['extension', 'release', 'scripts/release']) {
    for (const [filename, hash] of Object.entries(await fingerprint(path.join(root, directory)))) result[directory + '/' + filename] = hash;
  }
  for (const relative of ['tsconfig.json', 'VERSION', 'scripts/stage-extension-resources.mjs', ...HME_INPUTS.map(filename => 'experimental/hme/' + filename)]) {
    const info = await fs.lstat(path.join(root, relative));
    if (!info.isFile() || info.isSymbolicLink()) throw new Error('Invalid public source input');
    result[relative] = sha256(await fs.readFile(path.join(root, relative)));
  }
  return Object.fromEntries(Object.entries(result).sort(([left], [right]) => left.localeCompare(right)));
}

export async function verifyPublicPrepared({ repositoryRoot, preparedDir, report }) {
  const current = await publicSourceFingerprint(repositoryRoot);
  if (!report.publicSourceFingerprint || JSON.stringify(current) !== JSON.stringify(report.publicSourceFingerprint)) throw new Error('Public source fingerprint changed');
  const configuration = JSON.parse(await fs.readFile(path.join(repositoryRoot, 'release/config.json'), 'utf8'));
  if (JSON.stringify(configuration) !== JSON.stringify(report.config)) throw new Error('Public source configuration changed');
  if (typeof preparedDir !== 'string' || !path.isAbsolute(preparedDir)) throw new Error('Explicit public prepared directory required');
  await checkProjectFingerprint(repositoryRoot, report.projectFingerprint);
  const validated = await validateHmeExtension({ extensionDir: path.join(preparedDir, 'extension'), repositoryRoot, config: report.config });
  if (JSON.stringify(validated.resources) !== JSON.stringify(report.resources)) throw new Error('Public regenerated resources changed');
  for (const target of ['app', 'extension']) {
    if (findForbiddenHmeMarkers(await assembleHostSource({ repositoryRoot, target, artifactFlavor: 'public-hme' })).length) throw new Error('Private HME code found in public native source');
  }
  if (JSON.stringify(await readHostLocalizations(repositoryRoot, 'public-hme')) !== JSON.stringify(report.hostLocalizations)) throw new Error('Public localization source mismatch');
  return true;
}
