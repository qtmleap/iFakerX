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

const FAILURE_LINE = /\berror:|Signing for|CodeSign|provisioning profile|BUILD FAILED|ARCHIVE FAILED/i;
const FAILURE_CAUSE = /\berror:|Signing for|(?:BUILD|ARCHIVE) FAILED/i;

/** The lines of a failed xcodebuild that name the cause. A successful CodeSign step also matches, so causes take the 25 places first. */
export function failureDetails({ stdout = '', stderr = '' } = {}) {
  const lines = [...new Set(`${stderr}\n${stdout}`.split(/\r?\n/).map((line) => line.trim().slice(0, 600)).filter(Boolean))];
  const matching = lines.filter((line) => FAILURE_LINE.test(line));
  if (!matching.length) return lines.slice(-20);
  const causes = matching.filter((line) => FAILURE_CAUSE.test(line));
  const chosen = new Set([...causes, ...matching.filter((line) => !causes.includes(line)).reverse()].slice(0, 25));
  return matching.filter((line) => chosen.has(line));
}

export async function execute(run, command, args, options) {
  const result = await run(command, args, options);
  if (!result || result.code !== 0) {
    // The other commands read profiles and entitlements, so only xcodebuild output is repeated.
    const details = command === 'xcodebuild' ? failureDetails(result ?? undefined) : [];
    throw new Error([`${command} failed with exit code ${result?.code ?? 'unknown'}${result?.signal ? ` (${result.signal})` : ''}`, ...details].join('\n'));
  }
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

/** Pins the signing of the app and extension by command-line settings. Package targets do not read the IFAKERX_* names,
 * but a standard setting such as CODE_SIGN_IDENTITY would reach them and break the signing of their resource bundles. */
export function manualSigningArguments(config, signing) {
  return ['IFAKERX_CODE_SIGN_STYLE=Manual', `IFAKERX_CODE_SIGN_IDENTITY=${signing.certificateSha1}`,
    `IFAKERX_APP_PROFILE_SPECIFIER=${signing.profiles[config.bundleId]}`,
    `IFAKERX_EXTENSION_PROFILE_SPECIFIER=${signing.profiles[`${config.bundleId}.Extension`]}`, 'ENABLE_DEBUG_DYLIB=NO'];
}

export async function checkFingerprint(directory, expected) {
  const actual = await fingerprint(directory);
  if (!expected || JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('Prepared project fingerprint changed');
}
