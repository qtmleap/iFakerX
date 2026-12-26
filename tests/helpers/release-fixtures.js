import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { EXTENSION_SOURCE_FILES, DATA_FILES } from '../../scripts/release/preflight.mjs';
import { writeFakeHostSources } from './native-sources.js';
import { PHONE_DATA_TTL_DAYS } from '../../extension/src/phone.ts';

export const release = await import('../../scripts/release/release.mjs').catch(() => ({}));
export const repository = path.resolve(import.meta.dirname, '../..');
export const config = {
  appName: 'iFakerXBeta', displayName: 'iFakerX Beta', bundleId: 'jp.ifakerx.probe',
  teamId: '5Q94QJ7G98', version: '0.1.0', build: '1', minimumOS: '16.4',
  scope: 'permission-scoped-https', usesNonExemptEncryption: null,
};
export const hosts = ['https://*/*'];
export const privacy = '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>NSPrivacyTracking</key><false/><key>NSPrivacyTrackingDomains</key><array/><key>NSPrivacyCollectedDataTypes</key><array/><key>NSPrivacyAccessedAPITypes</key><array><dict><key>NSPrivacyAccessedAPIType</key><string>NSPrivacyAccessedAPICategoryUserDefaults</string><key>NSPrivacyAccessedAPITypeReasons</key><array><string>CA92.1</string></array></dict><dict><key>NSPrivacyAccessedAPIType</key><string>NSPrivacyAccessedAPICategoryFileTimestamp</string><key>NSPrivacyAccessedAPITypeReasons</key><array><string>C617.1</string></array></dict></array></dict></plist>\n';
let importCount = 0;
export const nextImport = () => (importCount += 1);

export const syntheticCertificateBytes = Buffer.from('synthetic distribution leaf certificate bytes');
export const syntheticCertificateSha1 = crypto.createHash('sha1').update(syntheticCertificateBytes).digest('hex');
export const otherCertificateBytes = Buffer.from('synthetic certificate that was not pinned');
export const appProfileUuid = '1A2B3C4D-5E6F-4A8B-9C0D-1E2F3A4B5C6D';
export const extensionProfileUuid = '9F8E7D6C-5B4A-4392-8190-A1B2C3D4E5F6';
export const unrelatedProfileUuid = '00000000-1111-4222-8333-444444444444';
export const extensionBundleId = `${config.bundleId}.Extension`;
export const leakMarker = 'LEAK-MARKER-SHOULD-NEVER-APPEAR';

export function checksum(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  }
  return (value ^ 0xffffffff) >>> 0;
}

