import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fingerprint, validateConfig } from './preflight.mjs';
import { sha256 } from './preflight.mjs';
import { patchDevelopmentSigning } from './development.mjs';
import { hostLocaleFilesFor, hmeCompilationArguments, validateArtifactFlavor, validateCompileLog, compileModulesFor } from './artifact-flavor.mjs';
import { stageKeyboard } from './keyboard-composition.mjs';
import { validateKeyboardBuildSettings, validateKeyboardDevelopmentBundle } from './keyboard-bundle.mjs';
import { KEYBOARD_BUNDLE_ID, KEYBOARD_TARGET, validateKeyboardConfig, validateKeyboardManifest, same } from './keyboard-contract.mjs';
import { execute, runCommand, reportTo, checkFingerprint } from './release-io.mjs';

const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const buildSourceFiles = ['keyboard-development.mjs', 'keyboard-composition.mjs', 'keyboard-contract.mjs', 'keyboard-bundle.mjs',
  'keyboard-data.mjs', 'keyboard-project.rb', 'development.mjs', 'release-bundle.mjs'];

async function buildSourceHashes() {
  return Object.fromEntries(await Promise.all(buildSourceFiles.map(async filename => [`scripts/release/${filename}`,
    sha256(await fs.readFile(path.join(repositoryRoot, 'scripts/release', filename)))])));
}

function probeRuby({ command, args }, script, env) {
  return spawnSync(command, [...args, '-e', script], { env, encoding: 'utf8', timeout: 60000 });
}

// Fastlane depends on xcodeproj, so its interpreter and gem home work even when `ruby` lacks the gem.
function fastlaneRuby(env) {
  for (const directory of (env.PATH || '').split(path.delimiter).filter(Boolean)) {
    try {
      const bin = path.dirname(realpathSync(path.join(directory, 'fastlane')));
      // Homebrew keeps the gems under ../libexec; a RubyGems install keeps them next to bin/.
      const gemHome = [path.resolve(bin, '../libexec'), path.resolve(bin, '..')].find(home => existsSync(path.join(home, 'specifications')));
      if (!gemHome) continue;
      const [command, ...args] = readFileSync(path.join(gemHome, 'bin/fastlane'), 'utf8').split('\n')[0].replace(/^#!/, '').trim().split(/\s+/);
      if (!path.isAbsolute(command)) continue;
      const paths = probeRuby({ command, args }, 'print Gem.path.join(File::PATH_SEPARATOR)', env);
      if (paths.status !== 0) continue;
      // The release runner has no environment option, so GEM_PATH travels through env(1).
      return { command: '/usr/bin/env', args: [`GEM_PATH=${[gemHome, paths.stdout].join(path.delimiter)}`, command, ...args] };
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) throw error;
    }
  }
  return null;
}

export function resolveKeyboardRuby(env = process.env) {
  const loads = candidate => probeRuby(candidate, 'require "xcodeproj"', env).status === 0;
  if (env.IFAKERX_RUBY) {
    const explicit = { command: env.IFAKERX_RUBY, args: [] };
    if (!loads(explicit)) throw new Error(`IFAKERX_RUBY cannot load the xcodeproj gem: ${env.IFAKERX_RUBY}`);
    return explicit;
  }
  const system = { command: 'ruby', args: [] };
  if (loads(system)) return system;
  const fallback = fastlaneRuby(env);
  if (fallback && loads(fallback)) return fallback;
  throw new Error('Ruby with the xcodeproj gem is required: set IFAKERX_RUBY or install fastlane');
}

export async function readKeyboardSigning(filename, config) {
  const handle = await fs.open(filename, 'r');
  let bytes;
  try { bytes = Buffer.alloc(4097); const result = await handle.read(bytes, 0, bytes.length, 0); bytes = bytes.subarray(0, result.bytesRead); }
  finally { await handle.close(); }
  let input;
  try { input = JSON.parse(bytes.toString('utf8')); } catch { throw new Error('Invalid keyboard development signing file'); }
  const ids = [config.bundleId, `${config.bundleId}.Extension`, KEYBOARD_BUNDLE_ID].sort();
  if (bytes.length > 4096 || !input || !same(Object.keys(input).sort(), ['certificateSha1', 'provisioningProfiles', 'teamId']) ||
    input.teamId !== config.teamId || typeof input.certificateSha1 !== 'string' || !/^[a-f0-9]{40}$/i.test(input.certificateSha1) ||
    !input.provisioningProfiles || !same(Object.keys(input.provisioningProfiles).sort(), ids) || ids.some(id => !uuid.test(input.provisioningProfiles[id]))) throw new Error('Invalid keyboard development signing file');
  return { certificateSha1: input.certificateSha1.toLowerCase(), profiles: input.provisioningProfiles };
}

