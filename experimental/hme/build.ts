import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareRelease, assembleHostSource, parseStrings } from '../../scripts/release/release.mjs';
import { fingerprint, validateExtensionWithBuilder } from '../../scripts/release/preflight.mjs';
import { patchHmeProject } from './project.mjs';
import { REPORT_SCHEMA_VERSION, HME_LOCALE_FILES } from '../../scripts/release/artifact-flavor.mjs';
import { bundle, PAGE_FEATURES } from '../../extension/build.ts';
import type { ReleaseConfig, ReleaseReport, ValidatedExtension } from '../../scripts/release/release.mjs';
import type { LocationProfile } from '../../extension/src/types.ts';

type HmeFlavor = 'debug-hme' | 'public-hme';
type HmeTarget = 'app' | 'extension';

interface SourceOptions {
  repositoryRoot?: string;
}

interface PrepareOptions extends SourceOptions {
  outputDir: string;
  configPath?: string;
}

interface HostSourceOptions extends SourceOptions {
  standardSource: string;
  target: HmeTarget;
  config?: Pick<ReleaseConfig, 'bundleId'>;
  artifactFlavor?: HmeFlavor;
}

export interface HmeScripts {
  inline: string;
  background: string;
}

const defaultRoot = fileURLToPath(new URL('../../', import.meta.url));

function replaceOnce(source: string, anchor: string, replacement: string): string {
  if (source.split(anchor).length !== 2) throw new Error('Unsupported HME assembly anchor');
  return source.replace(anchor, () => replacement);
}

// The standard and HME parts are one graph, so they share a single copy of the analyzer. It is only evaluated by the first look at a form: a page that is
// refused, or never asks for one, pays nothing for it. The HME page itself is installed at once, as its port has to connect before the standard one.
const INLINE = `
import { installPage } from '../../extension/src/page-controller.ts';
import { isProfileLocation } from '../../extension/src/location-profile.ts';

const createHmeController = () => {
  try { return require('./selected-page.ts').installHmePage({ document, browserApi: globalThis.browser,
    inspectRegistration: doc => require('../../extension/src/analyzer-signup.ts').signupContext(doc) }); }
  catch { return { captureRegistration: () => null, notifyStandardFill: () => {}, prepareConfirm: ({ defaultMessage }) => defaultMessage, prepareEmailFill: async () => null, reportEmails: scan => scan }; }
};

function start() {
  const isAllowedLocation = location => isProfileLocation(location);
  if (!document.defaultView || document.defaultView.top !== document.defaultView || !isAllowedLocation(new URL(document.location.href))) return;
  if (globalThis.__iFakerXInlineStarted) return;
  globalThis.__iFakerXInlineStarted = true;
  const hmeController = createHmeController();
  const wrapHmeAnalyzer = (analyzer, fillSource = () => 'manual') => Object.freeze({ ...analyzer,
    ...(typeof analyzer.createAnalyzerSession === 'function' ? { createAnalyzerSession: () => {
      const manual = analyzer.createAnalyzerSession();
      return wrapHmeAnalyzer({ ...manual, scanDocument: (...args) => hmeController.reportEmails(manual.scanDocument(...args)) });
    } } : {}),
    fillScanned: (...args) => {
      const captured = hmeController.captureRegistration();
      const result = analyzer.fillScanned(...args);
      hmeController.notifyStandardFill(captured, result, { source: fillSource() });
      return result;
    },
  });
  installPage({ document, browserApi: globalThis.browser, isAllowedLocation, loadFeatures: () => {
    const features = require('../../extension/src/__page-features.ts');
    return { ...features, analyzer: wrapHmeAnalyzer(features.analyzer), createController: options => {
      let confirmAsked = false;
      return features.createController({ ...options, analyzer: wrapHmeAnalyzer(features.analyzer, () => confirmAsked ? 'confirmed' : 'automatic'),
        resolveConfirmMessage: details => { confirmAsked = true; return hmeController.prepareConfirm(details); },
        prepareExtraFill: async details => {
          const extra = await hmeController.prepareEmailFill(details);
          return extra && { ...extra, fill: () => extra.fill(confirmAsked ? 'confirmed' : 'automatic') };
        } });
    } };
  } }).catch(() => {});
}
start();
`;

