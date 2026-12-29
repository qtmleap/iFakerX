import fs from 'node:fs/promises';
import path from 'node:path';

export const POLICY_SOURCES = Object.freeze(['Policy/NativePolicyCore.swift', 'Policy/NativeOrigin.swift', 'Policy/NativePolicyModels.swift',
  'Policy/NativeMigrationModels.swift', 'Policy/NativePolicyIO.swift', 'Policy/NativePolicyStore.swift', 'Policy/NativePolicyBridge.swift']);
export const SETTINGS_SOURCES = Object.freeze(['Settings/NativeSettingsModel.swift', 'Settings/NativePolicyNotice.swift',
  'Settings/NativeExcludedSitesView.swift', 'Settings/NativeSiteBehaviorsView.swift', 'Settings/NativeDefaultsEditor.swift']);
export const APP_SOURCES = Object.freeze(['App/HostModels.swift', 'App/HostAppLinks.swift', 'App/HostTheme.swift', 'App/ViewController.swift', 'App/HostComponents.swift', 'App/HostAboutView.swift',
  'App/HostGuideIllustrations.swift', 'App/HostGuideView.swift', 'App/HostRootView.swift']);
export const EXTENSION_SOURCES = Object.freeze(['SafariWebExtensionHandler.swift']);
export const HOST_SOURCE_TARGETS = Object.freeze({
  app: Object.freeze([...POLICY_SOURCES, ...SETTINGS_SOURCES, ...APP_SOURCES]),
  extension: Object.freeze([...POLICY_SOURCES, ...EXTENSION_SOURCES]),
});
export const STANDALONE_APP_SOURCES = Object.freeze(['SceneDelegate.swift']);
// App scaffolding outside release/host, by its path in the repository.
export const SCAFFOLD_SWIFT_FILES = Object.freeze(['iFakerX/App/AppDelegate.swift']);
// Under experimental/hme/native. Each file compiles to nothing without a flavor condition.
export const HME_SHARED_SOURCES = Object.freeze(['HmeStore.swift', 'HmeSiteRules.swift', 'HmeBridge.swift']);
export const HME_SOURCE_TARGETS = Object.freeze({
  app: Object.freeze([...HME_SHARED_SOURCES, 'HmeSetupState.swift', 'HmeSettingsModel.swift', 'HmeSiteRulesView.swift', 'HmeSettingsView.swift']),
  extension: HME_SHARED_SOURCES,
});
export const HOST_SWIFT_FILES = Object.freeze([...new Set([...HOST_SOURCE_TARGETS.app, ...HOST_SOURCE_TARGETS.extension, ...STANDALONE_APP_SOURCES])].sort());
export const NO_LOGGING_SOURCES = Object.freeze([...POLICY_SOURCES, ...EXTENSION_SOURCES]);

export function hostSourcePaths(repositoryRoot, target, { hme = false } = {}) {
  if (!Object.hasOwn(HOST_SOURCE_TARGETS, target)) throw new Error('Invalid native source target');
  return [...HOST_SOURCE_TARGETS[target].map((filename) => path.join(repositoryRoot, 'release/host', filename)),
    ...(hme ? HME_SOURCE_TARGETS[target].map((filename) => path.join(repositoryRoot, 'experimental/hme/native', filename)) : [])];
}

export async function readHostSources(repositoryRoot, target, options) {
  return (await Promise.all(hostSourcePaths(repositoryRoot, target, options).map((filename) => fs.readFile(filename, 'utf8')))).join('\n');
}
