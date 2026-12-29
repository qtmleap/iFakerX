export const REPORT_SCHEMA_VERSION = 2;
export const ARTIFACT_FLAVORS = Object.freeze(['standard', 'debug-hme', 'public-hme']);
export const HME_LOCALE_FILES = Object.freeze(['en.lproj/ExperimentalHme.strings', 'ja.lproj/ExperimentalHme.strings']);
export const STANDARD_LOCALE_FILES = Object.freeze(['en.lproj/Localizable.strings', 'ja.lproj/Localizable.strings']);
export const FORBIDDEN_HME_MARKERS = Object.freeze(['maildomainws', 'www.icloud.com', 'startIcloudJob', 'function icloudJob', 'approve-create', 'needs-creation']);
export const PUBLIC_APP_MARKERS = Object.freeze(['hme-setup-address', 'hme-apple-receiver']);
export const PUBLIC_EXTENSION_MARKERS = Object.freeze(['NativeHmeStore', 'hme-catalog.v1.json', 'get-preferences', 'get-selected']);
export const EXPERIMENT_MARKERS = Object.freeze(['ifakerx-hme', 'ExperimentalHme', 'IFAKERX_HME_EXPERIMENT', 'IFAKERX_HME_PUBLIC', 'maildomainws', 'www.icloud.com',
  'hme-settings', 'hme-journal', 'HmeSettings', 'HmeSetup', 'HmeStore', 'HmeBridge', 'HmeSiteRule', 'hme-site-rules', 'NativeHme', 'createHmeNativeClient', 'createHmeAuthority',
  'installHmeBackground', 'installHmePage', 'startIcloudJob']);
const MARKER_BYTES = EXPERIMENT_MARKERS.map((marker) => [marker, Buffer.from(marker)]);

export function validateArtifactFlavor(report, allowed) {
  if (!Array.isArray(allowed) || allowed.length === 0 || allowed.some((flavor) => !ARTIFACT_FLAVORS.includes(flavor))) throw new Error('Invalid allowed artifact flavors');
  if (report === null || typeof report !== 'object' || Array.isArray(report)) throw new Error('Invalid report');
  if (report.reportSchemaVersion !== REPORT_SCHEMA_VERSION) throw new Error('Unsupported or missing report schema version');
  if (typeof report.artifactFlavor !== 'string' || !ARTIFACT_FLAVORS.includes(report.artifactFlavor)) throw new Error('Unknown or missing artifact flavor');
  if (!allowed.includes(report.artifactFlavor)) throw new Error(`Artifact flavor not permitted here: ${report.artifactFlavor}`);
  return report.artifactFlavor;
}

export function hostLocaleFilesFor(flavor) {
  if (!ARTIFACT_FLAVORS.includes(flavor)) throw new Error('Unknown or missing artifact flavor');
  return flavor !== 'standard' ? [...STANDARD_LOCALE_FILES, ...HME_LOCALE_FILES] : [...STANDARD_LOCALE_FILES];
}

/** The value of IFAKERX_FLAVOR_CONDITIONS, which the checked-in project passes to the Swift compiler for its own targets only. */
export function flavorConditions(flavor, configuration = 'Release') {
  if (!ARTIFACT_FLAVORS.includes(flavor)) throw new Error('Unknown or missing artifact flavor');
  if (!['Debug', 'Release'].includes(configuration)) throw new Error('Unknown build configuration');
  if (flavor === 'standard') return '';
  if (flavor === 'debug-hme') return 'DEBUG IFAKERX_HME_EXPERIMENT';
  return configuration === 'Debug' ? 'DEBUG IFAKERX_HME_PUBLIC' : 'IFAKERX_HME_PUBLIC';
}

/** The project builds public-hme by default, so every flavor is passed explicitly. */
export function hmeCompilationArguments(flavor, configuration = 'Release') {
  return [`IFAKERX_ARTIFACT_FLAVOR=${flavor}`, `IFAKERX_FLAVOR_CONDITIONS=${flavorConditions(flavor, configuration)}`];
}

export function findExperimentMarkers(bytes) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  return MARKER_BYTES.filter(([, marker]) => buffer.includes(marker)).map(([name]) => name);
}

function markersIn(bytes, markers) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  return markers.filter((marker) => buffer.includes(Buffer.from(marker)));
}

export function findForbiddenHmeMarkers(bytes) {
  return markersIn(bytes, FORBIDDEN_HME_MARKERS);
}

export function validatePublicHmePayload({ appBytes, extensionBytes } = {}) {
  if (appBytes == null || extensionBytes == null) throw new Error('Public HME payload requires app and extension bytes');
  for (const [label, bytes, required] of [['app', appBytes, PUBLIC_APP_MARKERS], ['extension', extensionBytes, PUBLIC_EXTENSION_MARKERS]]) {
    const forbidden = findForbiddenHmeMarkers(bytes);
    if (forbidden.length) throw new Error(`Forbidden HME markers in ${label}: ${forbidden.join(', ')}`);
    const present = markersIn(bytes, required);
    const missing = required.filter((marker) => !present.includes(marker));
    if (missing.length) throw new Error(`Public HME ${label} markers missing: ${missing.join(', ')}`);
  }
  return true;
}