function relativeProject(report) {
  if (typeof report.projectRelativeDir !== 'string' || !report.projectRelativeDir || path.isAbsolute(report.projectRelativeDir) || report.projectRelativeDir.split(/[\\/]/).includes('..')) throw new Error('Invalid prepared keyboard project path');
  return report.projectRelativeDir;
}

async function canonicalPath(filename) {
  let candidate = path.resolve(filename);
  const missing = [];
  for (;;) {
    try { return path.resolve(await fs.realpath(candidate), ...missing.reverse()); }
    catch (error) {
      if (error.code !== 'ENOENT' || path.dirname(candidate) === candidate) throw error;
      missing.push(path.basename(candidate));
      candidate = path.dirname(candidate);
    }
  }
}

export async function resolveKeyboardDerivedDataDir({ derivedDataDir, preparedProject, outputProject, outputDir }) {
  if (derivedDataDir !== undefined && (typeof derivedDataDir !== 'string' || !path.isAbsolute(derivedDataDir))) throw new Error('Explicit keyboard DerivedData path must be absolute');
  const selected = path.resolve(derivedDataDir ?? path.join(outputDir, 'DerivedData'));
  const cache = await canonicalPath(selected);
  const inside = (parent, child) => {
    const relative = path.relative(parent, child);
    return relative === '' || relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  };
  for (const project of [preparedProject, outputProject]) {
    const canonical = await canonicalPath(project);
    if (inside(canonical, cache) || inside(cache, canonical)) throw new Error('Keyboard DerivedData path must not overlap a prepared or output project');
  }
  return selected;
}

export async function buildKeyboardDevelopment({ preparedDir, outputDir, signingPath, deviceId, derivedDataDir, run = runCommand }) {
  if (!/^[A-Fa-f0-9]{8}-[A-Fa-f0-9]{16}$/.test(deviceId || '')) throw new Error('Explicit development device UDID required');
  const input = JSON.parse(await fs.readFile(path.join(preparedDir, 'report.json'), 'utf8'));
  validateArtifactFlavor(input, ['debug-hme']);
  if (input.phase !== 'prepared' || input.upload !== 'not-run' || Object.hasOwn(input, 'keyboard')) throw new Error('Prepared debug-hme report without keyboard required');
  const config = validateKeyboardConfig(validateConfig(input.config));
  const project = path.join(preparedDir, relativeProject(input));
  const derivedData = await resolveKeyboardDerivedDataDir({ derivedDataDir, preparedProject: project, outputProject: path.join(outputDir, 'project'), outputDir });
  await checkFingerprint(project, input.projectFingerprint);
  if (!input.hostLocalizations || !same(Object.keys(input.hostLocalizations).sort(), hostLocaleFilesFor('debug-hme').sort())) throw new Error('Prepared keyboard localization set mismatch');
  const signing = await readKeyboardSigning(signingPath, config);
  const keyboardBuildSources = await buildSourceHashes();
  const ruby = resolveKeyboardRuby();
  await fs.mkdir(outputDir);
  const copiedProject = path.join(outputDir, 'project');
  await fs.cp(project, copiedProject, { recursive: true, errorOnExist: true });
  const pbxPath = path.join(copiedProject, `${config.appName}.xcodeproj/project.pbxproj`);
  const pairSigning = { certificateSha1: signing.certificateSha1, profiles: Object.fromEntries([config.bundleId, `${config.bundleId}.Extension`].map(id => [id, signing.profiles[id]])) };
  await fs.writeFile(pbxPath, patchDevelopmentSigning(await fs.readFile(pbxPath, 'utf8'), config, pairSigning));
  const staged = await stageKeyboard({ project: copiedProject, report: input, repositoryRoot });
  const report = { ...input, ...staged, keyboardBuildSources, projectRelativeDir: 'project', derivedDataDir: derivedData };
  validateKeyboardManifest(report);
  const injectionPath = path.join(outputDir, 'keyboard-injection.json');
  await fs.writeFile(injectionPath, JSON.stringify({ config, signing }, null, 2) + '\n');
  await execute(run, ruby.command, [...ruby.args, path.join(repositoryRoot, 'scripts/release/keyboard-project.rb'), copiedProject, injectionPath], { logPath: path.join(outputDir, 'keyboard-injection.log') });
  const finalProjectFingerprint = await fingerprint(copiedProject);
  await reportTo(outputDir, { ...report, phase: 'keyboard-development-prepared', deviceId, signing, finalProjectFingerprint, upload: 'not-run', installed: false });
  const common = ['-project', path.join(copiedProject, `${config.appName}.xcodeproj`), '-configuration', 'Debug', 'CODE_SIGNING_ALLOWED=YES', ...hmeCompilationArguments('debug-hme')];
  const settings = await execute(run, 'xcodebuild', [...common, '-alltargets', '-sdk', 'iphoneos', '-showBuildSettings'], { logPath: path.join(outputDir, 'build-settings.log') });
  validateKeyboardBuildSettings(settings.stdout || '', { config, signing });
  const built = await execute(run, 'xcodebuild', [...common, '-scheme', config.appName, '-destination', `platform=iOS,id=${deviceId}`, '-derivedDataPath', derivedData, 'build'], { logPath: path.join(outputDir, 'build.log') });
  // The command-line HME condition also reaches the keyboard target, so its compile commands are expected.
  validateCompileLog(`${built.stdout || ''}${built.stderr || ''}`, 'debug-hme', { ...compileModulesFor(config.appName), additionalModules: [KEYBOARD_TARGET] });
  await checkFingerprint(copiedProject, finalProjectFingerprint);
  if (!same(await buildSourceHashes(), keyboardBuildSources)) throw new Error('Keyboard build implementation changed during build');
  const appPath = path.join(derivedData, 'Build/Products/Debug-iphoneos', `${config.appName}.app`);
  await validateKeyboardDevelopmentBundle({ appPath, report, signing, deviceId, logDir: outputDir, run });
  return reportTo(outputDir, { ...report, phase: 'keyboard-development-verified', deviceId, appPath, signing,
    finalProjectFingerprint, finalBundleFingerprint: await fingerprint(appPath), installed: false, upload: 'not-run' });
}

