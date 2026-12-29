import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { hostSourceFiles } from './helpers/native-sources.js';
import { HME_DEFINES, HME_SOURCES } from './helpers/hme-native-harness.js';

test('native HME persists independent settings and one-shot journal across processes', { skip: process.platform !== 'darwin', timeout: 60000 }, () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ifakerx-hme-native-'));
  try {
    fs.copyFileSync(new URL('../scripts/test-native-hme.swift', import.meta.url), path.join(directory, 'main.swift'));
    const sources = [...hostSourceFiles('policy'), ...HME_SOURCES.map(file => new URL(`../experimental/hme/native/${file}`, import.meta.url).pathname)];
    const binary = path.join(directory, 'tests');
    const compile = spawnSync('xcrun', ['swiftc', ...HME_DEFINES, ...sources, path.join(directory, 'main.swift'), '-o', binary], { encoding: 'utf8', timeout: 45000 });
    assert.equal(compile.status, 0, compile.stderr);
    const result = spawnSync(binary, [], { encoding: 'utf8', timeout: 10000 });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Native HME checks passed/);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
