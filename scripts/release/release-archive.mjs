import fs from 'node:fs/promises';
import path from 'node:path';
import { fingerprint } from './preflight.mjs';
import { compileModulesFor, hmeCompilationArguments, validateBuildSettingsOutput, validateCompileLog } from './artifact-flavor.mjs';
import { reportTo, newOutput, runCommand, execute, readReport, checkFingerprint } from './release-io.mjs';
import { validateNativeBundle } from './release-bundle.mjs';
import { readSigning } from './release-export.mjs';

export async function archiveRelease({ preparedDir, outputDir, signingPath, run = runCommand, artifactFlavor = 'standard', repositoryRoot } = {}) {
  if (!['standard', 'public-hme'].includes(artifactFlavor)) throw new Error('Invalid release artifact flavor');
  if (signingPath !== undefined && artifactFlavor !== 'public-hme') throw new Error('Archive signing is only accepted for public HME release');
  const prepared = path.resolve(preparedDir || '');
  const report = await readReport(preparedDir, 'prepared', [artifactFlavor]);
  const archiveSigning = signingPath === undefined ? null : await readSigning(signingPath, report.config);
  if (artifactFlavor === 'public-hme') await (await import('./public-hme.mjs')).verifyPublicPrepared({ repositoryRoot, preparedDir: prepared, report });
  if (!report.privacyIncluded || !report.projectRelativeDir || path.isAbsolute(report.projectRelativeDir) || report.projectRelativeDir.split(path.sep).includes('..')) throw new Error('Invalid prepared project report');
  const frozenProject = path.join(prepared, report.projectRelativeDir);
  await checkFingerprint(frozenProject, report.projectFingerprint);
  const destination = await newOutput(outputDir);
  const config = report.config;
  let project = frozenProject;
  let archiveProjectFingerprint;
  if (archiveSigning) {
    project = path.join(destination, 'project');
    await fs.cp(frozenProject, project, { recursive: true, errorOnExist: true });
    const pbxPath = path.join(project, `${config.appName}.xcodeproj/project.pbxproj`);
    const { patchDevelopmentSigning } = await import('./development.mjs');
    await fs.writeFile(pbxPath, patchDevelopmentSigning(await fs.readFile(pbxPath, 'utf8'), config, archiveSigning));
    archiveProjectFingerprint = await fingerprint(project);
  }
  const archive = path.join(destination, `${config.appName}.xcarchive`);
  const compilation = [...hmeCompilationArguments(artifactFlavor), ...(artifactFlavor === 'public-hme' ? ['SWIFT_OPTIMIZATION_LEVEL=-O'] : [])];
  if (artifactFlavor === 'public-hme') {
    const settings = await execute(run, 'xcodebuild', ['-project', path.join(project, `${config.appName}.xcodeproj`), '-alltargets',
      '-configuration', 'Release', '-sdk', 'iphoneos', '-showBuildSettings', ...compilation],
    { cwd: project, logPath: path.join(destination, 'build-settings.log') });
    validateBuildSettingsOutput(settings.stdout, { appName: config.appName, flavor: artifactFlavor });
  }
  const built = await execute(run, 'xcodebuild', ['-project', path.join(project, `${config.appName}.xcodeproj`), '-scheme', config.appName,
    '-configuration', 'Release', '-destination', 'generic/platform=iOS', '-archivePath', archive,
    '-derivedDataPath', path.join(destination, 'DerivedData'), 'archive', `DEVELOPMENT_TEAM=${config.teamId}`, ...(archiveSigning ? [] : ['CODE_SIGN_STYLE=Automatic']), ...compilation],
  { cwd: project, logPath: path.join(destination, 'archive.log') });
  if (artifactFlavor === 'public-hme') validateCompileLog(`${built.stdout}\n${built.stderr}`, artifactFlavor, compileModulesFor(config.appName));
  await validateNativeBundle({ appPath: path.join(archive, `Products/Applications/${config.appName}.app`), report, run, logDir: destination, artifactFlavor });
  return reportTo(destination, { ...report, phase: 'archived', archiveValidated: true,
    ...(artifactFlavor === 'public-hme' ? { publicPreparedDir: prepared } : {}),
    ...(archiveSigning ? { archiveSigning: { mode: 'manual-existing-development', certificateSha1: archiveSigning.certificateSha1, profiles: archiveSigning.profiles }, archiveProjectFingerprint } : {}) });
}
