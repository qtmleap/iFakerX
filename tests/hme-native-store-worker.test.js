import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { assembleHostSource } from '../scripts/release/release.mjs';
import { composeHmeHostSource } from '../experimental/hme/build.ts';
import { repositoryRoot } from './helpers/native-sources.js';

// The composed app source is the only one that holds both settings models.
test('both settings models keep file work off the main thread and in order', { skip: process.platform !== 'darwin', timeout: 60000 }, async context => {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ifakerx-store-worker-')));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const config = JSON.parse(fs.readFileSync(path.join(repositoryRoot, 'release/config.json'), 'utf8'));
  const standardSource = await assembleHostSource({ repositoryRoot, config, target: 'app' });
  const host = path.join(directory, 'Host.swift'), main = path.join(directory, 'main.swift'), binary = path.join(directory, 'tests');
  fs.writeFileSync(host, await composeHmeHostSource({ repositoryRoot, standardSource, target: 'app', config, artifactFlavor: 'debug-hme' }));
  fs.copyFileSync(path.join(repositoryRoot, 'scripts/test-native-store-worker.swift'), main);
  const compile = spawnSync('xcrun', ['swiftc', '-D', 'DEBUG', '-D', 'IFAKERX_HME_EXPERIMENT', host, main, '-o', binary], { encoding: 'utf8', timeout: 45000 });
  assert.equal(compile.status, 0, compile.stderr);
  const result = spawnSync(binary, [directory], { encoding: 'utf8', timeout: 30000 });
  assert.equal(result.status, 0, result.stderr || `signal ${result.signal}`);
  assert.match(result.stdout, /Native store worker checks passed/);
});
