import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { createLanExtension } from './lan-extension.mjs';

test('generated LAN extension permits only the selected private host and port', async context => {
  const temporary = await mkdtemp(join(tmpdir(), 'ifakerx-lan-extension-'));
  context.after(() => rm(temporary, { recursive: true, force: true }));
  const outputDirectory = join(temporary, 'extension');
  await createLanExtension({ address: '192.168.1.115', port: 8770, outputDirectory, assignedAddresses: ['192.168.1.115'] });
  const manifest = JSON.parse(await readFile(join(outputDirectory, 'manifest.json'), 'utf8'));
  assert.ok(manifest.host_permissions.includes('http://192.168.1.115/*'));
  assert.deepEqual(manifest.content_scripts, [{ matches: ['http://localhost/*', 'http://127.0.0.1/*', 'http://192.168.1.115/*'], js: ['inline.js'], run_at: 'document_start', all_frames: false }]);
  assert.equal(manifest.web_accessible_resources, undefined);
  const inline = await readFile(join(outputDirectory, 'inline.js'), 'utf8');
  for (const [url, readsExpected] of [['http://192.168.1.115:8770/signup', 1], ['http://192.168.1.115:8771/signup', 0]]) {
    let reads = 0;
    const page = new JSDOM('<form></form>', { url, runScripts: 'outside-only', pretendToBeVisual: true });
    page.window.browser = { runtime: { connect() { reads += 1; throw new Error('denied'); } } };
    try {
      page.window.eval(inline);
      await new Promise(resolve => setTimeout(resolve, 10));
      assert.equal(reads, readsExpected, url);
    } finally { page.window.close(); }
  }
  for (const filename of ['inline.js', 'background-entry.js', 'options.js']) {
    assert.match(await readFile(join(outputDirectory, filename), 'utf8'), /http:\/\/192\.168\.1\.115:8770/, filename);
  }
  const { isProfileLocation } = await import(pathToFileURL(join(outputDirectory, 'src/location-profile.ts')).href);
  for (const [url, expected] of [
    ['http://192.168.1.115:8770/signup', true],
    ['http://192.168.1.115:8771/signup', false],
    ['http://192.168.1.116:8770/signup', false],
    ['http://192.168.1.115.evil:8770/signup', false],
    ['https://192.168.1.115:8770/signup', false],
  ]) {
    assert.equal(isProfileLocation(new URL(url)), expected, url);
  }
  const original = JSON.parse(await readFile(new URL('../extension/manifest.json', import.meta.url), 'utf8'));
  assert.deepEqual(original.host_permissions, ['http://localhost/*', 'http://127.0.0.1/*']);
});
