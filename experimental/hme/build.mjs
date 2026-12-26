import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { prepareRelease, assembleHostSource, parseStrings } from '../../scripts/release/release.mjs';
import { fingerprint, sha256, validateExtensionWithBuilder } from '../../scripts/release/preflight.mjs';
import { patchHmeProject } from './project.mjs';
import { REPORT_SCHEMA_VERSION, HME_LOCALE_FILES } from '../../scripts/release/artifact-flavor.mjs';
import { buildInlineScript, buildBackgroundScript, compactModule } from '../../extension/build.js';

const defaultRoot = fileURLToPath(new URL('../../', import.meta.url));

function replaceOnce(source, anchor, replacement) {
  if (source.split(anchor).length !== 2) throw new Error('Unsupported HME assembly anchor');
  return source.replace(anchor, () => replacement);
}

// A map of names to entries shares one copy of every common dependency between them.
function browserModule(entry, repositoryRoot, shared = {}) {
  const definitions = [], modules = new Map(), pending = new Set();
  const overrides = new Map([['extension/location-profile.js', 'locationProfile'], ['release/location-profile.js', 'locationProfile'],
    ...Object.entries(shared)]);
  function visit(relative) {
    const absolute = path.resolve(repositoryRoot, relative);
    const canonical = path.relative(repositoryRoot, absolute).split(path.sep).join('/');
    if (canonical.startsWith('../') || path.isAbsolute(canonical)) throw new Error('HME module outside source root');
    if (overrides.has(canonical)) return overrides.get(canonical);
    if (pending.has(canonical)) throw new Error('Cyclic HME module');
    if (modules.has(canonical)) return modules.get(canonical);
    pending.add(canonical);
    let source = fsSync.readFileSync(absolute, 'utf8').replace(/^[ \t]*\/\/.*\n/gm, '');
    if (canonical === 'extension/analyzer.js') source = replaceOnce(source, 'export function inspectDocument(doc) {\n  return analyze(doc);\n}',
      'export function inspectRegistrationContext(doc) {\n  return signupContext(doc);\n}\n\nexport function inspectDocument(doc) {\n  return analyze(doc);\n}');
    // The page modules keep to the rules that let the standard page script compact them.
    const compacts = /^extension\/(?:analyzer|password-|phone)/.test(canonical), dependencies = {};
    source = source.replace(/^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?\s*$/gm, (statement, bindings, filename) => {
      if (!filename.startsWith('.')) throw new Error('External HME dependency');
      const dependency = visit(path.relative(repositoryRoot, path.resolve(path.dirname(absolute), filename)));
      const names = bindings.trim();
      if (compacts) {
        if (!/^\{[\w\s,]+\}$/.test(names) || / as /.test(names)) throw new Error('Unsupported HME module import');
        dependencies[names] = dependency;
        return '';
      }
      if (names.startsWith('{') && names.endsWith('}')) return `const ${names.replace(/\b(\w+)\s+as\s+(\w+)\b/g, '$1: $2')} = ${dependency};`;
      if (/^\*\s+as\s+\w+$/.test(names)) return `const ${names.replace(/^\*\s+as\s+/, '')} = ${dependency};`;
      throw new Error('Unsupported HME module import');
    });
    const exports = [...source.matchAll(/^export\s+(?:(?:async\s+)?function|class|const|let)\s+(\w+)/gm)].map(match => match[1]);
    source = source.replace(/^export\s+(?=(?:async\s+)?function|class|const|let)/gm, '');
    source = source.replace(/^export\s*\{([^}]+)\};?\s*$/gm, (statement, names) => {
      for (const name of names.split(',').map(value => value.trim()).filter(Boolean)) {
        if (!/^\w+$/.test(name)) throw new Error('Unsupported HME named export');
        exports.push(name);
      }
      return '';
    });
    if (/^\s*(?:import|export)\b/m.test(source) || /\bimport\s*\(/.test(source)) throw new Error('Unsupported HME module syntax');
    const identifier = `hmeModule${modules.size}`;
    modules.set(canonical, identifier);
    const named = [...new Set(exports)];
    definitions.push(`const ${identifier} = ${compacts ? compactModule(source, path.basename(canonical), named, dependencies) :
      `(() => {\n${source}\nreturn Object.freeze({${named.join(',')}});\n})()`};`);
    pending.delete(canonical);
    return identifier;
  }
  const root = typeof entry === 'string' ? visit(entry) :
    `Object.freeze({${Object.entries(entry).map(([name, filename]) => `${name}: ${visit(filename)}`).join(', ')}})`;
  return `(() => {\nconst F = Object.freeze;\n${definitions.join('\n')}\nreturn ${root};\n})()`;
}