// The HME page reads the analyzer through the email analyzer alone, so in the page script each function of that loads it by its first call.
const EMAIL_ANALYZER = '../experimental/hme/email-analyzer.ts', LOADED_EMAIL_ANALYZER = '../experimental/hme/__email-analyzer.ts';
const EMAIL_FUNCTIONS = ['controlIneligibleReason', 'createEmailSession', 'describe', 'formControls', 'inspectEmailForm', 'sameControls'];

function lazyEmailAnalyzer(repositoryRoot: string): Record<string, string> {
  return { [EMAIL_ANALYZER]: EMAIL_FUNCTIONS.map(name => `export const ${name} = (...args) => require('./__email-analyzer.ts').${name}(...args);\n`).join(''),
    [LOADED_EMAIL_ANALYZER]: fsSync.readFileSync(path.join(repositoryRoot, 'experimental/hme/email-analyzer.ts'), 'utf8') };
}

const BACKGROUND = `
import { installBackground } from '../../extension/src/background.ts';
import { PROFILE } from '../../extension/src/location-profile.ts';
import { installHmeBackground } from './selected-background.ts';
installHmeBackground({ browserApi: globalThis.browser, installStandard: browserApi => installBackground({ browserApi, profile: PROFILE }) });
`;

const INSPECTOR = `
import * as analyzer from '../../extension/src/analyzer.ts';
import { signupContext } from '../../extension/src/analyzer-signup.ts';
hmeInspector = Object.freeze({ ...analyzer, inspectRegistrationContext: signupContext });
`;

function extensionDirectory(repositoryRoot: string): string {
  for (const filename of ['extension/build.ts', 'extension/bun-worker.ts']) {
    if (!fsSync.readFileSync(path.join(repositoryRoot, filename)).equals(fsSync.readFileSync(path.join(defaultRoot, filename)))) throw new Error('Unknown standard builder source');
  }
  return path.join(repositoryRoot, 'extension');
}

/** An expression whose value holds the analyzer. It takes the location rules from globalThis.testLocationProfile. */
export function buildHmeRegistrationInspector({ repositoryRoot = defaultRoot }: SourceOptions = {}): string {
  const entry = '../experimental/hme/__inspector.ts';
  const script = bundle({ entry, files: { [entry]: INSPECTOR }, format: 'iife', minify: false, profile: 'injected' }, extensionDirectory(repositoryRoot));
  return `(() => {\nlet hmeInspector;\n${script}\nreturn hmeInspector;\n})()`;
}

export function buildHmeScripts({ profile = { kind: 'permission-scoped-https' }, repositoryRoot = defaultRoot }: SourceOptions & { profile?: LocationProfile | null } = {}): HmeScripts {
  if (profile?.kind !== 'permission-scoped-https') throw new Error('HME requires the scoped HTTPS profile');
  const extensionDir = extensionDirectory(repositoryRoot);
  const inline = '../experimental/hme/__inline.ts', background = '../experimental/hme/__background.ts';
  return {
    inline: bundle({ entry: inline, files: { [inline]: INLINE, ...PAGE_FEATURES, ...lazyEmailAnalyzer(repositoryRoot) }, format: 'iife', minify: true, profile }, extensionDir),
    background: bundle({ entry: background, files: { [background]: BACKGROUND }, format: 'iife', minify: true, profile, lazyNames: true }, extensionDir),
  };
}

