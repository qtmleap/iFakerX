import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { HME_LOCALE_FILES, hostLocaleFilesFor } from '../../scripts/release/artifact-flavor.mjs';
import { PROJECT_FILE } from '../../scripts/release/checked-in-project.mjs';
import { installExtensionResources } from '../../scripts/stage-extension-resources.mjs';

export const repository = path.resolve(import.meta.dirname, '../..');
export const PROJECT_TEXT = `${PROJECT_FILE}/project.pbxproj`;
// Every value differs from the shipped one, so a check that hard-codes the shipped identity fails.
export const config = {
  appName: 'iFakerXBeta', displayName: 'iFakerX Beta', bundleId: 'jp.ifakerx.probe',
  teamId: '5Q94QJ7G98', version: '0.1.0', build: '1', minimumOS: '17.4',
  scope: 'permission-scoped-https', usesNonExemptEncryption: null,
};
const LOCAL_FILES = new Set(['xcuserdata', '.DS_Store']);
const PROJECT_INPUTS = ['iFakerX', PROJECT_FILE, 'release/host', 'release/PrivacyInfo.xcprivacy', 'experimental/hme/native', 'experimental/hme/locales'];

async function write(filename, bytes) {
  await fs.mkdir(path.dirname(filename), { recursive: true });
  await fs.writeFile(filename, bytes);
}

export async function copyFromRepository(root, names) {
  for (const name of names) {
    await fs.cp(path.join(repository, name), path.join(root, name), { recursive: true, filter: source => !LOCAL_FILES.has(path.basename(source)) });
  }
}

/** Everything that projectFingerprint reads, as it is checked in. */
export const copyProjectInputs = root => copyFromRepository(root, PROJECT_INPUTS);

/** Replaces text that must be there, so that a mutation can never silently do nothing. */
export async function edit(root, filename, pattern, replacement) {
  const source = await fs.readFile(path.join(root, filename), 'utf8');
  const changed = source.replace(pattern, replacement);
  assert.notEqual(changed, source, `${filename} has no ${pattern}`);
  await fs.writeFile(path.join(root, filename), changed);
}

export const displayNameSetting = name => `INFOPLIST_KEY_CFBundleDisplayName = ${JSON.stringify(name)};`;

/** The checked-in project with another identity. */
export async function writeCheckedInProject(root, identity, { icon, artwork }) {
  await copyFromRepository(root, ['iFakerX', PROJECT_FILE]);
  await write(path.join(root, 'VERSION'), `${identity.version}\n`);
  for (const [pattern, replacement] of [[/jp\.qleap\.ifakerx/g, identity.bundleId], [/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${identity.version};`],
    [/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${identity.build};`], [/IPHONEOS_DEPLOYMENT_TARGET = [^;]+;/g, `IPHONEOS_DEPLOYMENT_TARGET = ${identity.minimumOS};`],
    [/^(\t\t\tname = "?)iFakerX/gm, `$1${identity.appName}`],
    [/INFOPLIST_KEY_CFBundleDisplayName = iFakerX;/g, displayNameSetting(identity.displayName)],
    [/INFOPLIST_KEY_CFBundleDisplayName = "iFakerX Extension";/g, displayNameSetting(`${identity.displayName} Extension`)]]) await edit(root, PROJECT_TEXT, pattern, replacement);
  const encryption = identity.usesNonExemptEncryption;
  await edit(root, 'iFakerX/App/Info.plist', /\t<key>ITSAppUsesNonExemptEncryption<\/key>\n\t<false\/>\n/,
    encryption === null ? '' : `\t<key>ITSAppUsesNonExemptEncryption</key>\n\t<${encryption}/>\n`);
  for (const [catalog, bytes, asset] of [['AppIcon.appiconset', icon, 'icon-1024.png'], ['LargeIcon.imageset', artwork, 'icon-source.png']]) {
    await write(path.join(root, `iFakerX/App/Assets.xcassets/${catalog}/icon-1024.png`), bytes);
    await write(path.join(root, 'release/assets', asset), bytes);
  }
}

/** Only what validateCheckedInProject reads, which is much cheaper than a whole release fixture. */
export async function projectFixture(context, identity = config) {
  const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'ifakerx-project-'));
  context.after(() => fs.rm(root, { recursive: true, force: true }));
  await writeCheckedInProject(root, identity, { icon: 'opaque icon', artwork: 'transparent artwork' });
  return root;
}

export const settingOf = (args, name) => args.find(argument => argument.startsWith(`${name}=`))?.slice(name.length + 1);

/** What the build phases of the checked-in project put into an archive, from the arguments that xcodebuild received. */
export async function fakeArchive(args, { appName }) {
  const root = path.dirname(args[args.indexOf('-project') + 1]);
  const flavor = settingOf(args, 'IFAKERX_ARTIFACT_FLAVOR');
  const app = path.join(args[args.indexOf('-archivePath') + 1], `Products/Applications/${appName}.app`);
  const extension = path.join(app, `PlugIns/${appName} Extension.appex`);
  await installExtensionResources({ stagedDir: settingOf(args, 'IFAKERX_EXTENSION_RESOURCES_DIR'), destinationDir: extension });
  for (const filename of hostLocaleFilesFor(flavor)) {
    const source = path.join(root, HME_LOCALE_FILES.includes(filename) ? 'experimental/hme/locales' : 'release/host', filename);
    await write(path.join(app, filename), await fs.readFile(source));
  }
  await write(path.join(app, 'QuantumLeap_QuantumLeapUI.bundle/en.lproj/Localizable.strings'), '"package" = "Package";\n');
  for (const directory of [app, extension]) {
    await write(path.join(directory, 'Info.plist'), '{}');
    await write(path.join(directory, 'PrivacyInfo.xcprivacy'), await fs.readFile(path.join(root, 'release/PrivacyInfo.xcprivacy')));
    await write(path.join(directory, 'embedded.mobileprovision'), 'fixture CMS');
  }
  return { app, extension };
}
