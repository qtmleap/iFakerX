import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { sha256 } from './preflight.mjs';
import { write, reportTo, newOutput, runCommand, execute, readReport } from './release-io.mjs';
import { validateNativeBundle, readPlistJson } from './release-bundle.mjs';

const SIGNING_FILE_LIMIT = 16384;
const SIGNING_KEYS = ['certificateSha1', 'provisioningProfiles', 'teamId'];
const PROFILE_UUID = /^[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$/;

function exactKeys(value, expected) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...expected].sort());
}

export async function readSigning(signingPath, config) {
  const invalid = () => new Error('Invalid manual signing file');
  if (typeof signingPath !== 'string' || !signingPath.trim() || signingPath.includes('\0')) throw invalid();
  try {
    const info = await fs.lstat(signingPath);
    if (!info.isFile() || info.isSymbolicLink() || info.size > SIGNING_FILE_LIMIT) throw invalid();
    let content;
    const handle = await fs.open(signingPath, 'r');
    try {
      const buffer = Buffer.alloc(SIGNING_FILE_LIMIT + 1);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      if (bytesRead > SIGNING_FILE_LIMIT) throw invalid();
      content = buffer.subarray(0, bytesRead).toString('utf8');
    } finally {
      await handle.close();
    }
    const document = JSON.parse(content);
    const bundleIds = [config.bundleId, `${config.bundleId}.Extension`];
    if (!exactKeys(document, SIGNING_KEYS) || document.teamId !== config.teamId ||
      typeof document.certificateSha1 !== 'string' || !/^[0-9a-fA-F]{40}$/.test(document.certificateSha1) ||
      !exactKeys(document.provisioningProfiles, bundleIds) ||
      bundleIds.some((bundleId) => typeof document.provisioningProfiles[bundleId] !== 'string' || !PROFILE_UUID.test(document.provisioningProfiles[bundleId]))) throw invalid();
    return { certificateSha1: document.certificateSha1.toLowerCase(),
      profiles: Object.fromEntries(bundleIds.map((bundleId) => [bundleId, document.provisioningProfiles[bundleId]])) };
  } catch (error) {
    throw invalid();
  }
}

