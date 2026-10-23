import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

test('isolated preparation refuses a source symlink before mutating its target', async context => {
  const artifacts = path.resolve('artifacts');
  const directory = await fs.mkdtemp(path.join(artifacts, 'private-launch-guard-'));
  context.after(() => fs.rm(directory, { recursive: true, force: true }));
  const target = path.join(directory, 'target');
  await fs.mkdir(path.join(target, 'release'), { recursive: true });
  const filename = path.join(target, 'release/config.json');
  const original = JSON.stringify({ bundleId: 'jp.qleap.ifakerx', build: '12' });
  await fs.writeFile(filename, original);
  await fs.symlink(target, path.join(directory, 'source'));
  const result = spawnSync(process.execPath, ['experimental/private-launch/prepare.mjs', path.join(directory, 'source')]);
  assert.notEqual(result.status, 0);
  assert.equal(await fs.readFile(filename, 'utf8'), original);
});
