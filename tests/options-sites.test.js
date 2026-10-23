import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { catalogs } from './fixtures/locales.js';
import { JSDOM } from 'jsdom';
import { optionsModule, optionPath, override, settings, openOptions } from './helpers/options.js';

test('stale editors reject concurrent changes, keep the newer settings and show no success label', async context => {
  const page = await openOptions(context, { state: 'ok', settings: settings({ siteOverrides: [override()] }) });
  page.byId('site-list').querySelector('[data-action="edit"]').click();
  page.byId('fill-password').checked = true;
  page.backend.settings = settings({ siteOverrides: [override(), override({ origin: 'https://new.example' })] });
  page.backend.revision += 1;
  const newer = structuredClone(page.backend.settings);
  await page.submit();
  assert.deepEqual(page.backend.settings, newer);
  assert.equal(page.commands.length, 0);
  assert.equal(page.byId('status').dataset.error, 'true');
  assert.match(page.byId('status').textContent, /変更|再読込/);
  assert.doesNotMatch(page.byId('status').textContent, /保存済み/);
  page.byId('site-list').querySelector('[data-action="remove"]').click();
  await page.settle();
  assert.deepEqual(page.backend.settings.siteOverrides.map(entry => entry.origin), ['https://new.example']);
});

test('no control can turn the exclusion policy into a positive allowlist or disable it', async context => {
  const page = await openOptions(context);
  assert.equal(page.byId('allowlist-only'), null);
  assert.equal(page.byId('enabled'), null);
  assert.equal(page.commands.length, 0);
  assert.deepEqual([...page.document.querySelectorAll('button')].map(button => button.textContent).filter(text => /許可リスト|無効にする/.test(text)), []);
});

test('editing a removed override and duplicate origin changes report errors without extra writes', async (context) => {
  const page = await openOptions(context, { state: 'ok', settings: settings({ siteOverrides: [override(), override({ origin: 'https://other.example' })] }) });
  page.byId('site-list').querySelector('[data-action="edit"]').click();
  page.byId('origin').value = 'https://other.example/path';
  await page.submit();
  assert.equal(page.commands.length, 0);
  assert.equal(page.byId('status').dataset.error, 'true');
  page.byId('origin').value = 'http://localhost:8787';
  page.backend.settings = settings({ siteOverrides: [override({ origin: 'https://other.example' })] });
  page.backend.revision += 1;
  await page.submit();
  assert.equal(page.commands.filter(command => command.type === 'override-set').length, 0);
  assert.deepEqual(page.backend.settings.siteOverrides.map(entry => entry.origin), ['https://other.example']);
  assert.match(page.byId('status').textContent, /変更|再読込/);
});

test('invalid settings show a stopped error, disable edits and recover only through explicit reset to defaults', async (context) => {
  const page = await openOptions(context, { state: 'invalid', settings: null });
  assert.equal(page.byId('save-site').disabled, true);
  assert.equal(page.byId('site-fields').disabled, true);
  assert.equal(page.byId('exclude-fields').disabled, true);
  assert.equal(page.byId('status').dataset.error, 'true');
  assert.match(page.byId('status').textContent, /不正.*停止/);
  assert.equal(page.byId('empty-exclusions').hidden, true);
  assert.equal(page.byId('exclusions-unavailable').hidden, false);
  assert.match(page.byId('exclusions-unavailable').textContent, /すべてのサイトで停止/);
  assert.equal(page.commands.length, 0);
  page.byId('reset-settings').click();
  await page.settle();
  assert.deepEqual(page.backend.settings, settings());
  assert.equal(page.byId('save-site').disabled, false, 'reset defaults are immediately editable');
  assert.equal(page.byId('site-list').children.length, 0);
});

test('unreadable storage is reported as stopped, never as an empty active whitelist, and cannot save', async (context) => {
  const page = await openOptions(context, { state: 'unreadable', settings: null });
  assert.equal(page.byId('save-site').disabled, true);
  assert.equal(page.byId('add-exclusion').disabled, true);
  assert.match(page.byId('status').textContent, /読み込めません.*停止/);
  assert.equal(page.byId('empty-exclusions').hidden, true);
  assert.equal(page.byId('exclude-count').textContent, '');
  assert.equal(page.byId('reset-settings').disabled, false);
});

test('rejected saves stay visible and never claim success', async (context) => {
  const page = await openOptions(context, { state: 'ok', settings: settings() }, { saveFailure: true });
  page.byId('origin').value = 'http://localhost:8787';
  await page.submit();
  assert.equal(page.byId('status').dataset.error, 'true');
  assert.match(page.byId('status').textContent, /保存できません/);
  assert.doesNotMatch(page.byId('status').textContent, /保存済み|保存しました/);
  assert.deepEqual(page.backend.settings.siteOverrides, []);
  await page.exclude('https://example.com');
  assert.match(page.byId('status').textContent, /保存できません/);
  assert.deepEqual(page.backend.settings.excludedOrigins, []);
});