function exportOptions(config, signing) {
  const style = signing ? 'manual' : 'automatic';
  const pins = signing ? `<key>signingCertificate</key><string>${signing.certificateSha1}</string>\n<key>provisioningProfiles</key><dict>\n${Object.entries(signing.profiles).map(([bundleId, uuid]) => `<key>${bundleId}</key><string>${uuid}</string>\n`).join('')}</dict>\n` : '';
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n<key>method</key><string>app-store-connect</string>\n<key>destination</key><string>export</string>\n<key>teamID</key><string>${config.teamId}</string>\n<key>signingStyle</key><string>${style}</string>\n${pins}<key>manageAppVersionAndBuildNumber</key><false/>\n</dict></plist>\n`;
}

async function validateDistributionBundle({ appPath, config, destination, run, signing }) {
  const temporary = await fs.mkdtemp(path.join(destination, 'profile-check-'));
  try {
    for (const [kind, directory, bundleId] of [['app', appPath, config.bundleId],
      ['extension', path.join(appPath, `PlugIns/${config.appName} Extension.appex`), `${config.bundleId}.Extension`]]) {
      const signature = await execute(run, 'codesign', ['-dv', '--verbose=4', directory]);
      if (!new RegExp(`^Authority=(?:Apple Distribution|iPhone Distribution): [^\\n]+ \\(${config.teamId}\\)$`, 'm').test(`${signature.stdout || ''}\n${signature.stderr || ''}`)) throw new Error(`Exported ${kind} lacks a distribution signature`);
      const entitlementsPath = path.join(temporary, `${kind}-entitlements.plist`);
      const signed = await execute(run, 'codesign', ['-d', '--entitlements', ':-', directory]);
      await write(entitlementsPath, signed.stdout || '');
      const entitlements = await readPlistJson(run, ['-convert', 'json', '-o', '-', entitlementsPath], `${kind} exported entitlements`);
      const applicationIdentifier = `${config.teamId}.${bundleId}`;
      const checkEntitlements = (values) => values?.['get-task-allow'] === false &&
        values['application-identifier'] === applicationIdentifier && values['com.apple.developer.team-identifier'] === config.teamId &&
        JSON.stringify(values['com.apple.security.application-groups']) === JSON.stringify([`group.${config.bundleId}`]);
      if (!checkEntitlements(entitlements)) throw new Error(`Exported ${kind} entitlements do not match distribution identity`);
      const profilePath = path.join(temporary, `${kind}-profile.plist`);
      await execute(run, 'security', ['cms', '-D', '-i', path.join(directory, 'embedded.mobileprovision'), '-o', profilePath]);
      await execute(run, 'plutil', ['-lint', profilePath]);
      const extract = async (key) => readPlistJson(run, ['-extract', key, 'json', '-o', '-', profilePath], `${kind} profile ${key}`);
      const profileEntitlements = await extract('Entitlements');
      const teamIdentifiers = await extract('TeamIdentifier');
      const applicationPrefixes = await extract('ApplicationIdentifierPrefix');
      if (!checkEntitlements(profileEntitlements) || JSON.stringify(teamIdentifiers) !== JSON.stringify([config.teamId]) || JSON.stringify(applicationPrefixes) !== JSON.stringify([config.teamId])) throw new Error(`Exported ${kind} profile identity mismatch`);
      if (signing) {
        const embeddedUuid = (await execute(run, 'plutil', ['-extract', 'UUID', 'raw', '-expect', 'string', '-o', '-', profilePath])).stdout.trim();
        if (typeof embeddedUuid !== 'string' || embeddedUuid.toLowerCase() !== signing.profiles[bundleId].toLowerCase()) throw new Error(`Exported ${kind} profile does not match the pinned profile`);
        const certificatePrefix = path.join(temporary, `${kind}-certificate-`);
        await execute(run, 'codesign', ['-d', `--extract-certificates=${certificatePrefix}`, directory]);
        const leaf = await fs.readFile(`${certificatePrefix}0`);
        if (crypto.createHash('sha1').update(leaf).digest('hex') !== signing.certificateSha1) throw new Error(`Exported ${kind} certificate does not match the pinned certificate`);
      }
      for (const key of ['ProvisionedDevices', 'ProvisionsAllDevices']) {
        const result = await run('plutil', ['-extract', key, 'xml1', '-o', '-', profilePath]);
        if (!result || result.code !== 1) throw new Error(`Exported ${kind} profile is not an App Store profile: ${key}`);
      }
    }
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}

export async function exportRelease({ archiveDir, outputDir, signingPath, run = runCommand, artifactFlavor = 'standard', repositoryRoot } = {}) {
  if (!['standard', 'public-hme'].includes(artifactFlavor)) throw new Error('Invalid release artifact flavor');
  const report = await readReport(archiveDir, 'archived', [artifactFlavor]);
  if (artifactFlavor === 'public-hme') await (await import('./public-hme.mjs')).verifyPublicPrepared({ repositoryRoot, preparedDir: report.publicPreparedDir, report });
  if (!report.archiveValidated) throw new Error('Archive was not validated');
  const config = report.config;
  const signing = signingPath === undefined ? null : await readSigning(signingPath, config);
  const archive = path.resolve(archiveDir, `${config.appName}.xcarchive`);
  const destination = await newOutput(outputDir);
  await validateNativeBundle({ appPath: path.join(archive, `Products/Applications/${config.appName}.app`), report, run, logDir: destination, artifactFlavor });
  const optionsPath = path.join(destination, 'ExportOptions.plist');
  await write(optionsPath, exportOptions(config, signing));
  const products = path.join(destination, 'products');
  await execute(run, 'xcodebuild', ['-exportArchive', '-archivePath', archive, '-exportPath', products, '-exportOptionsPlist', optionsPath], { logPath: path.join(destination, 'export.log') });
  const ipas = (await fs.readdir(products)).filter((filename) => filename.endsWith('.ipa'));
  if (ipas.length !== 1) throw new Error('Export did not produce exactly one IPA');
  const ipa = path.join(products, ipas[0]);
  await execute(run, 'unzip', ['-tq', ipa], { logPath: path.join(destination, 'ipa-integrity.log') });
  const listing = await execute(run, 'unzip', ['-Z1', ipa]);
  const entries = (listing.stdout || '').split(/\r?\n/).filter(Boolean);
  const appPrefix = `Payload/${config.appName}.app/`;
  if (!entries.some((entry) => entry.startsWith(appPrefix)) || entries.some((entry) => entry.startsWith('/') || entry.includes('\\') || entry.includes('\0') || entry.split('/').includes('..') || (entry.startsWith('Payload/') && entry !== 'Payload/' && !entry.startsWith(appPrefix)))) throw new Error('Unexpected or unsafe IPA payload path');
  const unpacked = path.join(destination, 'unpacked');
  await fs.mkdir(unpacked);
  await execute(run, 'unzip', ['-q', ipa, 'Payload/*', '-d', unpacked], { logPath: path.join(destination, 'ipa-extract.log') });
  const payload = path.join(unpacked, 'Payload');
  if (JSON.stringify(await fs.readdir(payload)) !== JSON.stringify([`${config.appName}.app`])) throw new Error('IPA must contain exactly the expected Payload app');
  const appPath = path.join(payload, `${config.appName}.app`);
  await validateNativeBundle({ appPath, report, run, logDir: path.join(destination, 'payload-validation'), artifactFlavor });
  await validateDistributionBundle({ appPath, config, destination, run, signing });
  return reportTo(destination, { ...report, phase: 'exported', ipaValidated: true, distributionValidated: true,
    ...(signing ? { signing: { mode: 'manual-existing', certificateSha1: signing.certificateSha1, profiles: signing.profiles } } : {}),
    ipa: path.relative(destination, ipa), ipaSha256: sha256(await fs.readFile(ipa)), appleValidation: 'not-run', upload: 'not-run', testFlight: 'not-released' });
}
