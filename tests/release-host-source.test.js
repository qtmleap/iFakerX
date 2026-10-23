import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { validatePng } from '../scripts/release/preflight.mjs';
import { release, config, write, fixture, projectTemplate, repository } from './helpers/release-fixtures.js';
import { HOST_SOURCE_TARGETS, HOST_SWIFT_FILES, hostSourcePaths } from '../scripts/release/host-sources.mjs';
import { HOST_FILES } from '../scripts/release/preflight.mjs';

test('native settings project gives both targets the exact shared group entitlement source', () => {
  const project = release.patchProject(projectTemplate(), config);
  assert.equal((project.match(/CODE_SIGN_ENTITLEMENTS = "iFakerXBeta\/App.entitlements";/g) || []).length, 2);
  assert.equal((project.match(/CODE_SIGN_ENTITLEMENTS = "iFakerXBeta Extension\/Extension.entitlements";/g) || []).length, 2);
  assert.match(project, /Localizable\.strings in Resources/);
  assert.match(project, /isa = PBXVariantGroup;/);
  assert.match(project, /en\.lproj\/Localizable\.strings/);
  assert.match(project, /ja\.lproj\/Localizable\.strings/);
});

test('prepared host source is deterministically shared by app and native bridge', async (context) => {
  const root = await fixture(context);
  await write(path.join(root, 'release/host/Policy/NativePolicyCore.swift'), 'struct SharedPolicy {}\nlet sharedGroup = "__APP_GROUP_IDENTIFIER__"\n');
  await write(path.join(root, 'release/host/Settings/NativeSettingsModel.swift'), 'struct SharedViews {}\n');
  assert.equal(typeof release.assembleHostSource, 'function');
  const app = await release.assembleHostSource({ repositoryRoot: root, config, target: 'app' });
  const bridge = await release.assembleHostSource({ repositoryRoot: root, config, target: 'extension' });
  assert.match(app, /SharedPolicy[\s\S]*SharedViews[\s\S]*extensionBundleIdentifier/);
  assert.match(bridge, /SharedPolicy[\s\S]*SafariWebExtensionHandler/);
  assert.doesNotMatch(bridge, /SharedViews/);
  assert.match(app, /group\.jp\.ifakerx\.probe/);
  assert.doesNotMatch(app, /__[A-Z_]+__/);
});

test('host assembly reads every manifest input and refuses a missing one', async (context) => {
  const root = await fixture(context);
  for (const target of ['app', 'extension']) {
    const sources = hostSourcePaths(root, target);
    assert.equal(sources.length, HOST_SOURCE_TARGETS[target].length);
    const missing = sources.at(-1);
    const bytes = await fs.readFile(missing);
    await fs.rm(missing);
    await assert.rejects(release.assembleHostSource({ repositoryRoot: root, config, target }), /ENOENT/);
    await write(missing, bytes);
  }
  await assert.rejects(release.assembleHostSource({ repositoryRoot: root, config, target: 'other' }), /Invalid native source target/);
});

test('host source manifest lists only real files and preflight checks the same list', async () => {
  for (const filename of HOST_SWIFT_FILES) await fs.access(path.join(repository, 'release/host', filename));
  const names = await fs.readdir(path.join(repository, 'release/host'), { recursive: true });
  const actual = names.filter((name) => name.endsWith('.swift')).sort();
  assert.deepEqual(actual, [...HOST_SWIFT_FILES], 'every maintained Swift host file is listed in the manifest');
  for (const filename of HOST_SWIFT_FILES) assert.ok(HOST_FILES.includes(filename), filename);
});
