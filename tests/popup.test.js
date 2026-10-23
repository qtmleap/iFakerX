import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';

const html = fs.readFileSync(new URL('../extension/popup.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../extension/popup.css', import.meta.url), 'utf8');
let loadCount = 0;

async function openPopup(context, options = {}) {
  const manifest = Object.hasOwn(options, 'manifest') ? options.manifest : { version: '2.7.4' };
  const dom = new JSDOM(html, { url: 'safari-web-extension://unit/popup.html' });
  Object.defineProperty(dom.window.navigator, 'language', { value: options.language ?? 'en' });
  const accesses = [];
  const runtime = new Proxy({
    getManifest() {
      accesses.push('runtime.getManifest');
      if (options.throws) throw new Error('manifest unavailable');
      return manifest;
    },
  }, {
    get(target, property) {
      if (property in target) return target[property];
      accesses.push(`runtime.${String(property)}`);
      return () => Promise.resolve(undefined);
    },
  });
  const browser = new Proxy({ runtime }, {
    get(target, property) {
      if (property in target) return target[property];
      accesses.push(String(property));
      return {};
    },
  });
  const replacements = {
    document: dom.window.document,
    browser: options.unavailable ? undefined : browser,
    fetch: () => { accesses.push('fetch'); return Promise.reject(new Error('network forbidden')); },
  };
  const saved = Object.fromEntries(Object.keys(replacements).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(replacements)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  context.after(() => {
    dom.window.close();
    for (const [key, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  await import(`../extension/popup.js?test=${++loadCount}`);
  await new Promise(resolve => setTimeout(resolve, 0));
  return { document: dom.window.document, accesses };
}

test('popup shows only the app name and installed manifest version without controls', async context => {
  const { document } = await openPopup(context);
  assert.equal(document.title, 'iFakerX');
  assert.equal(document.querySelector('h1').textContent, 'iFakerX');
  assert.equal(document.getElementById('version').textContent, 'v2.7.4');
  assert.equal(document.querySelectorAll('button, input, select, textarea, a, form, [tabindex], [role="button"]').length, 0);
  assert.equal(document.querySelector('main').textContent.replace(/\s+/g, ' ').trim(), 'iFakerX v2.7.4');
  assert.equal(document.querySelector('img'), null);
});

test('opening the popup reads only the manifest and has no page, authorization, storage or network access', async context => {
  const { accesses } = await openPopup(context);
  assert.deepEqual(accesses, ['runtime.getManifest']);
});

test('popup reads a changed packaged version dynamically', async context => {
  const { document } = await openPopup(context, { manifest: { version: '9.10.11.12' } });
  assert.equal(document.getElementById('version').textContent, 'v9.10.11.12');
});

for (const [name, options] of [
  ['missing manifest', { manifest: undefined }],
  ['null manifest', { manifest: null }],
  ['missing version', { manifest: {} }],
  ['empty version', { manifest: { version: '' } }],
  ['non-string version', { manifest: { version: 2 } }],
  ['malformed version', { manifest: { version: 'not a version' } }],
  ['manifest exception', { throws: true }],
  ['unavailable browser API', { unavailable: true }],
]) {
  test(`popup keeps the app name with a neutral fallback for ${name}`, async context => {
    const { document } = await openPopup(context, options);
    assert.equal(document.querySelector('h1').textContent, 'iFakerX');
    assert.equal(document.getElementById('version').textContent, '—');
  });
}

test('manifest strings cannot inject markup into the information panel', async context => {
  const { document } = await openPopup(context, { manifest: { version: '<img src=x onerror=alert(1)>' } });
  assert.equal(document.querySelector('img'), null);
  assert.equal(document.getElementById('version').textContent, '—');
});

for (const language of ['ja-JP', 'en-US']) {
  test(`popup information needs no translated label for ${language}`, async context => {
    const { document, accesses } = await openPopup(context, { language });
    assert.equal(document.querySelector('main').textContent.replace(/\s+/g, ' ').trim(), 'iFakerX v2.7.4');
    assert.deepEqual(accesses, ['runtime.getManifest']);
  });
}

test('popup stylesheet supports system light and dark appearances', () => {
  assert.match(css, /color-scheme:\s*light dark/);
  assert.match(css, /@media\s*\(prefers-color-scheme:\s*dark\)/);
});
