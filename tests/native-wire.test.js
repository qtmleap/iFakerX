import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { hostSourceFiles } from './helpers/native-sources.js';

test('production JS consumes real Swift native bridge success and fixed failures', { skip: process.platform !== 'darwin', timeout: 60000 }, async context => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ifakerx-native-wire-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const repository = fileURLToPath(new URL('../', import.meta.url));
  const sources = hostSourceFiles('policy');
  for (const source of sources) assert.ok(fs.existsSync(source), `The actual native policy/bridge source must exist: ${source}`);
  fs.copyFileSync(path.join(repository, 'scripts/native-policy-wire.swift'), path.join(directory, 'main.swift'));
  const binary = path.join(directory, 'native-wire');
  const compile = spawnSync('xcrun', ['swiftc', ...sources, path.join(directory, 'main.swift'), '-o', binary], { encoding: 'utf8', timeout: 45000 });
  assert.equal(compile.status, 0, `${compile.stdout}\n${compile.stderr}`);
  const { createNativeSettings } = await import('../extension/src/native-settings.ts');
  for (const [mode, state] of [['active', 'ok'], ['imported', 'ok'], ['absent', 'native-settings-absent'], ['unavailable', 'native-unavailable'], ['corrupt', 'native-invalid-settings'], ['bad-echo', 'native-invalid-settings']]) {
    const process = spawn(binary, [path.join(directory, mode), mode], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    process.stderr.on('data', data => { stderr += data; });
    const lines = createInterface({ input: process.stdout });
    const iterator = lines[Symbol.asyncIterator]();
    let observed;
    const browserApi = { runtime: { async sendNativeMessage(...args) {
      const request = args.at(-1);
      assert.equal(request.protocol, 1);
      assert.equal(request.operation, 'get-settings');
      process.stdin.write(`${JSON.stringify(request)}\n`);
      const line = await iterator.next();
      assert.equal(line.done, false, stderr);
      observed = JSON.parse(line.value);
      assert.equal(observed.protocol, request.protocol, 'Actual bridge must echo the client protocol');
      assert.equal(observed.requestId, request.requestId, 'Actual bridge must echo the client request ID');
      return mode === 'bad-echo' ? { ...observed, requestId: '00000000-0000-4000-8000-000000000000' } : observed;
    } } };
    try {
      const client = createNativeSettings({ browserApi, profile: { kind: 'permission-scoped-https' } });
      const result = await client.read();
      assert.equal(result.state, state, `${mode}: ${JSON.stringify(result)}`);
      if (state === 'ok') {
        assert.equal(observed.snapshot.migrationReceipt.kind, mode === 'imported' ? 'imported' : 'fresh');
        if (mode === 'imported') {
          assert.equal(observed.snapshot.migrationReceipt.sourceProfile, 'default');
          assert.match(observed.snapshot.migrationReceipt.candidateId, /^[0-9a-f-]{36}$/i);
          assert.match(observed.snapshot.migrationReceipt.hash, /^[0-9a-f]{64}$/i);
        }
        assert.equal(result.settings.scopeConfirmed, true);
        assert.deepEqual(result.settings.excludedOrigins, ['https://excluded.example.org']);
        assert.equal(result.settings.siteOverrides[0].origin, 'https://signup.example.org');
        assert.match(result.nativeRevision, /^[0-9a-f-]{36}$/i);
        assert.equal(result.nativeRevision, observed.snapshot.revision);
      } else {
        assert.equal(result.settings ?? null, null, 'A native failure must expose no usable policy');
        assert.equal(result.nativeRevision ?? null, null, 'A native failure must expose no usable revision');
      }
    } finally {
      process.stdin.end();
      lines.close();
      await new Promise(resolve => {
        if (process.exitCode !== null) resolve();
        else process.once('exit', resolve);
      });
      assert.equal(process.exitCode, 0, stderr);
    }
  }
});
