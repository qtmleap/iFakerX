import fs from 'node:fs/promises';
import path from 'node:path';
import { ARTIFACT_FLAVORS, flavorConditions } from './artifact-flavor.mjs';
import { hasExpectedAppURLTypes } from './app-links.mjs';
import { SCAFFOLD_SWIFT_FILES } from './host-sources.mjs';
import { parseProjectFile, parsePropertyList } from './plist.mjs';
import { fingerprint, sha256 } from './preflight.mjs';

export const PROJECT_FILE = 'iFakerX.xcodeproj';
export const PACKAGE_RESOLVED = `${PROJECT_FILE}/project.xcworkspace/xcshareddata/swiftpm/Package.resolved`;
export const QUANTUMLEAP_VERSION = '1.6.0';
export const QUANTUMLEAP_REPOSITORY = 'https://github.com/qtmleap/QuantumLeap.git';
export const QUANTUMLEAP_REVISION = '31cbbee72d831b3356a9ae6ab0493ee7a71ae9b3';
const COMPILATION_CONDITIONS = '$(inherited) $(IFAKERX_FLAVOR_CONDITIONS)';
// What iFakerX/App/AppDelegate.swift asks UIKit for.
const SCENE_CONFIGURATION = 'Default Configuration';
const PHONE_ORIENTATIONS = ['UIInterfaceOrientationPortrait'];
const PAD_ORIENTATIONS = ['Portrait', 'PortraitUpsideDown', 'LandscapeLeft', 'LandscapeRight'].map((name) => `UIInterfaceOrientation${name}`);
// Compiles what is checked in. Package.resolved is validated here, but not forced on xcodebuild: Xcode releases
// disagree on some package identities (xctest-dynamic-overlay became swift-issue-reporting).
export const PACKAGE_ARGUMENTS = Object.freeze(['-scmProvider', 'system']);
const PROJECT_DIRECTORIES = ['iFakerX', 'release/host', 'experimental/hme/native', 'experimental/hme/locales'];
const PROJECT_FILES = [`${PROJECT_FILE}/project.pbxproj`, PACKAGE_RESOLVED, 'release/PrivacyInfo.xcprivacy'];
const PRODUCT_TYPES = { app: 'com.apple.product-type.application', extension: 'com.apple.product-type.app-extension', uiTests: 'com.apple.product-type.bundle.ui-testing' };

function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

/** The hash of every checked-in file that Xcode builds from, by its path in the repository. */
export async function projectFingerprint(repositoryRoot) {
  const root = path.resolve(repositoryRoot);
  const result = {};
  for (const directory of PROJECT_DIRECTORIES) {
    for (const [filename, hash] of Object.entries(await fingerprint(path.join(root, directory)))) result[`${directory}/${filename}`] = hash;
  }
  const schemes = `${PROJECT_FILE}/xcshareddata/xcschemes`;
  const shared = await fs.readdir(path.join(root, schemes)).catch((error) => { if (error.code === 'ENOENT') return []; throw error; });
  for (const filename of [...PROJECT_FILES, ...shared.filter((name) => name.endsWith('.xcscheme')).map((name) => `${schemes}/${name}`)]) {
    const info = await fs.lstat(path.join(root, filename));
    requireCondition(info.isFile() && !info.isSymbolicLink(), `Project input is not a regular file: ${filename}`);
    result[filename] = sha256(await fs.readFile(path.join(root, filename)));
  }
  return Object.fromEntries(Object.entries(result).sort(([left], [right]) => (left < right ? -1 : 1)));
}

export async function checkProjectFingerprint(repositoryRoot, expected) {
  requireCondition(typeof repositoryRoot === 'string' && repositoryRoot.trim().length > 0, 'Explicit source root (repositoryRoot) is required');
  requireCondition(expected && same(await projectFingerprint(repositoryRoot), expected), 'Checked-in project fingerprint changed since preparation');
}

/** Settings of each target and configuration. Those of a target replace those of the project. */
export function readProjectTargets(source) {
  const { objects = {}, rootObject } = parseProjectFile(source);
  const project = objects[rootObject];
  requireCondition(project?.isa === 'PBXProject' && Array.isArray(project.targets), 'Unsupported checked-in project');
  const configurations = (listId) => Object.fromEntries((objects[listId]?.buildConfigurations ?? []).map((identifier) => [objects[identifier]?.name, objects[identifier]?.buildSettings ?? {}]));
  const shared = configurations(project.buildConfigurationList);
  return Object.fromEntries(project.targets.map((identifier) => {
    const target = objects[identifier];
    const own = configurations(target?.buildConfigurationList);
    return [target?.name, { productType: target?.productType, configurations: Object.fromEntries(Object.entries(own).map(([name, settings]) => [name, { ...shared[name], ...settings }])) }];
  }));
}

