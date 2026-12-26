import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { stageRelease, validateExtension } from '../scripts/release/release.mjs';

test('HTTPS product stages exact permission-scoped bootstrap and rejects debug substitution', async context => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'ifakerx-https-release-'));
  context.after(() => fs.rm(temporary, { recursive: true, force: true }));
  const repositoryRoot = path.resolve(import.meta.dirname, '..');
  const outputDir = path.join(temporary, 'staged');
  const report = await stageRelease({ repositoryRoot, outputDir });
  const extensionDir = path.join(outputDir, 'extension');
  const manifest = JSON.parse(await fs.readFile(path.join(extensionDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.optional_host_permissions, undefined);
  assert.deepEqual(manifest.host_permissions, ['https://*/*']);
  assert.deepEqual(manifest.permissions, ['scripting', 'storage', 'nativeMessaging']);
  assert.deepEqual(manifest.content_scripts, [{ matches: ['https://*/*'], js: ['inline.js'], run_at: 'document_start', all_frames: false }]);
  assert.equal(manifest.web_accessible_resources, undefined);
  assert.deepEqual(manifest.background, { scripts: ['background-entry.js'], persistent: false });
  assert.equal(report.config.scope, 'permission-scoped-https');
  assert.equal(report.config.bundleId, 'jp.qleap.ifakerx');
  assert.equal(report.config.minimumOS, '16.4');
  // The location profile is bundled into the scripts, never staged as its own module.
  await assert.rejects(fs.access(path.join(extensionDir, 'location-profile.js')));
  for (const filename of ['inline.js', 'background-entry.js', 'popup.js', 'options.js']) {
    const source = await fs.readFile(path.join(extensionDir, filename), 'utf8');
    assert.doesNotMatch(source, /debug-local|debug-lan|http:\/\/localhost|127\.0\.0\.1/);
  }
  await fs.copyFile(path.join(repositoryRoot, 'extension/inline.js'), path.join(extensionDir, 'inline.js'));
  await assert.rejects(validateExtension({ extensionDir, sourceDir: path.join(repositoryRoot, 'extension'), config: report.config }), /bundle|resource/i);
});