export function validateBuildSettingsOutput(output, { appName, flavor }) {
  if (!ARTIFACT_FLAVORS.includes(flavor)) throw new Error('Unknown or missing artifact flavor');
  const sections = new Map();
  const headers = [...String(output).matchAll(/^Build settings for action \S+ and target (.+):\s*$/gm)];
  headers.forEach((header, index) => {
    const body = String(output).slice(header.index + header[0].length, headers[index + 1]?.index ?? undefined);
    const target = /^"[^"]+"$/.test(header[1]) ? header[1].slice(1, -1) : header[1];
    const bodies = sections.get(target) || [];
    bodies.push(body);
    sections.set(target, bodies);
  });
  const targets = [appName, `${appName} Extension`];
  if (sections.size !== targets.length || targets.some((target) => !sections.has(target))) throw new Error('Build settings must cover exactly the app and extension targets');
  for (const target of targets) for (const body of sections.get(target)) {
    const lines = [...body.matchAll(/^\s*SWIFT_ACTIVE_COMPILATION_CONDITIONS = (.*)$/gm)];
    const tokens = lines.flatMap((line) => line[1].trim().split(/\s+/).filter(Boolean));
    const enabled = tokens.includes('IFAKERX_HME_EXPERIMENT');
    const selected = [...body.matchAll(/^\s*IFAKERX_ARTIFACT_FLAVOR = (.*)$/gm)].map((line) => line[1].trim());
    if (selected.some((value) => value !== flavor)) throw new Error(`Build settings select another artifact flavor for ${target}`);
    if (flavor === 'public-hme') {
      const configuration = [...body.matchAll(/^\s*CONFIGURATION = (.*)$/gm)].map((line) => line[1].trim());
      const optimization = [...body.matchAll(/^\s*SWIFT_OPTIMIZATION_LEVEL = (.*)$/gm)].map((line) => line[1].trim());
      if (!(configuration.length === 1 && configuration[0] === 'Release')) throw new Error(`Public HME requires Release configuration for ${target}`);
      if (!(optimization.length === 1 && ['-O', '-Osize'].includes(optimization[0]))) throw new Error(`Public HME requires optimized Swift build for ${target}`);
      if (!(lines.length === 1 && tokens.includes('IFAKERX_HME_PUBLIC') && !tokens.includes('DEBUG') && !enabled)) throw new Error(`Public compilation conditions invalid for ${target}`);
    }
    if (flavor === 'debug-hme' && !(lines.length === 1 && enabled && tokens.includes('DEBUG') && !tokens.includes('IFAKERX_HME_PUBLIC'))) throw new Error(`Experimental compilation conditions missing for ${target}`);
    if (flavor === 'standard' && (enabled || tokens.includes('IFAKERX_HME_PUBLIC'))) throw new Error(`Experimental compilation condition present in standard build for ${target}`);
  }
  return true;
}

// Counting lines is not enough: one target can log its command twice, and another target's name proves nothing.
export function compileModulesFor(appName) {
  return { appModule: appName, extensionModule: `${appName}_Extension` };
}

function compileCommands(text, condition, { appModule, extensionModule, additionalModules = [] }) {
  const required = [appModule, extensionModule];
  if (required.some((name) => typeof name !== 'string' || !name) || appModule === extensionModule) throw new Error('Expected app and extension module names are required');
  const flag = new RegExp(`-D\\s*${condition}(?![A-Za-z0-9_])`);
  const commands = text.split('\n').filter((line) => /\bswift(?:c|-frontend)?\b/.test(line) && flag.test(line));
  const seen = new Set();
  for (const line of commands) {
    const names = [...line.matchAll(/\s-module-name(?=\s)(?:\s+(\S+))?/g)].map((match) => match[1]);
    if (names.length > 1) throw new Error('Multiple module names on one compile command in build log');
    if (names.length && ![...required, ...additionalModules].includes(names[0])) throw new Error(`Unexpected module in compile command: ${names[0]}`);
    seen.add(names[0]);
  }
  return { commands, bothTargets: required.every((name) => seen.has(name)) };
}

export function validateCompileLog(log, flavor, modules = {}) {
  if (!ARTIFACT_FLAVORS.includes(flavor)) throw new Error('Unknown or missing artifact flavor');
  const text = String(log);
  if (flavor === 'public-hme') {
    if (/-D\s*DEBUG(?![A-Za-z0-9_])/.test(text) || text.includes('IFAKERX_HME_EXPERIMENT')) throw new Error('Debug or experimental flag present in public build log');
    const { commands, bothTargets } = compileCommands(text, 'IFAKERX_HME_PUBLIC', modules);
    if (!bothTargets) throw new Error('Public compilation flag missing for the app or extension in build log');
    if (commands.some((line) => !/\s-O(?:size)?(?=\s|$)/.test(line))) throw new Error('Public build log lacks Swift optimization');
    return true;
  }
  if (flavor === 'debug-hme' && !compileCommands(text, 'IFAKERX_HME_EXPERIMENT', modules).bothTargets) throw new Error('Experimental compilation flag missing for the app or extension in build log');
  if (text.includes('IFAKERX_HME_PUBLIC')) throw new Error('Public HME flag found in another artifact flavor');
  if (flavor === 'standard' && text.includes('IFAKERX_HME_EXPERIMENT')) throw new Error('Experimental compilation flag present in standard build log');
  return true;
}
