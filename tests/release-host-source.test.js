import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { release, write, fixture, repository } from './helpers/release-fixtures.js';
import { PROJECT_TEXT } from './helpers/checked-in-project.js';
import { readProjectTargets } from '../scripts/release/checked-in-project.mjs';
import { parseProjectFile } from '../scripts/release/plist.mjs';
import { HOST_SOURCE_TARGETS, HOST_SWIFT_FILES, HME_SOURCE_TARGETS, SCAFFOLD_SWIFT_FILES, STANDALONE_APP_SOURCES, hostSourcePaths } from '../scripts/release/host-sources.mjs';
import { HOST_FILES } from '../scripts/release/preflight.mjs';

/** The repository path of every file in each build phase, and the package products, by target. */
function readPhases(source) {
  const { objects } = parseProjectFile(source);
  const parents = new Map(Object.entries(objects).flatMap(([id, object]) => (object.children ?? []).map(child => [child, id])));
  const locate = id => id === undefined ? [] : [...locate(parents.get(id)), ...(objects[id].path ? [objects[id].path] : [])];
  const files = id => objects[id].children ? objects[id].children.flatMap(files) : [locate(id).join('/')];
  return Object.fromEntries(Object.values(objects).filter(object => object.isa === 'PBXNativeTarget').map(target => {
    const phases = target.buildPhases.map(id => objects[id]);
    const of = isa => phases.filter(phase => phase.isa === isa);
    return [target.name, { sources: of('PBXSourcesBuildPhase').flatMap(phase => phase.files.flatMap(id => files(objects[id].fileRef))).sort(),
      resources: of('PBXResourcesBuildPhase').flatMap(phase => phase.files.flatMap(id => files(objects[id].fileRef))).sort(),
      scripts: Object.fromEntries(of('PBXShellScriptBuildPhase').map(phase => [phase.name, phase.shellScript])),
      packages: (target.packageProductDependencies ?? []).map(id => objects[id].productName).sort() }];
  }));
}

test('the project compiles exactly the files of the shared manifest into each target', async () => {
  const phases = readPhases(await fs.readFile(path.join(repository, PROJECT_TEXT), 'utf8'));
  const host = names => names.map(name => `release/host/${name}`), hme = names => names.map(name => `experimental/hme/native/${name}`);
  assert.deepEqual(phases.iFakerX.sources, [...SCAFFOLD_SWIFT_FILES, ...host([...HOST_SOURCE_TARGETS.app, ...STANDALONE_APP_SOURCES]), ...hme(HME_SOURCE_TARGETS.app)].sort());
  assert.deepEqual(phases['iFakerX Extension'].sources, [...host(HOST_SOURCE_TARGETS.extension), ...hme(HME_SOURCE_TARGETS.extension)].sort());
  const uiTests = (await fs.readdir(path.join(repository, 'scripts/native-host-ui'))).filter(name => name.endsWith('.swift')).map(name => `scripts/native-host-ui/${name}`).sort();
  assert.deepEqual(phases.iFakerXUITests.sources, uiTests);
  assert.deepEqual(phases.iFakerX.packages, ['QuantumLeapAppInfo', 'QuantumLeapUI']);
  assert.deepEqual(phases['iFakerX Extension'].packages, [], 'the extension links no package');
});

test('the project gives both targets the exact shared group entitlement source and their resources', async () => {
  const source = await fs.readFile(path.join(repository, PROJECT_TEXT), 'utf8');
  const targets = readProjectTargets(source), phases = readPhases(source);
  for (const [name, entitlements] of [['iFakerX', 'release/host/App.entitlements'], ['iFakerX Extension', 'release/host/Extension.entitlements']]) {
    for (const settings of Object.values(targets[name].configurations)) assert.equal(settings.CODE_SIGN_ENTITLEMENTS, entitlements);
    assert.match(await fs.readFile(path.join(repository, entitlements), 'utf8'), /<array><string>group\.jp\.qleap\.ifakerx<\/string><\/array>/);
  }
  assert.deepEqual(phases.iFakerX.resources, ['iFakerX/App/Assets.xcassets', 'release/PrivacyInfo.xcprivacy', 'release/host/en.lproj/Localizable.strings', 'release/host/ja.lproj/Localizable.strings']);
  // Everything else in the extension comes from the staging script, which holds it to a fixed list.
  assert.deepEqual(phases['iFakerX Extension'].resources, ['release/PrivacyInfo.xcprivacy']);
  assert.deepEqual(Object.keys(phases['iFakerX Extension'].scripts), ['Stage & Copy Extension Resources']);
  assert.match(phases.iFakerX.scripts['Copy Flavor Localizations'], /= standard \]; then\s*rm -f "\$table"\s*else/, 'a standard app never keeps the HME strings');
});

test('host source is deterministically shared by app and native bridge and refuses placeholders', async (context) => {
  const root = await fixture(context);
  const app = await release.assembleHostSource({ repositoryRoot: root, target: 'app' });
  const bridge = await release.assembleHostSource({ repositoryRoot: root, target: 'extension' });
  assert.match(app, /SharedPolicy[\s\S]*SharedViews[\s\S]*ViewController/);
  assert.match(bridge, /SharedPolicy[\s\S]*SafariWebExtensionHandler/);
  assert.doesNotMatch(bridge, /SharedViews/);
  assert.equal(await release.assembleHostSource({ repositoryRoot: root, target: 'app' }), app);
  // Nothing fills placeholders any more, so one left behind would ship as it is.
  await write(path.join(root, 'release/host/Policy/NativePolicyCore.swift'), 'struct SharedPolicy {}\nlet sharedGroup = "__APP_GROUP_IDENTIFIER__"\n');
  for (const target of ['app', 'extension']) await assert.rejects(release.assembleHostSource({ repositoryRoot: root, target }), /Unresolved native source placeholder/);
  await assert.rejects(release.preflightRelease({ repositoryRoot: root }), /Unresolved native source placeholder: Policy\/NativePolicyCore\.swift/);
});

test('host assembly reads every manifest input and refuses a missing one', async (context) => {
  const root = await fixture(context);
  for (const target of ['app', 'extension']) {
    const sources = hostSourcePaths(root, target);
    assert.equal(sources.length, HOST_SOURCE_TARGETS[target].length);
    const missing = sources.at(-1);
    const bytes = await fs.readFile(missing);
    await fs.rm(missing);
    await assert.rejects(release.assembleHostSource({ repositoryRoot: root, target }), /ENOENT/);
    await write(missing, bytes);
  }
  await fs.rm(path.join(root, 'experimental/hme/native/HmeBridge.swift'));
  for (const target of ['app', 'extension']) {
    await release.assembleHostSource({ repositoryRoot: root, target });
    await assert.rejects(release.assembleHostSource({ repositoryRoot: root, target, artifactFlavor: 'public-hme' }), /ENOENT/);
  }
  await assert.rejects(release.assembleHostSource({ repositoryRoot: root, target: 'other' }), /Invalid native source target/);
});

test('host source manifest lists only real files and preflight checks the same list', async () => {
  for (const filename of HOST_SWIFT_FILES) await fs.access(path.join(repository, 'release/host', filename));
  const names = await fs.readdir(path.join(repository, 'release/host'), { recursive: true });
  const actual = names.filter((name) => name.endsWith('.swift')).sort();
  assert.deepEqual(actual, [...HOST_SWIFT_FILES], 'every maintained Swift host file is listed in the manifest');
  for (const filename of HOST_SWIFT_FILES) assert.ok(HOST_FILES.includes(filename), filename);
});
