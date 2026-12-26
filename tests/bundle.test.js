import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { buildContentScript } from '../extension/build.ts';

const root = new URL('../extension/', import.meta.url);

test('committed content.js is in sync with the builder', () => {
  assert.equal(fs.readFileSync(new URL('content.js', root), 'utf8'), buildContentScript());
});

test('legacy injection is inert and exposes no unguarded analyzer', () => {
  const source = fs.readFileSync(new URL('content.js', root), 'utf8');
  assert.doesNotMatch(source, /^\s*(export|import)\s/m);
  const dom = new JSDOM('<form><input autocomplete=username><input type=password autocomplete=new-password></form>',
    { url: 'http://localhost:9/', runScripts: 'outside-only' });
  try {
    dom.window.eval(source);
    dom.window.eval(source);
    assert.equal(dom.window.__iFakerXAnalyzer, undefined);
    assert.equal(dom.window.document.querySelector('input').value, '');
  } finally { dom.window.close(); }
});

test('manifest: minimal permissions, loopback hosts only, no remote/inline code', () => {
  const manifest = JSON.parse(fs.readFileSync(new URL('manifest.json', root), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual([...manifest.permissions].sort(), ['activeTab', 'scripting', 'storage']);
  assert.deepEqual([...manifest.host_permissions].sort(), ['http://127.0.0.1/*', 'http://localhost/*']);
  assert.deepEqual(manifest.background, { scripts: ['background-entry.js'], persistent: false });
  assert.deepEqual(manifest.content_scripts, [{ matches: ['http://localhost/*', 'http://127.0.0.1/*'], js: ['inline.js'], run_at: 'document_start', all_frames: false }]);
  assert.equal(manifest.web_accessible_resources, undefined);
  assert.deepEqual(manifest.options_ui, { page: 'options.html' });
  assert.match(manifest.content_security_policy.extension_pages, /script-src 'self'/);
  const html = fs.readFileSync(new URL('popup.html', root), 'utf8');
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/);
  assert.doesNotMatch(html, /\son\w+=/);
  for (const filename of ['src/popup.ts', 'src/generator.ts', 'src/analyzer.ts', 'src/analyzer-patterns.ts']) {
    const source = fs.readFileSync(new URL(filename, root), 'utf8');
    assert.doesNotMatch(source, /localStorage|sessionStorage|storage\.|clipboard|fetch\(|XMLHttpRequest|console\./, filename);
  }
});
