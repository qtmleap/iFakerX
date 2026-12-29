import fs from 'node:fs/promises';
import path from 'node:path';
import { parseStrings } from './host-assembly.mjs';
import { fingerprint, sha256 } from './preflight.mjs';
import { KEYBOARD_SOURCES, KEYBOARD_LOCALES, KEYBOARD_DATA_FILES, KEYBOARD_TARGET, KEYBOARD_BUNDLE_ID, same, sorted } from './keyboard-contract.mjs';

function replaceOnce(source, anchor, addition) {
  if (source.split(anchor).length !== 2) throw new Error('Unsupported keyboard assembly anchor');
  return source.replace(anchor, () => addition);
}

const ROOT_VIEW_EDITS = [
  ['        Section { HmeSettingsLink(model: hmeModel, split: split) }',
    '        Section { HmeSettingsLink(model: hmeModel, split: split) }\n        Section { HostKeyboardSettingsLink(split: split) }'],
  ['            case .hme:\n                HmeSettingsView(model: hmeModel)',
    '            case .hme:\n                HmeSettingsView(model: hmeModel)\n            case .keyboard:\n                HostKeyboardSettingsView()'],
];
const MODEL_EDITS = [['    case hme\n', '    case hme\n    case keyboard\n']];

function applyEdits(source, edits) {
  if (source.includes('HostKeyboardSettingsLink') || source.includes('case keyboard')) throw new Error('Keyboard host already composed');
  return edits.reduce((result, [anchor, addition]) => replaceOnce(result, anchor, addition), source);
}

async function appendKeyboardView(source, repositoryRoot) {
  return source + '\n#if DEBUG && IFAKERX_HME_EXPERIMENT\n' +
    await fs.readFile(path.join(repositoryRoot, 'release/keyboard/HostKeyboardSettingsView.swift'), 'utf8') + '\n#endif\n';
}

/** Adds the keyboard setup screen to the assembled app source, for source checks. */
export async function composeKeyboardHostSource({ source, repositoryRoot }) {
  return appendKeyboardView(applyEdits(source, [...ROOT_VIEW_EDITS, ...MODEL_EDITS]), repositoryRoot);
}

/** Adds the keyboard setup screen to the app sources of a copied project. */
export async function composeKeyboardHostFiles({ project, repositoryRoot }) {
  const [rootView, models] = ['HostRootView.swift', 'HostModels.swift'].map((filename) => path.join(project, 'release/host/App', filename));
  const sources = [applyEdits(await fs.readFile(rootView, 'utf8'), ROOT_VIEW_EDITS), applyEdits(await fs.readFile(models, 'utf8'), MODEL_EDITS)];
  await fs.writeFile(rootView, await appendKeyboardView(sources[0], repositoryRoot));
  await fs.writeFile(models, sources[1]);
}

export async function mergeKeyboardHostLocalizations({ project, report, repositoryRoot }) {
  const hostLocalizations = { ...report.hostLocalizations };
  for (const language of ['en', 'ja']) {
    const filename = `${language}.lproj/ExperimentalHme.strings`;
    const stagedPath = path.join(project, 'experimental/hme/locales', filename);
    const existing = parseStrings(await fs.readFile(stagedPath, 'utf8'));
    if (!same(existing, report.hostLocalizations[filename])) throw new Error('Prepared HME localization changed');
    const addition = parseStrings(await fs.readFile(path.join(repositoryRoot, `release/keyboard/host-locales/${language}.strings`), 'utf8'));
    if (Object.keys(addition).some(key => Object.hasOwn(existing, key))) throw new Error('Duplicate keyboard host localization key');
    hostLocalizations[filename] = sorted({ ...existing, ...addition });
    await fs.writeFile(stagedPath, Object.entries(hostLocalizations[filename]).map(([key, value]) => `${JSON.stringify(key)} = ${JSON.stringify(value)};`).join('\n') + '\n');
  }
  if (!same(Object.keys(hostLocalizations['en.lproj/ExperimentalHme.strings']), Object.keys(hostLocalizations['ja.lproj/ExperimentalHme.strings']))) throw new Error('Keyboard host localization keys differ');
  return hostLocalizations;
}

export async function stageKeyboard({ project, report, repositoryRoot }) {
  const source = path.join(repositoryRoot, 'release/keyboard');
  const destination = path.join(project, KEYBOARD_TARGET);
  await fs.mkdir(destination);
  for (const filename of [...KEYBOARD_SOURCES, 'Info.plist', 'Keyboard.entitlements', ...KEYBOARD_LOCALES]) {
    let bytes = await fs.readFile(path.join(source, filename));
    if (filename === 'Keyboard.entitlements') bytes = Buffer.from(bytes.toString('utf8').replaceAll('__APP_GROUP_IDENTIFIER__', `group.${report.config.bundleId}`));
    await fs.mkdir(path.dirname(path.join(destination, filename)), { recursive: true });
    await fs.writeFile(path.join(destination, filename), bytes);
  }
  const privacy = await fs.readFile(path.join(repositoryRoot, 'release/PrivacyInfo.xcprivacy'));
  if (sha256(privacy) !== report.privacySha256) throw new Error('Keyboard privacy artifact mismatch');
  await fs.writeFile(path.join(destination, 'PrivacyInfo.xcprivacy'), privacy);
  const { prepareKeyboardData } = await import('./keyboard-data.mjs');
  const data = await prepareKeyboardData({ repositoryRoot, outputDir: path.join(destination, 'KeyboardData') });
  const resources = Object.fromEntries(Object.entries(data.resources).map(([filename, hash]) => [`KeyboardData/${filename}`, hash]));
  if (!same(Object.keys(resources).sort(), [...KEYBOARD_DATA_FILES])) throw new Error('Keyboard data resource set differs from the fixed allowlist');
  const localizations = {};
  for (const filename of KEYBOARD_LOCALES) localizations[filename] = parseStrings(await fs.readFile(path.join(destination, filename), 'utf8'));
  await composeKeyboardHostFiles({ project, repositoryRoot });
  const hostLocalizations = await mergeKeyboardHostLocalizations({ project, report, repositoryRoot });
  return { hostLocalizations, keyboard: { schemaVersion: 1, target: KEYBOARD_TARGET, bundleId: KEYBOARD_BUNDLE_ID,
    resources: sorted({ ...resources, 'PrivacyInfo.xcprivacy': sha256(privacy) }), localizations,
    provenance: data.provenance, sourceFingerprint: await fingerprint(source) } };
}
