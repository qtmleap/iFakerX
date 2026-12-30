import fs from 'node:fs/promises';
import path from 'node:path';
import { compileModulesFor, hmeCompilationArguments, validateBuildSettingsOutput, validateCompileLog } from './artifact-flavor.mjs';
import { PACKAGE_ARGUMENTS, PACKAGE_RESOLVED, PROJECT_FILE, checkProjectFingerprint, validateRewrittenPackageResolved } from './checked-in-project.mjs';
import { reportTo, newOutput, runCommand, execute, readReport, checkFingerprint, manualSigningArguments } from './release-io.mjs';
import { validateNativeBundle } from './release-bundle.mjs';
import { readSigning } from './release-export.mjs';

/**
 * Xcode may rewrite Package.resolved while it builds. Only its recognized alias rewrite is replaced by the checked-in bytes.
 * Anything else was not written by an accepted build, so it stays on disk and the archive fails.
 */
async function preservingPackageResolved(root, build) {
  const filename = path.join(root, PACKAGE_RESOLVED);
  const original = await fs.readFile(filename);
  const restore = async () => {
    try {
      const current = await fs.readFile(filename);
      if (current.equals(original)) return;
      validateRewrittenPackageResolved(original.toString('utf8'), current.toString('utf8'));
    } catch (error) {
      throw new Error(`Package.resolved conflict, left as it is (not restored): ${error.message}`, { cause: error });
    }
    await fs.writeFile(filename, original);
  };
  let result;
  try {
    result = await build();
  } catch (failure) {
    await restore().catch((conflict) => { throw new Error(`${conflict.message}\nThe build also failed: ${failure.message}`, { cause: failure }); });
    throw failure;
  }
  await restore();
  return result;
}

export async function archiveRelease({ preparedDir, outputDir, signingPath, run = runCommand, artifactFlavor = 'standard', repositoryRoot } = {}) {
  if (!['standard', 'public-hme'].includes(artifactFlavor)) throw new Error('Invalid release artifact flavor');
  if (signingPath !== undefined && artifactFlavor !== 'public-hme') throw new Error('Archive signing is only accepted for public HME release');
  const prepared = path.resolve(preparedDir || '');
  const report = await readReport(preparedDir, 'prepared', [artifactFlavor]);
  const archiveSigning = signingPath === undefined ? null : await readSigning(signingPath, report.config);
  if (!report.privacyIncluded) throw new Error('Invalid prepared project report');
  // The build reads the working tree, so it has to match the prepared report both before and after.
  const checkInputs = async () => {
    if (artifactFlavor === 'public-hme') await (await import('./public-hme.mjs')).verifyPublicPrepared({ repositoryRoot, preparedDir: prepared, report });
    await checkProjectFingerprint(repositoryRoot, report.projectFingerprint);
    await checkFingerprint(path.join(prepared, 'extension'), report.resources);
  };
  await checkInputs();
  const root = path.resolve(repositoryRoot);
  const destination = await newOutput(outputDir);
  const config = report.config;
  const archive = path.join(destination, `${config.appName}.xcarchive`);
  const project = ['-project', path.join(root, PROJECT_FILE)];
  const settings = [`IFAKERX_DEVELOPMENT_TEAM=${config.teamId}`, ...hmeCompilationArguments(artifactFlavor),
    `IFAKERX_EXTENSION_RESOURCES_DIR=${path.join(prepared, 'extension')}`,
    ...(artifactFlavor === 'public-hme' ? ['SWIFT_OPTIMIZATION_LEVEL=-O'] : []),
    ...(archiveSigning ? manualSigningArguments(config, archiveSigning) : [])];
  const built = await preservingPackageResolved(root, async () => {
    if (artifactFlavor === 'public-hme') {
      const shown = await execute(run, 'xcodebuild', [...project, '-target', config.appName, '-target', `${config.appName} Extension`,
        '-configuration', 'Release', '-sdk', 'iphoneos', ...PACKAGE_ARGUMENTS, '-showBuildSettings', ...settings],
      { cwd: root, logPath: path.join(destination, 'build-settings.log') });
      validateBuildSettingsOutput(shown.stdout, { appName: config.appName, flavor: artifactFlavor });
    }
    return execute(run, 'xcodebuild', [...project, '-scheme', config.appName,
      '-configuration', 'Release', '-destination', 'generic/platform=iOS', '-archivePath', archive,
      '-derivedDataPath', path.join(destination, 'DerivedData'), ...PACKAGE_ARGUMENTS, 'archive', ...settings],
    { cwd: root, logPath: path.join(destination, 'archive.log') });
  });
  if (artifactFlavor === 'public-hme') validateCompileLog(`${built.stdout}\n${built.stderr}`, artifactFlavor, compileModulesFor(config.appName));
  await checkInputs();
  await validateNativeBundle({ appPath: path.join(archive, `Products/Applications/${config.appName}.app`), report, run, logDir: destination, artifactFlavor });
  return reportTo(destination, { ...report, phase: 'archived', archiveValidated: true,
    ...(artifactFlavor === 'public-hme' ? { publicPreparedDir: prepared } : {}),
    ...(archiveSigning ? { archiveSigning: { mode: 'manual-existing-development', certificateSha1: archiveSigning.certificateSha1, profiles: archiveSigning.profiles } } : {}) });
}
