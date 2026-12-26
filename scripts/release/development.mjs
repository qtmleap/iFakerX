import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { fingerprint, validateConfig } from './preflight.mjs';
import { buildConfigOwners } from './project.mjs';
import { runCommand, validateNativeBundle } from './release.mjs';
import { validateArtifactFlavor, hostLocaleFilesFor, hmeCompilationArguments, validateBuildSettingsOutput, validateCompileLog, compileModulesFor } from './artifact-flavor.mjs';
import { validateKeyboardManifest, validateKeyboardEntitlements, keyboardBundleEntries } from './keyboard-contract.mjs';

const DEVELOPMENT_FLAVORS = ['standard', 'debug-hme'];

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sha1 = /^[0-9a-f]{40}$/i;
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const hashCertificate = bytes => crypto.createHash('sha1').update(bytes).digest('hex');

export function validateDevelopmentMetadata(input) {
  const { bundleId, teamId, appGroup, deviceId, pinnedProfile, pinnedCertificate, certificateSha1, entitlements, profile, now = new Date() } = input;
  const check = values => values?.['get-task-allow'] === true && values['application-identifier'] === `${teamId}.${bundleId}` &&
    values['com.apple.developer.team-identifier'] === teamId && same(values['com.apple.security.application-groups'], [appGroup]);
  if (!uuid.test(pinnedProfile) || !sha1.test(pinnedCertificate) || !check(entitlements) || !check(profile?.entitlements) ||
    profile.uuid?.toLowerCase() !== pinnedProfile.toLowerCase() || !same(profile.teamIds, [teamId]) || !same(profile.prefixes, [teamId]) ||
    !Array.isArray(profile.devices) || !profile.devices.includes(deviceId) || profile.provisionsAllDevices !== false ||
    !Number.isFinite(Date.parse(profile.expires)) || Date.parse(profile.expires) <= Number(now) ||
    certificateSha1?.toLowerCase() !== pinnedCertificate.toLowerCase() ||
    !Array.isArray(profile.certificateSha1s) || !profile.certificateSha1s.includes(pinnedCertificate.toLowerCase())) {
    throw new Error('Development signature or provisioning metadata mismatch');
  }
  return true;
}

async function execute(run, command, args, options) {
  const result = await run(command, args, options);
  if (!result || result.code !== 0) throw new Error(`Development ${command} failed (${result?.code ?? 'unknown'})`);
  return result;
}

export async function readDevelopmentSigning(filename, config) {
  const handle = await fs.open(filename, 'r');
  let content;
  try {
    const bytes = Buffer.alloc(4097);
    const result = await handle.read(bytes, 0, bytes.length, 0);
    content = bytes.subarray(0, result.bytesRead).toString('utf8');
  } finally { await handle.close(); }
  if (Buffer.byteLength(content) > 4096) throw new Error('Invalid development signing file');
  const input = JSON.parse(content);
  const ids = [config.bundleId, `${config.bundleId}.Extension`].sort();
  if (!same(Object.keys(input).sort(), ['certificateSha1', 'provisioningProfiles', 'teamId']) || input.teamId !== config.teamId ||
    typeof input.certificateSha1 !== 'string' || !sha1.test(input.certificateSha1) ||
    !input.provisioningProfiles || !same(Object.keys(input.provisioningProfiles).sort(), ids) || ids.some(id => !uuid.test(input.provisioningProfiles[id]))) {
    throw new Error('Invalid development signing file');
  }
  return { certificateSha1: input.certificateSha1.toLowerCase(), profiles: input.provisioningProfiles };
}

export function patchDevelopmentSigning(source, config, signing) {
  const configOwners = buildConfigOwners(source);
  let targets = 0;
  const result = source.replace(/([A-F0-9]{24}) \/\* ([^\n]+) \*\/ = \{\n\t\t\tisa = XCBuildConfiguration;(?:\n\t\t\tbaseConfigurationReference = [^;]+;)?\n\t\t\tbuildSettings = \{([\s\S]*?)\n\t\t\t\};\n\t\t\tname = (Debug|Release);\n\t\t\};/g, (block, identifier, title) => {
    const owner = title.includes('PBXNativeTarget') ? title : (configOwners.get(identifier) || title);
    if (!owner.includes('PBXNativeTarget')) return block;
    const extension = owner.includes(`"${config.appName} Extension"`);
    const bundleId = `${config.bundleId}${extension ? '.Extension' : ''}`;
    if (!extension && !owner.includes(`"${config.appName}"`)) throw new Error('Unexpected development target');
    if ((block.match(/CODE_SIGN_STYLE = Automatic;/g) || []).length !== 1 || /PROVISIONING_PROFILE|CODE_SIGN_IDENTITY|ENABLE_DEBUG_DYLIB/.test(block)) throw new Error('Unexpected inherited development signing');
    targets += 1;
    return block.replace('CODE_SIGN_STYLE = Automatic;', `CODE_SIGN_STYLE = Manual;\n\t\t\t\tENABLE_DEBUG_DYLIB = NO;\n\t\t\t\tCODE_SIGN_IDENTITY = "${signing.certificateSha1}";\n\t\t\t\tPROVISIONING_PROFILE_SPECIFIER = "${signing.profiles[bundleId]}";`);
  });
  if (targets !== 4) throw new Error(`Unexpected development configuration count (${targets})`);
  return result;
}