export async function installKeyboardDevelopment({ buildDir, run = runCommand }) {
  const report = JSON.parse(await fs.readFile(path.join(buildDir, 'report.json'), 'utf8'));
  validateArtifactFlavor(report, ['debug-hme']);
  if (report.phase !== 'keyboard-development-verified' || report.installed !== false || report.upload !== 'not-run') throw new Error('Verified uninstalled keyboard development bundle required');
  await checkFingerprint(path.join(buildDir, relativeProject(report)), report.finalProjectFingerprint);
  await checkFingerprint(report.appPath, report.finalBundleFingerprint);
  validateKeyboardManifest(report);
  await validateKeyboardDevelopmentBundle({ appPath: report.appPath, report, signing: report.signing, deviceId: report.deviceId, logDir: buildDir, run });
  await reportTo(buildDir, { ...report, installed: 'attempting' });
  await execute(run, 'xcrun', ['devicectl', 'device', 'install', 'app', '--device', report.deviceId, '--json-output', path.join(buildDir, 'install.json'), report.appPath], { logPath: path.join(buildDir, 'install.log') });
  await reportTo(buildDir, { ...report, installed: true, launched: false });
  await execute(run, 'xcrun', ['devicectl', 'device', 'process', 'launch', '--device', report.deviceId, '--terminate-existing', '--json-output', path.join(buildDir, 'launch.json'), report.config.bundleId], { logPath: path.join(buildDir, 'launch.log') });
  return reportTo(buildDir, { ...report, installed: true, launched: true });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [operation, ...args] = process.argv.slice(2);
  const result = operation === 'build' ? await buildKeyboardDevelopment({ preparedDir: path.resolve(args[0]), outputDir: path.resolve(args[1]), signingPath: path.resolve(args[2]), deviceId: args[3], derivedDataDir: args[4] }) :
    operation === 'install' ? await installKeyboardDevelopment({ buildDir: path.resolve(args[0]) }) : null;
  if (!result) throw new Error('Use keyboard-development.mjs build <prepared> <new-output> <signing-json> <UDID> [absolute-DerivedData] or install <build>');
  process.stdout.write(JSON.stringify({ phase: result.phase, installed: result.installed, build: result.config.build }) + '\n');
}