export function png(size, alpha = 255) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  const raw = Buffer.alloc(size * (size * 4 + 1), 255);
  for (let row = 0; row < size; row++) {
    const offset = row * (size * 4 + 1);
    raw[offset] = 0;
    for (let column = 0; column < size; column++) raw[offset + column * 4 + 4] = alpha;
  }
  const chunk = (type, bytes) => {
    const label = Buffer.from(type);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(bytes.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(checksum(Buffer.concat([label, bytes])));
    return Buffer.concat([length, label, bytes, crc]);
  };
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

export async function write(filename, bytes) {
  await fs.mkdir(path.dirname(filename), { recursive: true });
  await fs.writeFile(filename, bytes);
}

// Re-date the bundled phone snapshot so unrelated release tests never depend on the calendar.
async function writeCurrentPhoneData(root) {
  const source = await fs.readFile(path.join(repository, 'extension/phone-data.js'), 'utf8');
  const payload = JSON.parse(JSON.parse(source.slice('export const PHONE_DATA = '.length, -2)).payload);
  payload.asOf = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
  payload.expiresAt = new Date(Date.parse(`${payload.asOf}T00:00:00+09:00`) + PHONE_DATA_TTL_DAYS * 86_400_000).toISOString();
  const encoded = JSON.stringify(payload);
  const module = `export const PHONE_DATA = ${JSON.stringify({ payload: encoded, sha256: crypto.createHash('sha256').update(encoded).digest('hex') })};\n`;
  await write(path.join(root, 'extension/phone-data.js'), module);
  const metadata = JSON.parse(await fs.readFile(path.join(repository, 'data/phones/metadata.json'), 'utf8'));
  await write(path.join(root, 'data/phones/metadata.json'), JSON.stringify({ ...metadata, asOf: payload.asOf, expiresAt: payload.expiresAt,
    counts: { ...metadata.counts, unassignedPrefixes: payload.prefixes.length }, sources: payload.sources,
    output: { sha256: crypto.createHash('sha256').update(module).digest('hex'), bytes: Buffer.byteLength(module) } }));
}

export async function fixture(context) {
  const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'ifakerx-release-'));
  context.after(() => fs.rm(root, { recursive: true, force: true }));
  await write(path.join(root, 'package.json'), '{"type":"module"}');
  // The sources and what they generate. The fixture writes its own address data.
  for (const filename of EXTENSION_SOURCE_FILES.filter(name => !DATA_FILES.includes(name))) await write(path.join(root, 'extension', filename), await fs.readFile(path.join(repository, 'extension', filename)));
  await write(path.join(root, 'data/names/metadata.json'), await fs.readFile(path.join(repository, 'data/names/metadata.json')));
  await writeCurrentPhoneData(root);
  const fixtureImport = nextImport();
  const builder = await import(`${pathToFileURL(path.join(root, 'extension/build.ts')).href}?fixture=${fixtureImport}`);
  await write(path.join(root, 'extension/content.js'), builder.buildContentScript());
  await write(path.join(root, 'extension/inline.js'), builder.buildInlineScript());
  await write(path.join(root, 'extension/background-entry.js'), builder.buildBackgroundScript());
  for (const filename of ['manifest.json', 'location-profile.ts', 'options.ts', 'options.html', 'options.js', 'options.css']) await write(path.join(root, 'release', filename), await fs.readFile(path.join(repository, 'release', filename)));
  const files = [];
  for (let index = 1; index <= 47; index++) {
    const relative = `data/addresses-${String(index).padStart(2, '0')}.json`;
    const bytes = Buffer.from(`${JSON.stringify({ prefecture: `県${index}`, rows: [['1000001', '市', '町']] })}\n`);
    await write(path.join(root, 'extension', relative), bytes);
    files.push({ path: relative, prefecture: `県${index}`, count: 1, bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
  }
  await write(path.join(root, 'extension/data/index.json'), JSON.stringify({ version: 1, total: 47, source: '日本郵便', sourceUrl: 'https://www.post.japanpost.jp/', license: '公開データ', files }));
  await write(path.join(root, 'release/config.json'), JSON.stringify(config));
  await write(path.join(root, 'release/PrivacyInfo.xcprivacy'), privacy);
  for (const size of [48, 96, 128, 1024]) await write(path.join(root, `release/assets/icon-${size}.png`), png(size));
  for (const size of [48, 96, 128, 1024]) await write(path.join(root, `release/assets/extension-icon-${size}.png`), png(size, 0));
  await write(path.join(root, 'release/assets/icon-source.png'), png(1024, 0));
  await write(path.join(root, 'release/host/Main.html'), '<!doctype html><html lang="ja"><body>__DISPLAY_NAME__ __VERSION__</body></html>');
  await write(path.join(root, 'release/host/Style.css'), 'body { color: black; }');
  await writeFakeHostSources(root, write, {
    'App/ViewController.swift': 'let extensionBundleIdentifier = "__EXTENSION_BUNDLE_IDENTIFIER__"\n',
    'SafariWebExtensionHandler.swift': 'import SafariServices\nfinal class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {\nfunc beginRequest(with context: NSExtensionContext) { context.completeRequest(returningItems: nil) }\n}\n',
    'Policy/NativePolicyCore.swift': 'struct SharedPolicy {}\n',
    'Settings/NativeSettingsModel.swift': 'struct SharedViews {}\n',
  });
  for (const language of ['en', 'ja']) await write(path.join(root, `release/host/${language}.lproj/Localizable.strings`), '"test" = "Test";\n');
  for (const filename of ['App.entitlements', 'Extension.entitlements']) await write(path.join(root, 'release/host', filename), await fs.readFile(path.join(repository, 'release/host', filename)));
  return root;
}

export function projectTemplate() {
  const configuration = (identifier, target, name) => `\t\t${identifier} /* ${name} configuration for ${target} */ = {\n\t\t\tisa = XCBuildConfiguration;\n\t\t\tbuildSettings = {\n\t\t\t\tIPHONEOS_DEPLOYMENT_TARGET = 27.0;\n${target.startsWith('PBXNativeTarget') ? `\t\t\t\tCODE_SIGN_STYLE = Automatic;\n\t\t\t\tCURRENT_PROJECT_VERSION = 1;\n\t\t\t\tMARKETING_VERSION = 1.0;\n\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = ${target.includes('Extension') ? 'com.example.old.Extension' : 'com.example.WRONG'};\n\t\t\t\tINFOPLIST_KEY_CFBundleDisplayName = Old;\n` : ''}${target.startsWith('PBXNativeTarget') && !target.includes('Extension') ? `\t\t\t\tINFOPLIST_KEY_UISupportedInterfaceOrientations_iPhone = "UIInterfaceOrientationPortrait UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight";\n\t\t\t\tINFOPLIST_KEY_UISupportedInterfaceOrientations_iPad = "UIInterfaceOrientationPortrait UIInterfaceOrientationPortraitUpsideDown UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight";\n` : ''}\t\t\t};\n\t\t\tname = ${name};\n\t\t};`;
  const configurations = 'developmentRegion = en;\nknownRegions = (en, Base);\n' + ['PBXProject "iFakerXBeta"', 'PBXNativeTarget "iFakerXBeta Extension"', 'PBXNativeTarget "iFakerXBeta"']
    .flatMap((target, index) => ['Debug', 'Release'].map((name, position) => configuration(`${index + 1}${position + 1}`.padEnd(24, 'A'), target, name))).join('\n');
  const oriented = configurations;
  return `// !$*UTF8*$!\n{\nobjects = {\n/* Begin PBXBuildFile section */\n/* End PBXBuildFile section */\n/* Begin PBXFileReference section */\n/* End PBXFileReference section */\n/* Begin PBXGroup section */\n\t\tAAAAAAAAAAAAAAAAAAAAAAAA /* Resources */ = {\n\t\t\tisa = PBXGroup;\n\t\t\tchildren = (\n\t\t\t\tBBBBBBBBBBBBBBBBBBBBBBBB /* Main.html */,\n\t\t\t);\n\t\t\tpath = Resources;\n\t\t};\n\t\tCCCCCCCCCCCCCCCCCCCCCCCC /* iFakerXBeta Extension */ = {\n\t\t\tisa = PBXGroup;\n\t\t\tchildren = (\n\t\t\t\tDDDDDDDDDDDDDDDDDDDDDDDD /* manifest.json */,\n\t\t\t);\n\t\t\tpath = "iFakerXBeta Extension";\n\t\t};\n/* End PBXGroup section */\n/* Begin PBXResourcesBuildPhase section */\n\t\tEEEEEEEEEEEEEEEEEEEEEEEE /* Resources */ = {\n\t\t\tisa = PBXResourcesBuildPhase;\n\t\t\tfiles = (\n\t\t\t\tFFFFFFFFFFFFFFFFFFFFFFFF /* Main.html in Resources */,\n\t\t\t);\n\t\t};\n\t\t111111111111111111111111 /* Resources */ = {\n\t\t\tisa = PBXResourcesBuildPhase;\n\t\t\tfiles = (\n\t\t\t\t222222222222222222222222 /* manifest.json in Resources */,\n\t\t\t);\n\t\t};\n/* End PBXResourcesBuildPhase section */\n${oriented}\n};\n}`;
}

export function nativeRunner(root, calls) {
  return async (command, args, options) => {
    calls.push({ command, args, options });
    if (command === 'xcrun') {
      const parent = args[args.indexOf('--project-location') + 1];
      const generated = path.join(parent, config.appName);
      await write(path.join(generated, `${config.appName}.xcodeproj/project.pbxproj`), projectTemplate());
      await write(path.join(generated, `${config.appName}/Info.plist`), '<?xml version="1.0"?><plist version="1.0"><dict><key>UIApplicationSceneManifest</key><dict><key>UISceneConfigurations</key><dict><key>UIWindowSceneSessionRoleApplication</key><array><dict><key>UISceneDelegateClassName</key><string>$(PRODUCT_MODULE_NAME).SceneDelegate</string><key>UISceneStoryboardFile</key><string>Main</string></dict></array></dict></dict></dict></plist>');
      await fs.cp(args[1], path.join(generated, `${config.appName} Extension/Resources`), { recursive: true });
      await write(path.join(generated, `${config.appName}/Assets.xcassets/AppIcon.appiconset/Contents.json`), JSON.stringify({ images: [{ idiom: 'universal', platform: 'ios', size: '1024x1024' }, { appearances: [{ appearance: 'luminosity', value: 'dark' }], idiom: 'universal', size: '1024x1024' }], info: { author: 'xcode', version: 1 } }));
      await write(path.join(generated, `${config.appName}/Assets.xcassets/AppIcon.appiconset/universal-icon-1024@1x.png`), png(1024, 0));
    } else if (command === 'xcodebuild' && args.includes('archive')) {
      const archive = args[args.indexOf('-archivePath') + 1];
      const app = path.join(archive, `Products/Applications/${config.appName}.app`);
      await write(path.join(app, 'Info.plist'), '{}');
      const prepared = JSON.parse(await fs.readFile(path.join(root, 'prepared/report.json')));
      const host = path.join(root, 'prepared', prepared.projectRelativeDir, config.appName, 'Resources');
      await write(path.join(app, 'Base.lproj/Main.html'), await fs.readFile(path.join(host, 'Base.lproj/Main.html')));
      await write(path.join(app, 'Style.css'), await fs.readFile(path.join(host, 'Style.css')));
      for (const language of ['en', 'ja']) await fs.cp(path.join(host, `${language}.lproj`), path.join(app, `${language}.lproj`), { recursive: true });
      const extension = path.join(app, `PlugIns/${config.appName} Extension.appex`);
      await fs.cp(path.join(root, 'prepared/extension'), extension, { recursive: true });
      await write(path.join(extension, 'Info.plist'), '{}');
      await write(path.join(app, 'PrivacyInfo.xcprivacy'), privacy);
      await write(path.join(extension, 'PrivacyInfo.xcprivacy'), privacy);
      await write(path.join(app, 'embedded.mobileprovision'), 'fixture CMS');
      await write(path.join(extension, 'embedded.mobileprovision'), 'fixture CMS');
    } else if (command === 'xcodebuild' && args.includes('-exportArchive')) {
      await write(path.join(args[args.indexOf('-exportPath') + 1], `${config.appName}.ipa`), 'signed export fixture');
    } else if (command === 'unzip' && args.includes('-Z1')) {
      return { code: 0, stdout: `Payload/\nPayload/${config.appName}.app/\nPayload/${config.appName}.app/Info.plist\n` };
    } else if (command === 'unzip' && args.includes('-q')) {
      await fs.cp(path.join(root, `archived/${config.appName}.xcarchive/Products/Applications/${config.appName}.app`), path.join(args[args.indexOf('-d') + 1], `Payload/${config.appName}.app`), { recursive: true });
    } else if (command === 'security') {
      await write(args[args.indexOf('-o') + 1], 'decoded fixture profile');
    } else if (command === 'plutil' && /-(?:profile|entitlements)\.plist$/.test(args.at(-1))) {
      const extension = path.basename(args.at(-1)).startsWith('extension-');
      const entitlements = { 'get-task-allow': false, 'application-identifier': `${config.teamId}.${config.bundleId}${extension ? '.Extension' : ''}`, 'com.apple.developer.team-identifier': config.teamId, 'com.apple.security.application-groups': [`group.${config.bundleId}`] };
      if (args.at(-1).endsWith('-profile.plist')) {
        if (args.includes('-lint')) return { code: 0 };
        if (!args.includes('-extract')) return { code: 1, stderr: 'Profile Date/Data objects are not JSON-convertible' };
        const key = args[args.indexOf('-extract') + 1];
        if (key === 'UUID' && (!args.includes('raw') || !args.includes('-expect') || !args.includes('string'))) return { code: 1, stderr: 'Invalid object in plist for JSON format' };
        const profile = { UUID: extension ? extensionProfileUuid : appProfileUuid, TeamIdentifier: [config.teamId], ApplicationIdentifierPrefix: [config.teamId], Entitlements: entitlements };
        if (!Object.prototype.hasOwnProperty.call(profile, key)) return { code: 1, stderr: 'Missing key' };
        return { code: 0, stdout: args.includes('raw') ? String(profile[key]) : JSON.stringify(profile[key]) };
      }
      return { code: 0, stdout: JSON.stringify(entitlements) };
    } else if (command === 'plutil') {
      if (args.at(-1).endsWith('Localizable.strings')) return { code: 0, stdout: JSON.stringify(release.parseStrings(await fs.readFile(args.at(-1), 'utf8'))) };
      const extension = args.at(-1).includes('.appex');
      return { code: 0, stdout: JSON.stringify({ CFBundleIdentifier: `${config.bundleId}${extension ? '.Extension' : ''}`, CFBundleShortVersionString: config.version, CFBundleVersion: config.build, MinimumOSVersion: config.minimumOS,
        ...(!extension ? { CFBundleURLTypes: [{ CFBundleURLName: 'jp.qleap.ifakerx.settings', CFBundleTypeRole: 'Viewer', CFBundleURLSchemes: ['jp.qleap.ifakerx'] }] } : {}) }) };
    } else if (command === 'codesign' && args.includes('--entitlements')) return { code: 0, stdout: '<plist version="1.0"><dict/></plist>' };
    else if (command === 'codesign' && args.some((argument) => argument.startsWith('--extract-certificates'))) {
      const extraction = args.find((argument) => argument.startsWith('--extract-certificates='));
      if (!extraction) return { code: 1, stderr: 'Certificate prefix was interpreted as a file path' };
      await write(`${extraction.slice('--extract-certificates='.length)}0`, syntheticCertificateBytes);
      return { code: 0 };
    } else if (command === 'codesign' && args.includes('-dv')) return { code: 0, stderr: `Authority=Apple Distribution: Test Publisher (${config.teamId})\nTeamIdentifier=${config.teamId}\n` };
    return { code: 0 };
  };
}

export async function archivedFixture(context) {
  const root = await fixture(context);
  const native = nativeRunner(root, []);
  await release.prepareRelease({ repositoryRoot: root, outputDir: path.join(root, 'prepared'), run: native });
  await release.archiveRelease({ preparedDir: path.join(root, 'prepared'), outputDir: path.join(root, 'archived'), run: native });
  return { root, native };
}

export function signingDocument(changes = {}) {
  return {
    teamId: config.teamId,
    certificateSha1: syntheticCertificateSha1,
    provisioningProfiles: { [config.bundleId]: appProfileUuid, [extensionBundleId]: extensionProfileUuid },
    ...changes,
  };
}

export async function writeSigning(root, content = signingDocument()) {
  const signingPath = path.join(root, 'signing.json');
  await write(signingPath, typeof content === 'string' || Buffer.isBuffer(content) ? content : JSON.stringify(content));
  return signingPath;
}

export function countingRunner(native) {
  const observedCalls = [];
  const run = async (command, args, options) => {
    observedCalls.push({ command, args, options });
    return native(command, args, options);
  };
  return { run, observedCalls };
}

export async function stagedWithModifiedBundles(context) {
  const root = await fixture(context);
  const staged = await release.stageRelease({ repositoryRoot: root, outputDir: path.join(root, 'staged') });
  const extensionDir = path.join(root, 'staged/extension');
  const builder = await import(`${pathToFileURL(path.join(root, 'extension/build.ts')).href}?shared=${nextImport()}`);
  const profile = { kind: 'permission-scoped-https' };
  const inline = `${builder.buildInlineScript({ profile })}\n//variant-inline\n`;
  const background = `${builder.buildBackgroundScript({ profile })}\n//variant-background\n`;
  await write(path.join(extensionDir, 'inline.js'), inline);
  await write(path.join(extensionDir, 'background-entry.js'), background);
  return { root, staged, extensionDir, sourceDir: path.join(root, 'extension'), builder, inline, background };
}

export const hmeStrings = { en: '"hme.title" = "Use iCloud+ Hide My Email";\n', ja: '"hme.title" = "iCloud+の匿名メールアドレスを利用";\n' };

export async function archivedStandard(context) {
  const root = await fixture(context);
  const native = nativeRunner(root, []);
  const run = async (command, args, options) => {
    if (command === 'plutil' && args.at(-1).endsWith('ExperimentalHme.strings')) return { code: 0, stdout: JSON.stringify(release.parseStrings(await fs.readFile(args.at(-1), 'utf8'))) };
    return native(command, args, options);
  };
  await release.prepareRelease({ repositoryRoot: root, outputDir: path.join(root, 'prepared'), run });
  await release.archiveRelease({ preparedDir: path.join(root, 'prepared'), outputDir: path.join(root, 'archived'), run });
  const report = JSON.parse(await fs.readFile(path.join(root, 'prepared/report.json'), 'utf8'));
  const app = path.join(root, `archived/${config.appName}.xcarchive/Products/Applications/${config.appName}.app`);
  const experimental = { ...report, artifactFlavor: 'debug-hme', hostLocalizations: { ...report.hostLocalizations,
    'en.lproj/ExperimentalHme.strings': release.parseStrings(hmeStrings.en), 'ja.lproj/ExperimentalHme.strings': release.parseStrings(hmeStrings.ja) } };
  return { root, run, report, app, experimental };
}