export function buildHmeRegistrationInspector({ repositoryRoot = defaultRoot } = {}) {
  return browserModule('extension/analyzer.js', repositoryRoot);
}

export function buildHmeScripts({ profile = { kind: 'permission-scoped-https' }, repositoryRoot = defaultRoot } = {}) {
  if (profile?.kind !== 'permission-scoped-https') throw new Error('HME requires the scoped HTTPS profile');
  if (!fsSync.readFileSync(path.join(repositoryRoot, 'extension/build.js')).equals(fsSync.readFileSync(path.join(defaultRoot, 'extension/build.js')))) throw new Error('Unknown standard builder source');
  const background = replaceOnce(buildBackgroundScript({ profile }), 'background.installBackground();',
    `const hmeRuntime = ${browserModule('experimental/hme/selected-background.js', repositoryRoot)};\nhmeRuntime.installHmeBackground({browserApi: globalThis.browser, installStandard: browserApi => background.installBackground({browserApi, profile: locationProfile.PROFILE})});`);
  const anchor = 'Promise.resolve(page.installPage({ document, browserApi: globalThis.browser, isAllowedLocation, createSession: session.createPageSession,\nloadFeatures })).catch(() => {});';
  // The standard and HME parts share one copy of the stateless element, heading, ownership and role modules, which keeps the page script within its budget.
  const standard = buildInlineScript({ profile });
  const [start, end] = ['const dom=', 'const splits='].map(marker => standard.indexOf(marker));
  if (start < 0 || end < start) throw new Error('Unsupported HME assembly anchor');
  const sharedRoles = replaceOnce(standard.slice(0, start) + standard.slice(end), 'const loadFeatures = () => {',
    `const dom = ${browserModule('extension/analyzer-dom.js', repositoryRoot)};\nconst heads = ${
      browserModule('extension/analyzer-headings.js', repositoryRoot, { 'extension/analyzer-dom.js': 'dom' })};\nconst owners = ${
      browserModule('extension/analyzer-ownership.js', repositoryRoot, { 'extension/analyzer-dom.js': 'dom', 'extension/analyzer-headings.js': 'heads' })};\nconst roles = ${
      browserModule('extension/analyzer-roles.js', repositoryRoot, { 'extension/analyzer-dom.js': 'dom', 'extension/analyzer-headings.js': 'heads', 'extension/analyzer-ownership.js': 'owners' })};\nconst loadFeatures = () => {`);
  const inline = replaceOnce(sharedRoles, anchor,
    `const {hmePage, hmeAnalyzer} = ${browserModule({ hmePage: 'experimental/hme/selected-page.js', hmeAnalyzer: 'extension/analyzer-signup.js' }, repositoryRoot,
      { 'extension/analyzer-dom.js': 'dom', 'extension/analyzer-headings.js': 'heads', 'extension/analyzer-ownership.js': 'owners', 'extension/analyzer-roles.js': 'roles' })};
const hmeController = (() => {
  try { return hmePage.installHmePage({document, browserApi: globalThis.browser, inspectRegistration: hmeAnalyzer.signupContext}); }
  catch { return {captureRegistration: () => null, notifyStandardFill: () => {}, prepareConfirm: ({defaultMessage}) => defaultMessage, prepareEmailFill: async () => null, reportEmails: scan => scan}; }
})();
const wrapHmeAnalyzer = (analyzer, fillSource = () => 'manual') => Object.freeze({...analyzer,
  ...(typeof analyzer.createAnalyzerSession === 'function' ? {createAnalyzerSession: () => {
    const manual = analyzer.createAnalyzerSession();
    return wrapHmeAnalyzer({...manual, scanDocument: (...args) => hmeController.reportEmails(manual.scanDocument(...args))});
  }} : {}),
  fillScanned: (...args) => {
    const captured = hmeController.captureRegistration();
    const result = analyzer.fillScanned(...args);
    hmeController.notifyStandardFill(captured, result, {source: fillSource()});
    return result;
  }
});
Promise.resolve(page.installPage({ document, browserApi: globalThis.browser, isAllowedLocation, createSession: session.createPageSession,
  loadFeatures: () => {
    const features = loadFeatures();
    return {...features, analyzer: wrapHmeAnalyzer(features.analyzer), createController: options => {
      let confirmAsked = false;
      return features.createController({...options, analyzer: wrapHmeAnalyzer(features.analyzer, () => confirmAsked ? 'confirmed' : 'automatic'),
        resolveConfirmMessage: details => { confirmAsked = true; return hmeController.prepareConfirm(details); },
        prepareExtraFill: async details => {
          const extra = await hmeController.prepareEmailFill(details);
          return extra && {...extra, fill: () => extra.fill(confirmAsked ? 'confirmed' : 'automatic')};
        }});
    }};
  } })).catch(() => {});`);
  return { inline: inline.replace(/^[ \t]+/gm, '').replace(/^[ \t]*\/\/.*\n/gm, ''), background };
}

