import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { hostSourceFiles, repositoryRoot } from './native-sources.js';

export const HME_SOURCES = ['HmeStore.swift', 'HmeSiteRules.swift', 'HmeBridge.swift', 'HmeSetupState.swift', 'HmeSettingsModel.swift',
  'HmeSiteRulesView.swift', 'HmeSettingsView.swift'];

// The sources compile to nothing without a flavor condition.
export const HME_DEFINES = ['-D', 'IFAKERX_HME_PUBLIC'];

// Compiles the HME native sources with one Swift script as main.swift and returns what it printed.
export function runHmeHarness(script) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ifakerx-hme-harness-'));
  try {
    const main = path.join(directory, 'main.swift');
    fs.copyFileSync(path.join(repositoryRoot, 'scripts', script), main);
    const sources = HME_SOURCES.map(name => path.join(repositoryRoot, 'experimental/hme/native', name));
    const binary = path.join(directory, 'tests');
    const fixtures = path.join(fs.realpathSync(directory), 'fixtures');
    fs.mkdirSync(fixtures);
    const compile = spawnSync('xcrun', ['swiftc', ...HME_DEFINES, ...hostSourceFiles('policy'), ...sources, main, '-o', binary], { encoding: 'utf8', timeout: 45000 });
    assert.equal(compile.status, 0, compile.stderr);
    const result = spawnSync(binary, [], { encoding: 'utf8', timeout: 20000, env: { ...process.env, IFAKERX_TEST_FIXTURE_ROOT: fixtures } });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
}