/** Expands $(NAME) with the settings of a target. An unknown name stays, so it never equals an expected value. */
export function expandSetting(value, settings, depth = 0) {
  if (typeof value !== 'string' || depth > 8) return value;
  return value.replace(/\$[({]([A-Za-z0-9_]+)[)}]/g, (reference, name) => (Object.hasOwn(settings, name) ? expandSetting(settings[name], settings, depth + 1) : reference));
}

function validateTargets(targets, config) {
  const names = { app: config.appName, extension: `${config.appName} Extension`, uiTests: `${config.appName}UITests` };
  requireCondition(same(Object.keys(targets).sort(), Object.values(names).sort()), 'Checked-in project targets changed');
  for (const [kind, name] of Object.entries(names)) {
    const { productType, configurations } = targets[name];
    requireCondition(productType === PRODUCT_TYPES[kind] && same(Object.keys(configurations).sort(), ['Debug', 'Release']), `Checked-in project target type or configurations changed: ${name}`);
    for (const [configuration, settings] of Object.entries(configurations)) {
      const check = (key, expected) => requireCondition(expandSetting(settings[key], settings) === expected, `Checked-in project setting ${key} of ${name} (${configuration}) must be ${JSON.stringify(expected)}`);
      check('MARKETING_VERSION', config.version);
      check('CURRENT_PROJECT_VERSION', config.build);
      check('IPHONEOS_DEPLOYMENT_TARGET', config.minimumOS);
      requireCondition(settings.SWIFT_ACTIVE_COMPILATION_CONDITIONS === COMPILATION_CONDITIONS,
        `Checked-in project compilation conditions of ${name} (${configuration}) must be exactly ${COMPILATION_CONDITIONS}`);
      // The UI tests carry no identity that a release ships.
      if (kind === 'uiTests') continue;
      check('PRODUCT_BUNDLE_IDENTIFIER', `${config.bundleId}${kind === 'extension' ? '.Extension' : ''}`);
      check('DEVELOPMENT_TEAM', config.teamId);
      check('CODE_SIGN_ENTITLEMENTS', `release/host/${kind === 'app' ? 'App' : 'Extension'}.entitlements`);
      check('INFOPLIST_FILE', `iFakerX/${kind === 'app' ? 'App' : 'Extension'}/Info.plist`);
      check('INFOPLIST_KEY_CFBundleDisplayName', kind === 'app' ? config.displayName : `${config.displayName} Extension`);
      check('CODE_SIGN_STYLE', 'Automatic');
      check('CODE_SIGN_IDENTITY', 'Apple Development');
      if (kind === 'app') check('INFOPLIST_KEY_UISupportedInterfaceOrientations_iPhone', 'UIInterfaceOrientationPortrait');
      const flavor = expandSetting(settings.IFAKERX_ARTIFACT_FLAVOR, settings);
      requireCondition(ARTIFACT_FLAVORS.includes(flavor), `Invalid IFAKERX_ARTIFACT_FLAVOR of ${name} (${configuration})`);
      check('IFAKERX_FLAVOR_CONDITIONS', flavorConditions(flavor, configuration));
      // A release passes these by name, so the signing settings must go through them.
      const specifier = `IFAKERX_${kind === 'app' ? 'APP' : 'EXTENSION'}_PROFILE_SPECIFIER`;
      for (const [key, reference] of [['CODE_SIGN_STYLE', 'IFAKERX_CODE_SIGN_STYLE'], ['CODE_SIGN_IDENTITY', 'IFAKERX_CODE_SIGN_IDENTITY'],
        ['DEVELOPMENT_TEAM', 'IFAKERX_DEVELOPMENT_TEAM'], ['PROVISIONING_PROFILE_SPECIFIER', specifier]]) {
        requireCondition(settings[key] === `$(${reference})` && Object.hasOwn(settings, reference), `Checked-in project setting ${key} of ${name} (${configuration}) must be $(${reference})`);
      }
    }
  }
  return names;
}

/**
 * Only IFAKERX_FLAVOR_CONDITIONS may name an HME condition. This looks at every configuration as written, because readProjectTargets
 * drops the project settings that a target replaces, although $(inherited) still reaches them.
 */
function validateConditions(objects) {
  for (const { isa, name, buildSettings = {} } of Object.values(objects)) {
    if (isa !== 'XCBuildConfiguration') continue;
    for (const [key, value] of Object.entries(buildSettings)) {
      if (key === 'IFAKERX_FLAVOR_CONDITIONS') continue;
      requireCondition(!JSON.stringify(value).includes('IFAKERX_HME_'), `Checked-in project compilation conditions must not hardcode an HME flag: ${key} (${name})`);
      requireCondition(!key.startsWith('SWIFT_ACTIVE_COMPILATION_CONDITIONS') || (key === 'SWIFT_ACTIVE_COMPILATION_CONDITIONS' && value === COMPILATION_CONDITIONS),
        `Checked-in project compilation conditions must be exactly ${COMPILATION_CONDITIONS}: ${key} (${name})`);
    }
  }
}