test('options prevents a 101st override and 101st exclusion and can still edit at the limit', async (context) => {
  const overrides = Array.from({ length: 100 }, (_, index) => override({ origin: `https://site${index}.example` }));
  const excluded = Array.from({ length: 100 }, (_, index) => `https://blocked${index}.example`);
  const page = await openOptions(context, { state: 'ok', settings: settings({ siteOverrides: overrides, excludedOrigins: excluded }) });
  page.byId('origin').value = 'https://overflow.example';
  await page.submit();
  await page.exclude('https://overflow.example');
  assert.equal(page.commands.length, 0);
  assert.match(page.byId('status').textContent, /100/);
  page.byId('site-list').querySelector('[data-action="edit"]').click();
  page.byId('fill-tel').checked = true;
  await page.submit();
  assert.equal(page.backend.settings.siteOverrides.length, 100);
  assert.equal(page.backend.settings.siteOverrides.find(entry => entry.origin === 'https://site0.example').fillTel, true);
});

test('name preset editor saves and reloads each selection with a names-only disclosure', async (context) => {
  const page = await openOptions(context);
  const picker = page.byId('name-style');
  assert.ok(picker, 'name preset picker must exist');
  assert.deepEqual([...picker.options].map((option) => [option.value, option.textContent]), [
    ['any', '指定なし'], ['male', '男性名'], ['female', '女性名'], ['neutral', '中性的'],
  ]);
  assert.equal(picker.value, 'any');
  const disclosure = page.byId(picker.getAttribute('aria-describedby')).textContent;
  assert.match(disclosure, /架空.*名前/);
  assert.match(disclosure, /性別.*推定.*しません/);
  for (const nameStyle of ['male', 'female', 'neutral', 'any']) {
    page.byId('origin').value = 'http://localhost:8787';
    picker.value = nameStyle;
    await page.submit();
    assert.deepEqual(page.backend.settings.siteOverrides, [override({ nameStyle })]);
    assert.match(page.byId('site-list').textContent, new RegExp(picker.querySelector(`[value="${nameStyle}"]`).textContent));
    page.byId('site-list').querySelector('[data-action="edit"]').click();
    assert.equal(picker.value, nameStyle);
  }
});

test('legacy presence never produces editable carried-over overrides or exclusions', async context => {
  const page = await openOptions(context, { state: 'absent', settings: settings(), legacyPresent: true });
  assert.equal(page.byId('legacy-note').hidden, false);
  assert.equal(page.byId('site-list').children.length, 0);
  assert.equal(page.byId('exclude-list').children.length, 0);
  assert.equal(page.byId('auto-approved').checked, false);
  assert.equal(page.byId('fill-password').checked, false);
  assert.equal(page.byId('fill-tel').checked, false);
  assert.equal(page.byId('name-style').value, 'any');
});

test('untrusted events cannot edit the whitelist or reset', async context => {
  const page = await openOptions(context, { state: 'ok', settings: settings({ excludedOrigins: ['https://example.com'] }) });
  const dom = new JSDOM(fs.readFileSync(optionPath, 'utf8'));
  context.after(() => dom.window.close());
  const untrusted = await optionsModule.initializeOptions({ language: 'ja', catalogs, document: dom.window.document, browser: { runtime: { sendMessage: async message => {
    page.messages.push(message);
    return message.type === 'ui-state' ? { ok: true, revision: 'revision:1', state: 'ok', settings: settings({ excludedOrigins: ['https://example.com'] }), legacyPresent: false, stops: [] } : { ok: true, saved: true };
  } } } });
  assert.ok(untrusted.reload);
  const before = page.messages.length;
  dom.window.document.getElementById('reset-settings').click();
  dom.window.document.getElementById('exclude-list').querySelector('button').click();
  dom.window.document.getElementById('exclude-origin').value = 'https://other.example';
  dom.window.document.getElementById('exclude-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(page.messages.slice(before).filter(message => message.type === 'ui-change').length, 0);
});

test('invalid stored name style arrives as invalid state and stops editing until reset', async (context) => {
  const page = await openOptions(context, { state: 'invalid', settings: null });
  assert.equal(page.byId('save-site').disabled, true);
  assert.equal(page.byId('site-fields').disabled, true);
  assert.match(page.byId('status').textContent, /不正|読み込め/);
  assert.equal(page.commands.length, 0);
});
