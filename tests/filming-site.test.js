import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { scanDocument, fillScanned } from '../extension/src/analyzer.ts';

async function page() {
  const html = await readFile(new URL('../probe/filming/index.html', import.meta.url), 'utf8');
  const script = await readFile(new URL('../probe/filming/demo.js', import.meta.url), 'utf8');
  const dom = new JSDOM(html, { url: 'http://127.0.0.1:8789/', runScripts: 'outside-only' });
  dom.window.eval(script);
  return dom;
}

test('filming signup starts blank, with one real form and 47 prefectures', async context => {
  const dom = await page();
  context.after(() => dom.window.close());
  const document = dom.window.document;
  assert.equal(document.querySelectorAll('form').length, 1);
  for (const control of document.querySelectorAll('input, select')) assert.equal(control.value, '');
  const prefectures = document.querySelector('[autocomplete="address-level1"]');
  assert.equal(prefectures.options.length, 48);
  assert.equal(new Set([...prefectures.options].map(option => option.value)).size, 48);
  assert.match(document.body.textContent, /撮影用デモ/);
  assert.match(document.body.textContent, /架空/);
});

test('actual iFakerX analyzer recognizes and fills the coherent signup fields', async context => {
  const dom = await page();
  context.after(() => dom.window.close());
  const document = dom.window.document;
  const scan = scanDocument(document);
  assert.equal(scan.ok, true);
  assert.deepEqual(scan.fields.map(field => field.role).sort(), ['city', 'fullName', 'newPassword', 'postal', 'prefecture', 'town', 'username']);
  const values = { fullName: '山田 太郎', postalCode: '1000001', prefecture: '東京都', city: '千代田区', town: '千代田', username: 'reader-abc123', password: 'Aa9!'.repeat(8) };
  assert.equal(fillScanned(document, values, { fillPassword: true }).ok, true);
  for (const [token, expected] of Object.entries({ name: values.fullName, 'postal-code': values.postalCode, 'address-level1': values.prefecture, 'address-level2': values.city, 'address-line1': values.town, username: values.username, 'new-password': values.password })) {
    assert.equal(document.querySelector(`[autocomplete="${token}"]`).value, expected, token);
  }
});

test('submission is cancelled, stays local, and reset returns the blank form', async context => {
  const dom = await page();
  context.after(() => dom.window.close());
  const document = dom.window.document;
  document.querySelector('[autocomplete="name"]').value = '撮影 テスト';
  const event = new dom.window.Event('submit', { bubbles: true, cancelable: true });
  assert.equal(document.querySelector('form').dispatchEvent(event), false);
  assert.equal(event.defaultPrevented, true);
  assert.match(document.querySelector('[role="status"]').textContent, /送信/);
  document.querySelector('button[type="reset"]').click();
  for (const control of document.querySelectorAll('input, select')) assert.equal(control.value, '');
  assert.equal(dom.window.localStorage.length, 0);
  assert.equal(dom.window.sessionStorage.length, 0);
});

test('CSP blocks network submission and the page has no remote assets or fake filling', async context => {
  const dom = await page();
  context.after(() => dom.window.close());
  const document = dom.window.document;
  const policy = document.querySelector('meta[http-equiv="Content-Security-Policy"]').content;
  assert.match(policy, /form-action 'none'/);
  assert.match(policy, /connect-src 'none'/);
  assert.equal(document.querySelectorAll('[src^="http"], [href^="http"], iframe').length, 0);
  const script = await readFile(new URL('../probe/filming/demo.js', import.meta.url), 'utf8');
  assert.doesNotMatch(script, /fetch\s*\(|XMLHttpRequest|sendBeacon|FormData|localStorage|sessionStorage|\.value\s*=|confirm\s*\(/);
});
