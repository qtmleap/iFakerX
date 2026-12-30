import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assembleHostSource } from '../scripts/release/release.mjs';

test('native editor model persists shared changes and rejects stale edits without a fallback', { skip: process.platform !== 'darwin', timeout: 60000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ifakerx-native-model-'));
  try {
    const repositoryRoot = fileURLToPath(new URL('../', import.meta.url));
    fs.writeFileSync(path.join(directory, 'Host.swift'), await assembleHostSource({ repositoryRoot, target: 'app' }));
    fs.copyFileSync(path.join(repositoryRoot, 'scripts/test-native-settings-model.swift'), path.join(directory, 'main.swift'));
    fs.copyFileSync(path.join(repositoryRoot, 'scripts/test-native-settings-migration.swift'), path.join(directory, 'Migration.swift'));
    const binary = path.join(directory, 'test-model');
    const compile = spawnSync('xcrun', ['swiftc', path.join(directory, 'Host.swift'), path.join(directory, 'Migration.swift'), path.join(directory, 'main.swift'), '-o', binary], { encoding: 'utf8', timeout: 45000 });
    assert.equal(compile.status, 0, `${compile.stdout}\n${compile.stderr}`);
    const result = spawnSync(binary, [], { encoding: 'utf8', timeout: 10000 });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /Native settings model passed/);
    assert.match(result.stdout, /Native settings input errors passed/);
    assert.match(result.stdout, /Native settings origin approval passed/);
    assert.match(result.stdout, /Native settings host-first migration passed/);
    assert.match(result.stdout, /Native settings save failure during reload passed/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
