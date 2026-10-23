import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateConfig, validateManifest, validateExtension, validateExtensionWithBuilder, preflightRelease } from './preflight.mjs';
import { validateArtifactFlavor } from './artifact-flavor.mjs';
import { patchProject } from './project.mjs';
import { assembleHostSource, parseStrings } from './host-assembly.mjs';
import { runCommand } from './release-io.mjs';
import { stageRelease, prepareRelease } from './release-stage.mjs';
import { validateNativeBundle } from './release-bundle.mjs';
import { archiveRelease } from './release-archive.mjs';
import { exportRelease } from './release-export.mjs';
import { preparePublicRelease, main } from './release-cli.mjs';

export { validateConfig, validateManifest, validateExtension, validateExtensionWithBuilder, validateArtifactFlavor, preflightRelease, patchProject,
  assembleHostSource, parseStrings, runCommand, stageRelease, prepareRelease, validateNativeBundle, archiveRelease, exportRelease, preparePublicRelease };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