function validatePackageReferences({ objects, rootObject }) {
  const references = Object.keys(objects).filter((identifier) => /^XC\w*SwiftPackageReference$/.test(objects[identifier].isa));
  const [reference] = references.map((identifier) => objects[identifier]);
  requireCondition(references.length === 1 && same(objects[rootObject].packageReferences, references) && reference.isa === 'XCRemoteSwiftPackageReference' &&
    reference.repositoryURL === QUANTUMLEAP_REPOSITORY && reference.requirement?.kind === 'exactVersion' && reference.requirement.version === QUANTUMLEAP_VERSION,
  `Checked-in project must reference only ${QUANTUMLEAP_REPOSITORY} at exactly ${QUANTUMLEAP_VERSION}`);
}

export function validatePackageResolved(source) {
  const { pins } = JSON.parse(source);
  const pinned = Array.isArray(pins) ? pins.filter((pin) => pin?.identity === 'quantumleap') : [];
  requireCondition(pinned.length === 1 && pinned[0].kind === 'remoteSourceControl' && pinned[0].location === QUANTUMLEAP_REPOSITORY &&
    pinned[0].state?.version === QUANTUMLEAP_VERSION && pinned[0].state.revision === QUANTUMLEAP_REVISION,
  `Package.resolved must pin QuantumLeap ${QUANTUMLEAP_VERSION} (${QUANTUMLEAP_REVISION}) from ${QUANTUMLEAP_REPOSITORY}`);
}

/** JSON with its keys in one order, so only values are compared. */
const canonical = (value) => JSON.stringify(value, (key, item) => (item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => (left < right ? -1 : 1))) : item));

/**
 * Accepts only the rewrite that Xcode 26 makes during a build: it adds the former name of swift-issue-reporting as a package
 * of its own, at exactly the checked-in kind and state of swift-issue-reporting, which it may replace. originHash may follow.
 * Every other difference, also one that leaves the pins alone, is rejected.
 */
export function validateRewrittenPackageResolved(original, rewritten) {
  validatePackageResolved(rewritten);
  const before = JSON.parse(original);
  const after = JSON.parse(rewritten);
  // Pins are compared by identity below, so a second entry would hide the first one.
  const repeated = after.pins.map(({ identity }) => identity).filter((identity, index, all) => all.indexOf(identity) !== index);
  requireCondition(!repeated.length, `xcodebuild repeated pinned packages in Package.resolved: ${repeated.join(', ')}`);
  requireCondition(after.version === before.version, 'xcodebuild changed the version of Package.resolved');
  const unknown = Object.keys(after).filter((key) => !['version', 'pins', 'originHash'].includes(key));
  requireCondition(!unknown.length, `xcodebuild added unexpected keys to Package.resolved: ${unknown.join(', ')}`);
  requireCondition(!Object.hasOwn(after, 'originHash') || (typeof after.originHash === 'string' && after.originHash !== ''),
    'xcodebuild wrote an invalid originHash in Package.resolved');
  const reporting = before.pins.find(({ identity }) => identity === 'swift-issue-reporting');
  const isOverlayAlias = (pin) => pin.identity === 'xctest-dynamic-overlay' &&
    /^https:\/\/github\.com\/pointfreeco\/xctest-dynamic-overlay(?:\.git)?$/.test(pin.location) && reporting?.kind === 'remoteSourceControl' &&
    canonical(pin) === canonical({ identity: pin.identity, kind: reporting.kind, location: pin.location, state: reporting.state });
  const pinsOf = (pins) => new Map(pins.map((pin) => [pin.identity, canonical(pin)]));
  const was = pinsOf(before.pins);
  const now = pinsOf(after.pins);
  const aliasAdded = !was.has('xctest-dynamic-overlay') && after.pins.some(isOverlayAlias);
  const changed = [...was.keys()].filter((identity) => now.get(identity) !== was.get(identity) && !(identity === 'swift-issue-reporting' && !now.has(identity) && aliasAdded));
  const added = after.pins.filter((pin) => !was.has(pin.identity) && !isOverlayAlias(pin)).map(({ identity }) => identity);
  requireCondition(!changed.length && !added.length, `xcodebuild changed the pinned packages in Package.resolved: ${[...changed, ...added].join(', ')}`);
  requireCondition(aliasAdded, 'Package.resolved changed without the xctest-dynamic-overlay alias that xcodebuild adds');
}

