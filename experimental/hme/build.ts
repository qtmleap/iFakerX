import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareRelease } from '../../scripts/release/release.mjs';
import { validateExtensionWithBuilder } from '../../scripts/release/preflight.mjs';
import { bundle, PAGE_FEATURES } from '../../extension/build.ts';
import type { ReleaseConfig, ReleaseReport, ValidatedExtension } from '../../scripts/release/release.mjs';
import type { LocationProfile } from '../../extension/src/types.ts';

type HmeFlavor = 'debug-hme' | 'public-hme';

interface SourceOptions {
  repositoryRoot?: string;
}

interface PrepareOptions extends SourceOptions {
  outputDir: string;
  configPath?: string;
}

export interface HmeScripts {
  inline: string;
  background: string;
}

const defaultRoot = fileURLToPath(new URL('../../', import.meta.url));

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

export async function validateHmeExtension({ extensionDir, repositoryRoot = defaultRoot, config }: SourceOptions & { extensionDir: string; config: ReleaseConfig }): Promise<ValidatedExtension> {
  return validateExtensionWithBuilder({ extensionDir, sourceDir: path.join(repositoryRoot, 'extension'), config,
    buildInlineScript: ({ profile }: { profile: LocationProfile }) => buildHmeScripts({ profile, repositoryRoot }).inline,
    buildBackgroundScript: ({ profile }: { profile: LocationProfile }) => buildHmeScripts({ profile, repositoryRoot }).background });
}

export function prepareHmeDevelopment(options: PrepareOptions): Promise<ReleaseReport> {
  return prepareHme(options, 'debug-hme');
}

export function prepareHmeRelease(options: PrepareOptions): Promise<ReleaseReport> {
  return prepareHme(options, 'public-hme');
}

// The native HME sources are part of the checked-in project, so a flavor only selects the extension scripts and what the report expects.
function prepareHme({ repositoryRoot = defaultRoot, outputDir, configPath }: PrepareOptions, artifactFlavor: HmeFlavor): Promise<ReleaseReport> {
  const options = { repositoryRoot: path.resolve(repositoryRoot), outputDir, configPath, artifactFlavor };
  return prepareRelease(options);
}