export async function composeHmeHostSource({ standardSource, target, repositoryRoot = defaultRoot, config, artifactFlavor = 'debug-hme' }) {
  if (!['debug-hme', 'public-hme'].includes(artifactFlavor)) throw new Error('Unsupported HME artifact flavor');
  if (!['app', 'extension'].includes(target)) throw new Error('Unsupported HME assembly target');
  config ||= JSON.parse(await fs.readFile(path.join(repositoryRoot, 'release/config.json'), 'utf8'));
  const files = ['HmeStore.swift', 'HmeSiteRules.swift', 'HmeBridge.swift',
    ...(target === 'app' ? ['HmeSetupState.swift', 'HmeSettingsModel.swift', 'HmeSiteRulesView.swift', 'HmeSettingsView.swift'] : [])];
  const addition = (await Promise.all(files.map(file => fs.readFile(path.join(repositoryRoot, 'experimental/hme/native', file), 'utf8')))).join('\n')
    .replaceAll('__APP_GROUP_IDENTIFIER__', `group.${config.bundleId}`);
  let result = standardSource;
  if (target === 'app') {
    const state = '    @StateObject private var model = NativeSettingsModel(store: .appGroup())';
    result = replaceOnce(result, state, state + '\n#if DEBUG && IFAKERX_HME_EXPERIMENT\n    @StateObject private var hmeModel = HmeSettingsModel(store: .appGroup())\n#endif');
    const section = '    @ViewBuilder private func settingsSections(split: Bool) -> some View {';
    result = replaceOnce(result, section, section + '\n#if DEBUG && IFAKERX_HME_EXPERIMENT\n        Section { HmeSettingsLink(model: hmeModel, split: split) }\n#endif');
    result = replaceOnce(result, '    case siteBehavior, about', '    case siteBehavior, about\n#if DEBUG && IFAKERX_HME_EXPERIMENT\n    case hme\n#endif');
    result = replaceOnce(result, '        case .about:\n            HostAboutView()', '        case .about:\n            HostAboutView()\n#if DEBUG && IFAKERX_HME_EXPERIMENT\n        case .hme:\n            HmeSettingsView(model: hmeModel)\n#endif');
  } else {
    const handler = '        let reply = NativePolicyBridge(store: NativePolicyStore.appGroup())\n            .response(to: message, sourceProfile: sourceProfile(of: item))';
    result = replaceOnce(result, handler, '#if DEBUG && IFAKERX_HME_EXPERIMENT\n        let reply: [String: Any]\n        if message["channel"] as? String == "ifakerx-hme" {\n            reply = NativeHmeBridge(store: .appGroup()).response(to: message, sourceProfile: sourceProfile(of: item))\n        } else {\n            reply = NativePolicyBridge(store: .appGroup()).response(to: message, sourceProfile: sourceProfile(of: item))\n        }\n#else\n' + handler + '\n#endif');
  }
  if (addition.includes('__APP_GROUP_IDENTIFIER__')) throw new Error('Unresolved HME assembly identifier');
  result += '\n#if DEBUG && IFAKERX_HME_EXPERIMENT\n' + addition + '\n#endif\n';
  if (artifactFlavor === 'debug-hme') return result;
  return result.replaceAll('#if DEBUG && IFAKERX_HME_EXPERIMENT', '#if IFAKERX_HME_PUBLIC').replaceAll('IFAKERX_HME_EXPERIMENT_V1', 'IFAKERX_HME_PUBLIC_V1');
}

export async function validateHmeExtension({ extensionDir, repositoryRoot = defaultRoot, config }) {
  return validateExtensionWithBuilder({ extensionDir, sourceDir: path.join(repositoryRoot, 'extension'), config,
    buildInlineScript: ({ profile }) => buildHmeScripts({ profile, repositoryRoot }).inline,
    buildBackgroundScript: ({ profile }) => buildHmeScripts({ profile, repositoryRoot }).background });
}

export function prepareHmeDevelopment({ repositoryRoot = defaultRoot, outputDir, configPath }) {
  return prepareHme({ repositoryRoot, outputDir, configPath, artifactFlavor: 'debug-hme' });
}

export function prepareHmeRelease({ repositoryRoot = defaultRoot, outputDir, configPath }) {
  return prepareHme({ repositoryRoot, outputDir, configPath, artifactFlavor: 'public-hme' });
}

async function prepareHme({ repositoryRoot, outputDir, configPath, artifactFlavor }) {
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
  for (const target of ['app', 'extension']) {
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
