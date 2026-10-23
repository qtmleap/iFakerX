import path from 'node:path';
import { preflightRelease } from './preflight.mjs';
import { write, reportTo } from './release-io.mjs';
import { prepareRelease, stageRelease } from './release-stage.mjs';
import { archiveRelease } from './release-archive.mjs';
import { exportRelease } from './release-export.mjs';

export async function preparePublicRelease({ repositoryRoot, outputDir, configPath } = {}) {
  const { publicSourceFingerprint } = await import('./public-hme.mjs');
  const before = await publicSourceFingerprint(repositoryRoot);
  const { prepareHmeRelease } = await import('../../experimental/hme/build.mjs');
  const report = await prepareHmeRelease({ repositoryRoot, outputDir, configPath });
  if (JSON.stringify(await publicSourceFingerprint(repositoryRoot)) !== JSON.stringify(before)) throw new Error('Public source changed during preparation');
  return reportTo(path.resolve(outputDir), { ...report, publicSourceFingerprint: before });
}

export async function main() {
  const [command, ...argumentsList] = process.argv.slice(2);
  const options = {};
  const allowed = command === 'archive' ? ['prepared', 'output', 'signing', 'flavor', 'root'] : command === 'export' ? ['archive', 'output', 'signing', 'flavor', 'root'] : command === 'preflight' ? ['root', 'config'] : command === 'prepare' ? ['root', 'config', 'output', 'flavor'] : ['root', 'config', 'output'];
  for (let index = 0; index < argumentsList.length; index += 2) {
    const name = argumentsList[index]?.replace(/^--/, '');
    if (!argumentsList[index]?.startsWith('--') || !allowed.includes(name) || !argumentsList[index + 1] || Object.prototype.hasOwnProperty.call(options, name)) throw new Error('Invalid or duplicate release command option');
    options[name] = argumentsList[index + 1];
  }
  const artifactFlavor = options.flavor ?? 'standard';
  if (command === 'archive' && options.signing !== undefined && artifactFlavor !== 'public-hme') throw new Error('Invalid or duplicate release command option');
  if (!['standard', 'public-hme'].includes(artifactFlavor)) throw new Error('Invalid release artifact flavor');
  if (['archive', 'export'].includes(command) && options.root && artifactFlavor !== 'public-hme') throw new Error('Source root is only accepted for public HME release');
  const tasks = { preflight: () => preflightRelease({ repositoryRoot: options.root, configPath: options.config }),
    stage: () => stageRelease({ repositoryRoot: options.root, configPath: options.config, outputDir: options.output }),
    prepare: () => (artifactFlavor === 'public-hme' ? preparePublicRelease : prepareRelease)({ repositoryRoot: options.root, configPath: options.config, outputDir: options.output }),
    archive: () => archiveRelease({ preparedDir: options.prepared, outputDir: options.output, signingPath: options.signing, artifactFlavor, repositoryRoot: options.root }),
    export: () => exportRelease({ archiveDir: options.archive, outputDir: options.output, signingPath: options.signing, artifactFlavor, repositoryRoot: options.root }) };
  if (!tasks[command]) throw new Error('Usage: release.mjs preflight|stage|prepare|archive|export with explicit --root/--prepared/--archive and new --output');
  process.stdout.write(`${JSON.stringify(await tasks[command](), null, 2)}\n`);
}