export async function validateDevelopmentBundle({ appPath, report, signing, deviceId, logDir, run = runCommand }) {
  await validateNativeBundle({ appPath, report, run, logDir, development: true });
  return validateDevelopmentSignatures({ appPath, report, signing, deviceId, logDir, run });
}

export async function validateDevelopmentSignatures({ appPath, report, signing, deviceId, logDir, run = runCommand, keyboard = false }) {
  const config = validateConfig(report.config);
  if (keyboard) validateKeyboardManifest(report);
  const bundles = keyboard ? keyboardBundleEntries(appPath, config) : [['app', appPath, config.bundleId],
    ['extension', path.join(appPath, `PlugIns/${config.appName} Extension.appex`), `${config.bundleId}.Extension`]];
  const temporary = await fs.mkdtemp(path.join(logDir, 'development-profile-'));
  try {
    for (const [kind, directory, bundleId] of bundles) {
      const signature = await execute(run, 'codesign', ['-dv', '--verbose=4', directory]);
      if (!/^Authority=Apple Development: /m.test(`${signature.stdout || ''}\n${signature.stderr || ''}`)) throw new Error(`Development ${kind} signature required`);
      const signed = await execute(run, 'codesign', ['-d', '--entitlements', ':-', directory]);
      const entitlementPath = path.join(temporary, `${kind}-entitlements.plist`);
      await fs.writeFile(entitlementPath, signed.stdout);
      const entitlements = JSON.parse((await execute(run, 'plutil', ['-convert', 'json', '-o', '-', entitlementPath])).stdout);
      const profilePath = path.join(temporary, `${kind}-profile.plist`);
      await execute(run, 'security', ['cms', '-D', '-i', path.join(directory, 'embedded.mobileprovision'), '-o', profilePath]);
      const extract = async (key, format = 'json') => {
        const text = (await execute(run, 'plutil', ['-extract', key, format, '-o', '-', profilePath])).stdout;
        return format === 'json' ? JSON.parse(text) : text.trim();
      };
      const certificateXml = await extract('DeveloperCertificates', 'xml1');
      const certificates = [...certificateXml.matchAll(/<data>([\s\S]*?)<\/data>/g)].map(match => hashCertificate(Buffer.from(match[1].replace(/\s/g, ''), 'base64')));
      const allDevices = await run('plutil', ['-extract', 'ProvisionsAllDevices', 'xml1', '-o', '-', profilePath]);
      if (allDevices?.code !== 1) throw new Error('Development profile must not allow all devices');
      const certificatePrefix = path.join(temporary, `${kind}-certificate-`);
      await execute(run, 'codesign', ['-d', `--extract-certificates=${certificatePrefix}`, directory]);
      const profileEntitlements = await extract('Entitlements');
      if (keyboard) {
        const permitted = ['application-identifier', 'com.apple.developer.team-identifier', 'get-task-allow', 'com.apple.security.application-groups', 'keychain-access-groups'];
        if ([entitlements, profileEntitlements].some(values => Object.keys(values).some(key => !permitted.includes(key)))) throw new Error(`Prohibited development ${kind} entitlement`);
        if (kind === 'keyboard') {
          validateKeyboardEntitlements(entitlements);
          validateKeyboardEntitlements(profileEntitlements, { profile: true });
        }
      }
      validateDevelopmentMetadata({ bundleId, teamId: config.teamId, appGroup: `group.${config.bundleId}`, deviceId,
        pinnedProfile: signing.profiles[bundleId], pinnedCertificate: signing.certificateSha1,
        certificateSha1: hashCertificate(await fs.readFile(`${certificatePrefix}0`)), entitlements,
        profile: { uuid: await extract('UUID', 'raw'), teamIds: await extract('TeamIdentifier'), prefixes: await extract('ApplicationIdentifierPrefix'),
          devices: await extract('ProvisionedDevices'), expires: await extract('ExpirationDate', 'raw'), certificateSha1s: certificates,
          entitlements: profileEntitlements, provisionsAllDevices: false } });
    }
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
  return true;
}

export async function buildDevelopment({ preparedDir, outputDir, signingPath, deviceId, run = runCommand }) {
  if (!/^[A-Fa-f0-9]{8}-[A-Fa-f0-9]{16}$/.test(deviceId || '')) throw new Error('Explicit development device UDID required');
  const report = JSON.parse(await fs.readFile(path.join(preparedDir, 'report.json'), 'utf8'));
  const flavor = validateArtifactFlavor(report, DEVELOPMENT_FLAVORS);
  const config = validateConfig(report.config);
  if (report.phase !== 'prepared' || report.upload !== 'not-run' || !report.projectRelativeDir || path.isAbsolute(report.projectRelativeDir) || report.projectRelativeDir.split(path.sep).includes('..')) throw new Error('Invalid development prepared report');
  const project = path.join(preparedDir, report.projectRelativeDir);
  if (!same(await fingerprint(project), report.projectFingerprint)) throw new Error('Prepared development project changed');
  if (!report.hostLocalizations || !same(Object.keys(report.hostLocalizations).sort(), [...hostLocaleFilesFor(flavor)].sort())) throw new Error('Prepared native localization set does not match the artifact flavor');
  const signing = await readDevelopmentSigning(signingPath, config);
  await fs.mkdir(outputDir);
  const copiedProject = path.join(outputDir, 'project');
  await fs.cp(project, copiedProject, { recursive: true, errorOnExist: true });
  const pbxPath = path.join(copiedProject, `${config.appName}.xcodeproj/project.pbxproj`);
  await fs.writeFile(pbxPath, patchDevelopmentSigning(await fs.readFile(pbxPath, 'utf8'), config, signing));
  const derivedData = path.join(outputDir, 'DerivedData');
  const common = ['-project', path.join(copiedProject, `${config.appName}.xcodeproj`), '-scheme', config.appName,
    '-configuration', 'Debug', '-destination', `platform=iOS,id=${deviceId}`, '-derivedDataPath', derivedData, 'CODE_SIGNING_ALLOWED=YES', ...hmeCompilationArguments(flavor)];
  if (flavor === 'debug-hme') {
    const settingsArgs = ['-project', path.join(copiedProject, `${config.appName}.xcodeproj`), '-alltargets', '-configuration', 'Debug',
      '-sdk', 'iphoneos', 'CODE_SIGNING_ALLOWED=YES', ...hmeCompilationArguments(flavor), '-showBuildSettings'];
    const settings = await execute(run, 'xcodebuild', settingsArgs, { logPath: path.join(outputDir, 'build-settings.log') });
    validateBuildSettingsOutput(`${settings.stdout || ''}`, { appName: config.appName, flavor });
  }
  const built = await execute(run, 'xcodebuild', [...common, 'build'], { logPath: path.join(outputDir, 'build.log') });
  validateCompileLog(`${built.stdout || ''}${built.stderr || ''}`, flavor, compileModulesFor(config.appName));
  const appPath = path.join(derivedData, 'Build/Products/Debug-iphoneos', `${config.appName}.app`);
  await validateDevelopmentBundle({ appPath, report, signing, deviceId, logDir: outputDir, run });
  const result = { ...report, phase: 'development-verified', deviceId, appPath, signing, installed: false, upload: 'not-run' };
  await fs.writeFile(path.join(outputDir, 'report.json'), JSON.stringify(result, null, 2) + '\n');
  return result;
}

export async function installDevelopment({ buildDir, run = runCommand }) {
  const report = JSON.parse(await fs.readFile(path.join(buildDir, 'report.json'), 'utf8'));
  validateArtifactFlavor(report, DEVELOPMENT_FLAVORS);
  if (report.phase !== 'development-verified' || report.installed !== false || report.upload !== 'not-run') throw new Error('Verified uninstalled development bundle required');
  await validateDevelopmentBundle({ appPath: report.appPath, report, signing: report.signing, deviceId: report.deviceId, logDir: buildDir, run });
  const statePath = path.join(buildDir, 'report.json');
  await fs.writeFile(statePath, JSON.stringify({ ...report, installed: 'attempting' }, null, 2) + '\n');
  await execute(run, 'xcrun', ['devicectl', 'device', 'install', 'app', '--device', report.deviceId, '--json-output', path.join(buildDir, 'install.json'), report.appPath], { logPath: path.join(buildDir, 'install.log') });
  await fs.writeFile(statePath, JSON.stringify({ ...report, installed: true, launched: false }, null, 2) + '\n');
  await execute(run, 'xcrun', ['devicectl', 'device', 'process', 'launch', '--device', report.deviceId, '--terminate-existing', '--json-output', path.join(buildDir, 'launch.json'), report.config.bundleId], { logPath: path.join(buildDir, 'launch.log') });
  const result = { ...report, installed: true, launched: true };
  await fs.writeFile(statePath, JSON.stringify(result, null, 2) + '\n');
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [operation, ...args] = process.argv.slice(2);
  const result = operation === 'build' ? await buildDevelopment({ preparedDir: path.resolve(args[0]), outputDir: path.resolve(args[1]), signingPath: path.resolve(args[2]), deviceId: args[3] }) :
    operation === 'install' ? await installDevelopment({ buildDir: path.resolve(args[0]) }) : null;
  if (!result) throw new Error('Use development.mjs build <prepared> <new-output> <signing-json> <UDID> or install <build>');
  process.stdout.write(JSON.stringify({ phase: result.phase, installed: result.installed, build: result.config.build }) + '\n');
}