function validateInfo(info, kind, settings, config) {
  const check = (key, expected) => requireCondition(same(expandSetting(info[key], settings), expected), `Unexpected ${kind} Info.plist value: ${key}`);
  check('CFBundleIdentifier', `${config.bundleId}${kind === 'extension' ? '.Extension' : ''}`);
  check('CFBundleShortVersionString', config.version);
  check('CFBundleVersion', config.build);
  check('IFakerXAppGroupIdentifier', `group.${config.bundleId}`);
  // Xcode uses the file as it is, so the display name reaches the bundle only through this reference.
  requireCondition(info.CFBundleDisplayName === '$(INFOPLIST_KEY_CFBundleDisplayName)', `Unexpected ${kind} Info.plist value: CFBundleDisplayName`);
  if (kind === 'extension') {
    requireCondition(!Object.hasOwn(info, 'CFBundleURLTypes'), 'Extension must not register containing app URLs');
    requireCondition(same(info.NSExtension, { NSExtensionPointIdentifier: 'com.apple.Safari.web-extension', NSExtensionPrincipalClass: '$(PRODUCT_MODULE_NAME).SafariWebExtensionHandler' }), 'Unexpected Safari extension declaration');
    return;
  }
  check('IFakerXExtensionBundleIdentifier', `${config.bundleId}.Extension`);
  requireCondition(hasExpectedAppURLTypes(info.CFBundleURLTypes), 'Unexpected app Settings URL registration');
  check('ITSAppUsesNonExemptEncryption', config.usesNonExemptEncryption ?? undefined);
  check('UISupportedInterfaceOrientations', PHONE_ORIENTATIONS);
  const pad = info['UISupportedInterfaceOrientations~ipad'];
  requireCondition(Array.isArray(pad) && same([...pad].sort(), [...PAD_ORIENTATIONS].sort()), 'Unexpected app Info.plist value: UISupportedInterfaceOrientations~ipad');
  const scenes = info.UIApplicationSceneManifest?.UISceneConfigurations?.UIWindowSceneSessionRoleApplication;
  requireCondition(Array.isArray(scenes) && scenes.length === 1 && scenes[0].UISceneConfigurationName === SCENE_CONFIGURATION,
    `App scene configuration must be named ${SCENE_CONFIGURATION}`);
  requireCondition(scenes[0].UISceneDelegateClassName === '$(PRODUCT_MODULE_NAME).SceneDelegate' &&
    !Object.hasOwn(scenes[0], 'UISceneStoryboardFile') && !Object.hasOwn(info, 'UIMainStoryboardFile'), 'App must start with SceneDelegate and no storyboard');
}

/** Checks that the project Xcode builds agrees with release/config.json and the audited assets. */
export async function validateCheckedInProject({ repositoryRoot, config }) {
  const root = path.resolve(repositoryRoot);
  const read = (filename) => fs.readFile(path.join(root, filename), 'utf8');
  requireCondition((await read('VERSION')).trim() === config.version, 'VERSION differs from release/config.json');
  const source = await read(`${PROJECT_FILE}/project.pbxproj`);
  const targets = readProjectTargets(source);
  const names = validateTargets(targets, config);
  const project = parseProjectFile(source);
  validateConditions(project.objects);
  validatePackageReferences(project);
  validatePackageResolved(await read(PACKAGE_RESOLVED));
  for (const [kind, folder] of [['app', 'App'], ['extension', 'Extension']]) {
    const info = parsePropertyList(await read(`iFakerX/${folder}/Info.plist`));
    for (const settings of Object.values(targets[names[kind]].configurations)) validateInfo(info, kind, settings, config);
  }
  for (const filename of SCAFFOLD_SWIFT_FILES) requireCondition((await read(filename)).trim().length > 0, `Empty app scaffolding: ${filename}`);
  for (const [catalog, asset] of [['AppIcon.appiconset', 'icon-1024.png'], ['LargeIcon.imageset', 'icon-source.png']]) {
    const folder = `iFakerX/App/Assets.xcassets/${catalog}`;
    requireCondition(same((await fs.readdir(path.join(root, folder))).sort(), ['Contents.json', 'icon-1024.png']), `Unexpected files in ${folder}`);
    requireCondition(same(JSON.parse(await read(`${folder}/Contents.json`)).images?.map((image) => image.filename), ['icon-1024.png']), `Unexpected images in ${folder}`);
    const [bundled, audited] = await Promise.all([`${folder}/icon-1024.png`, `release/assets/${asset}`].map((filename) => fs.readFile(path.join(root, filename))));
    requireCondition(bundled.equals(audited), `${folder} differs from release/assets/${asset}`);
  }
}