export async function composeHmeHostSource({ standardSource, target, repositoryRoot = defaultRoot, config, artifactFlavor = 'debug-hme' }: HostSourceOptions): Promise<string> {
  if (!['debug-hme', 'public-hme'].includes(artifactFlavor)) throw new Error('Unsupported HME artifact flavor');
  if (!['app', 'extension'].includes(target)) throw new Error('Unsupported HME assembly target');
  const { bundleId }: { bundleId: string } = config || JSON.parse(await fs.readFile(path.join(repositoryRoot, 'release/config.json'), 'utf8'));
  const files = ['HmeStore.swift', 'HmeSiteRules.swift', 'HmeBridge.swift',
    ...(target === 'app' ? ['HmeSetupState.swift', 'HmeSettingsModel.swift', 'HmeSiteRulesView.swift', 'HmeSettingsView.swift'] : [])];
  const addition = (await Promise.all(files.map(file => fs.readFile(path.join(repositoryRoot, 'experimental/hme/native', file), 'utf8')))).join('\n')
    .replaceAll('__APP_GROUP_IDENTIFIER__', `group.${bundleId}`);
  let result = standardSource;
  if (target === 'app') {
    const state = '    @StateObject private var model = NativeSettingsModel(store: .appGroup())';
    result = replaceOnce(result, state, state + '\n#if DEBUG && IFAKERX_HME_EXPERIMENT\n    @StateObject private var hmeModel = HmeSettingsModel(store: .appGroup())\n#endif');
    const section = '    @ViewBuilder private func settingsSections(split: Bool) -> some View {';
    result = replaceOnce(result, section, section + '\n#if DEBUG && IFAKERX_HME_EXPERIMENT\n        Section { HmeSettingsLink(model: hmeModel, split: split) }\n#endif');
    result = replaceOnce(result, '    case siteBehavior, about', '    case siteBehavior, about\n#if DEBUG && IFAKERX_HME_EXPERIMENT\n    case hme\n#endif');
    result = replaceOnce(result, '            case .about:\n                HostAboutView()', '            case .about:\n                HostAboutView()\n#if DEBUG && IFAKERX_HME_EXPERIMENT\n            case .hme:\n                HmeSettingsView(model: hmeModel)\n#endif');
    result = replaceOnce(result, '    private func resetAppSettings() { model.reset() }', '    private func resetAppSettings() {\n#if DEBUG && IFAKERX_HME_EXPERIMENT\n        // HME first: the app exclusions stay until HME is off and forgotten.\n        Task {\n            if await hmeModel.confirmed({ hmeModel.reset() }) { model.reset() }\n        }\n#else\n        model.reset()\n#endif\n    }');
    const resetAlert = '        } message: { Text(HostStrings.text("reset-warning")) }';
    result = replaceOnce(result, resetAlert, resetAlert + '\n#if DEBUG && IFAKERX_HME_EXPERIMENT\n        .modifier(HmeResetFailureAlert(model: hmeModel, retry: { resetAppSettings() }))\n#endif');
  } else {
    const handler = '        let reply = NativePolicyBridge(store: NativePolicyStore.appGroup())\n            .response(to: message, sourceProfile: sourceProfile(of: item))';
    result = replaceOnce(result, handler, '#if DEBUG && IFAKERX_HME_EXPERIMENT\n        let reply: [String: Any]\n        if message["channel"] as? String == "ifakerx-hme" {\n            reply = NativeHmeBridge(store: .appGroup()).response(to: message, sourceProfile: sourceProfile(of: item))\n        } else {\n            reply = NativePolicyBridge(store: .appGroup()).response(to: message, sourceProfile: sourceProfile(of: item))\n        }\n#else\n' + handler + '\n#endif');
  }
  if (addition.includes('__APP_GROUP_IDENTIFIER__')) throw new Error('Unresolved HME assembly identifier');
  result += '\n#if DEBUG && IFAKERX_HME_EXPERIMENT\n' + addition + '\n#endif\n';
  if (artifactFlavor === 'debug-hme') return result;
  return result.replaceAll('#if DEBUG && IFAKERX_HME_EXPERIMENT', '#if IFAKERX_HME_PUBLIC').replaceAll('IFAKERX_HME_EXPERIMENT_V1', 'IFAKERX_HME_PUBLIC_V1');
}

