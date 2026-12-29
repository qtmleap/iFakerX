import fs from 'node:fs/promises';
import path from 'node:path';
import { stageExtensionResources } from '../stage-extension-resources.mjs';
import { preflightRelease, fingerprint, sha256 } from './preflight.mjs';
import { ARTIFACT_FLAVORS, HME_LOCALE_FILES, REPORT_SCHEMA_VERSION, hostLocaleFilesFor } from './artifact-flavor.mjs';
import { projectFingerprint } from './checked-in-project.mjs';
import { parseStrings } from './host-assembly.mjs';
import { reportTo, newOutput } from './release-io.mjs';

export async function stageRelease({ repositoryRoot, outputDir, configPath, artifactFlavor = 'standard' } = {}) {
  if (!ARTIFACT_FLAVORS.includes(artifactFlavor)) throw new Error('Unknown or missing artifact flavor');
  const destination = await newOutput(outputDir);
  const report = await preflightRelease({ repositoryRoot, configPath });
  const { resources } = await stageExtensionResources({ repositoryRoot, outputDir: path.join(destination, 'extension'), artifactFlavor, config: report.config });
  return reportTo(destination, { ...report, reportSchemaVersion: REPORT_SCHEMA_VERSION, artifactFlavor, phase: 'staged', resources,
    appleValidation: 'not-run', upload: 'not-run', testFlight: 'not-released' });
}

/** The native localizations that the containing app of a flavor must hold, by their path in the app. */
export async function readHostLocalizations(repositoryRoot, artifactFlavor) {
  const result = {};
  for (const filename of hostLocaleFilesFor(artifactFlavor)) {
    const directory = HME_LOCALE_FILES.includes(filename) ? 'experimental/hme/locales' : 'release/host';
    result[filename] = parseStrings(await fs.readFile(path.join(repositoryRoot, directory, filename), 'utf8'));
  }
  const filenames = Object.keys(result);
  for (let index = 0; index < filenames.length; index += 2) {
    const [left, right] = [filenames[index], filenames[index + 1]].map((filename) => JSON.stringify(Object.keys(result[filename])));
    if (left !== right) throw new Error('Native localization keys differ');
  }
  return result;
}

/** Freezes what an archive must contain. Xcode builds the checked-in project itself, so its inputs are recorded by hash and not copied. */
export async function prepareRelease({ repositoryRoot, outputDir, configPath, artifactFlavor = 'standard' } = {}) {
  const staged = await stageRelease({ repositoryRoot, outputDir, configPath, artifactFlavor });
  const root = path.resolve(repositoryRoot);
  return reportTo(path.resolve(outputDir), { ...staged, phase: 'prepared', privacyIncluded: true,
    privacySha256: sha256(await fs.readFile(path.join(root, 'release/PrivacyInfo.xcprivacy'))),
    hostLocalizations: await readHostLocalizations(root, artifactFlavor),
    ...(artifactFlavor === 'standard' ? {} : { hmeSourceFingerprint: await fingerprint(path.join(root, 'experimental/hme')) }),
    projectFingerprint: await projectFingerprint(root) });
}
