import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { hostSourceFiles } from './helpers/native-sources.js';

test('native core exposes the real shared defaults and denies an unavailable group', { skip: process.platform !== 'darwin', timeout: 60000 }, () => {
  const sources = hostSourceFiles('policy');
  for (const source of sources) assert.ok(fs.existsSync(source), `shared native policy implementation is missing: ${source}`);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ifakerx-core-contract-'));
  try {
    const main = path.join(directory, 'main.swift');
    fs.writeFileSync(main, 'import Foundation\nlet policy = NativePolicy.defaults\nassert(policy.version == 3 && policy.scopeConfirmed && policy.excludedOrigins.isEmpty && policy.siteOverrides.isEmpty)\nlet store = NativePolicyStore(directory: nil)\ndo { _ = try store.readSnapshot(); fatalError("unavailable store allowed") } catch let failure as NativePolicyError { assert(failure.code == "native-unavailable") }\nprint("Core contract passed")\n');
    const executable = path.join(directory, 'test-core');
    const compiled = spawnSync('xcrun', ['swiftc', ...sources, main, '-o', executable], { encoding: 'utf8', timeout: 45000 });
    assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr);
    const result = spawnSync(executable, [], { encoding: 'utf8', timeout: 10000 });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /Core contract passed/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
