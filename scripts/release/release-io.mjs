import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fingerprint, validateConfig } from './preflight.mjs';
import { validateArtifactFlavor } from './artifact-flavor.mjs';

export async function write(filename, content) {
  await fs.mkdir(path.dirname(filename), { recursive: true });
  await fs.writeFile(filename, content);
}

export async function reportTo(outputDir, report) {
  await write(path.join(outputDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  return report;
}

export async function newOutput(outputDir) {
  if (typeof outputDir !== 'string' || !outputDir.trim()) throw new Error('Explicit new outputDir is required');
  const destination = path.resolve(outputDir);
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.mkdir(destination);
  return destination;
}

export async function runCommand(command, args, { cwd, logPath } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.once('error', reject);
    child.once('close', async (code, signal) => {
      try {
        if (logPath) await write(logPath, `${stdout}${stderr}`);
        resolve({ code: code ?? 1, signal, stdout, stderr });
      } catch (error) { reject(error); }
    });
  });
}

export async function execute(run, command, args, options) {
  const result = await run(command, args, options);
  if (!result || result.code !== 0) throw new Error(`${command} failed with exit code ${result?.code ?? 'unknown'}${result?.signal ? ` (${result.signal})` : ''}`);
  return result;
}

export async function readReport(directory, phase, flavors = ['standard']) {
  if (typeof directory !== 'string' || !directory) throw new Error(`Explicit ${phase} directory is required`);
  const report = JSON.parse(await fs.readFile(path.join(directory, 'report.json'), 'utf8'));
  validateArtifactFlavor(report, flavors);
  validateConfig(report.config);
  if (report.phase !== phase || report.upload !== 'not-run') throw new Error(`Expected ${phase} report without upload`);
  return report;
}

/** Pins the signing of the app and extension by command-line settings. Package targets do not read the IFAKERX_* names. */
export function manualSigningArguments(config, signing) {
  return ['IFAKERX_CODE_SIGN_STYLE=Manual', `CODE_SIGN_IDENTITY=${signing.certificateSha1}`,
    `IFAKERX_APP_PROFILE_SPECIFIER=${signing.profiles[config.bundleId]}`,
    `IFAKERX_EXTENSION_PROFILE_SPECIFIER=${signing.profiles[`${config.bundleId}.Extension`]}`, 'ENABLE_DEBUG_DYLIB=NO'];
}

export async function checkFingerprint(directory, expected) {
  const actual = await fingerprint(directory);
  if (!expected || JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('Prepared project fingerprint changed');
}