export async function validateHmeExtension({ extensionDir, repositoryRoot = defaultRoot, config }: SourceOptions & { extensionDir: string; config: ReleaseConfig }): Promise<ValidatedExtension> {
  return validateExtensionWithBuilder({ extensionDir, sourceDir: path.join(repositoryRoot, 'extension'), config,
    buildInlineScript: ({ profile }: { profile: LocationProfile }) => buildHmeScripts({ profile, repositoryRoot }).inline,
    buildBackgroundScript: ({ profile }: { profile: LocationProfile }) => buildHmeScripts({ profile, repositoryRoot }).background });
}

export function prepareHmeDevelopment({ repositoryRoot = defaultRoot, outputDir, configPath }: PrepareOptions): Promise<ReleaseReport> {
  return prepareHme({ repositoryRoot, outputDir, configPath, artifactFlavor: 'debug-hme' });
}

export function prepareHmeRelease({ repositoryRoot = defaultRoot, outputDir, configPath }: PrepareOptions): Promise<ReleaseReport> {
  return prepareHme({ repositoryRoot, outputDir, configPath, artifactFlavor: 'public-hme' });
}

async function prepareHme({ repositoryRoot, outputDir, configPath, artifactFlavor }: Required<SourceOptions> & PrepareOptions & { artifactFlavor: HmeFlavor }): Promise<ReleaseReport> {
  const root = path.resolve(repositoryRoot);
  const report = await prepareRelease({ repositoryRoot: root, outputDir, configPath });
  const destination = path.resolve(outputDir);
  const project = path.join(destination, report.projectRelativeDir);
  const host = path.join(project, report.config.appName);
  const extension = path.join(project, `${report.config.appName} Extension`);
  const bundles = buildHmeScripts({ repositoryRoot: root, profile: { kind: 'permission-scoped-https' } });
  for (const [filename, content] of [['inline.js', bundles.inline], ['background-entry.js', bundles.background]]) {
    await fs.writeFile(path.join(destination, 'extension', filename), content);
    await fs.writeFile(path.join(extension, 'Resources', filename), content);
  }
  const validated = await validateHmeExtension({ extensionDir: path.join(destination, 'extension'), repositoryRoot: root, config: report.config });
  for (const target of ['app', 'extension'] as const) {
    const standardSource = await assembleHostSource({ repositoryRoot: root, config: report.config, target });
    const composed = await composeHmeHostSource({ standardSource, target, repositoryRoot: root, config: report.config, artifactFlavor });
    await fs.writeFile(target === 'app' ? path.join(host, 'ViewController.swift') : path.join(extension, 'SafariWebExtensionHandler.swift'), composed);
  }
  const pbx = path.join(project, `${report.config.appName}.xcodeproj/project.pbxproj`);
  await fs.writeFile(pbx, patchHmeProject(await fs.readFile(pbx, 'utf8')));
  const hostLocalizations = { ...report.hostLocalizations };
  for (const filename of HME_LOCALE_FILES) {
    const source = await fs.readFile(path.join(root, 'experimental/hme/locales', filename), 'utf8');
    await fs.writeFile(path.join(host, 'Resources', filename), source);
    hostLocalizations[filename] = parseStrings(source);
  }
  const result = { ...report, reportSchemaVersion: REPORT_SCHEMA_VERSION, artifactFlavor,
    resources: validated.resources, hostLocalizations, hmeSourceFingerprint: await fingerprint(path.join(root, 'experimental/hme')),
    projectFingerprint: await fingerprint(project) };
  await fs.writeFile(path.join(destination, 'report.json'), JSON.stringify(result, null, 2) + '\n');
  return result;
}
