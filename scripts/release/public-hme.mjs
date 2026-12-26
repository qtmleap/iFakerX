import fs from 'node:fs/promises';
import path from 'node:path';
import { assembleHostSource, parseStrings } from './release.mjs';
import { fingerprint, sha256 } from './preflight.mjs';
import { HME_LOCALE_FILES, STANDARD_LOCALE_FILES, findForbiddenHmeMarkers } from './artifact-flavor.mjs';
import { composeHmeHostSource, validateHmeExtension } from '../../experimental/hme/build.ts';
import { STANDALONE_APP_SOURCES } from './host-sources.mjs';

const HME_INPUTS = ['build.ts', 'project.mjs', 'selected-background.ts', 'selected-page.ts', 'selected-client.ts',
  'authority.ts', 'email-analyzer.ts', 'registration-adapter.ts', 'protocol.ts', 'types.ts',
  'native/HmeStore.swift', 'native/HmeSiteRules.swift', 'native/HmeBridge.swift', 'native/HmeSetupState.swift',
  'native/HmeSettingsModel.swift', 'native/HmeSiteRulesView.swift', 'native/HmeSettingsView.swift',
  ...HME_LOCALE_FILES.map(filename => 'locales/' + filename)];

export async function publicSourceFingerprint(repositoryRoot) {
  if (typeof repositoryRoot !== 'string' || !path.isAbsolute(repositoryRoot)) throw new Error('Explicit public source root required');
  const root = path.resolve(repositoryRoot);
  if (await fs.realpath(root) !== root) throw new Error('Public source root must not be a symlink');
  const result = {};
  for (const directory of ['extension', 'release', 'scripts/release']) {
    for (const [filename, hash] of Object.entries(await fingerprint(path.join(root, directory)))) result[directory + '/' + filename] = hash;
  }
  for (const relative of ['tsconfig.json', ...HME_INPUTS.map(filename => 'experimental/hme/' + filename)]) {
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
  if (typeof report.projectRelativeDir !== 'string' || path.isAbsolute(report.projectRelativeDir) || report.projectRelativeDir.split(path.sep).includes('..')) throw new Error('Invalid public project path');
  const project = path.join(preparedDir, report.projectRelativeDir);
  if (JSON.stringify(await fingerprint(project)) !== JSON.stringify(report.projectFingerprint)) throw new Error('Public prepared project fingerprint changed');
  const validated = await validateHmeExtension({ extensionDir: path.join(preparedDir, 'extension'), repositoryRoot, config: report.config });
  if (JSON.stringify(validated.resources) !== JSON.stringify(report.resources)) throw new Error('Public regenerated resources changed');
  for (const target of ['app', 'extension']) {
    const standardSource = await assembleHostSource({ repositoryRoot, config: report.config, target });
    const expected = await composeHmeHostSource({ repositoryRoot, standardSource, target, config: report.config, artifactFlavor: 'public-hme' });
    const directory = path.join(project, report.config.appName + (target === 'extension' ? ' Extension' : ''));
    const nativeFile = target === 'app' ? 'ViewController.swift' : 'SafariWebExtensionHandler.swift';
    if (await fs.readFile(path.join(directory, nativeFile), 'utf8') !== expected) throw new Error('Public native source does not match frozen inputs');
    for (const [filename, hash] of Object.entries(report.resources)) {
      if (target === 'extension' && sha256(await fs.readFile(path.join(directory, 'Resources', filename))) !== hash) throw new Error('Public project resource mismatch: ' + filename);
    }
    if (findForbiddenHmeMarkers(expected).length) throw new Error('Private HME code found in public native source');
  }
  const host = path.join(project, report.config.appName, 'Resources');
  for (const filename of STANDALONE_APP_SOURCES) {
    if (!Buffer.from(await fs.readFile(path.join(repositoryRoot, 'release/host', filename))).equals(await fs.readFile(path.join(project, report.config.appName, filename)))) {
      throw new Error('Public scene source does not match frozen inputs');
    }
  }
  for (const filename of [...STANDARD_LOCALE_FILES, ...HME_LOCALE_FILES]) {
    const source = path.join(repositoryRoot, HME_LOCALE_FILES.includes(filename) ? 'experimental/hme/locales' : 'release/host', filename);
    const expected = await fs.readFile(source, 'utf8');
    if (await fs.readFile(path.join(host, filename), 'utf8') !== expected ||
        JSON.stringify(parseStrings(expected)) !== JSON.stringify(report.hostLocalizations[filename])) throw new Error('Public localization source mismatch');
  }
  return true;
}
