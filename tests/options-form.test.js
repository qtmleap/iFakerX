import test from 'node:test';
import assert from 'node:assert/strict';
import { override, settings, openOptions } from './helpers/options.js';

test('options initializes with safe controls and saves a canonical override-only site without exclusion', async (context) => {
  const page = await openOptions(context);
  assert.equal(page.byId('allowlist-only'), null);
  assert.equal(page.byId('enabled'), null);
  assert.equal(page.byId('fill-password').checked, false);
  assert.equal(page.byId('fill-tel').checked, false);
  page.byId('origin').value = 'http://LOCALHOST:8787/signup?private=value';
  await page.submit();
  assert.deepEqual(page.backend.settings, settings({ siteOverrides: [override()] }));
  assert.equal(page.byId('site-list').children.length, 1);
  assert.match(page.byId('status').textContent, /^保存済み/);
  assert.equal(JSON.stringify(page.commands).includes('private'), false);
  assert.deepEqual(page.commands.map(command => command.type), ['override-set']);
});

test('settings separate Safari access, excluded sites and optional overrides without requiring site registration', async (context) => {
  const page = await openOptions(context);
  const headings = [...page.document.querySelectorAll('h2')].map(heading => heading.textContent);
  for (const heading of ['Safariのアクセス', '除外サイト']) assert.ok(headings.includes(heading), heading);
  assert.ok(headings.some(heading => /入力方式.*任意/.test(heading)));
  assert.doesNotMatch(page.document.body.textContent, /登録したサイトだけ|サイト登録.*必要|未登録サイトでは起動しません|許可リスト/);
  assert.match(page.byId('access-section').textContent, /Safari/);
  assert.match(page.byId('access-section').textContent, /付けたり外したりすることはありません/);
  assert.equal(page.byId('empty-exclusions').hidden, false);
  assert.equal(page.byId('exclusions-unavailable').hidden, true);
  assert.match(page.document.body.textContent, /一覧が空でも/);
  assert.doesNotMatch(page.document.body.textContent, /ホワイトリスト/);
  for (const gone of ['scope-section', 'scope-state', 'confirm-scope', 'scope-explanation']) assert.equal(page.document.getElementById(gone), null, gone);
});

test('override rows display origins as text and mark profile scope and exclusion precedence', async (context) => {
  const page = await openOptions(context, { state: 'ok', settings: settings({
    excludedOrigins: ['http://localhost:8787'],
    siteOverrides: [override(), override({ origin: 'https://outside.example' })],
  }) });
  const rows = [...page.byId('site-list').children];
  assert.equal(rows.length, 2);
  assert.match(rows[0].textContent, /除外サイトで停止中/);
  assert.match(rows[0].textContent, /実行されません/);
  assert.equal(rows[1].querySelector('[data-scope]').textContent, 'この検証版では実行対象外');
  assert.equal(page.byId('site-list').querySelector('img'), null);
  rows[1].querySelector('[data-action="edit"]').click();
  assert.equal(page.byId('origin').value, 'https://outside.example');
});

test('a hostile malformed background settings response is rejected without rendering injected elements', async context => {
  const page = await openOptions(context, { state: 'ok', settings: settings({ siteOverrides: [
    override({ origin: 'https://%3Cimg%20src=x%20onerror=alert(1)%3E.example' }),
  ] }) });
  assert.equal(page.byId('site-list').children.length, 0);
  assert.equal(page.byId('site-list').querySelector('img'), null);
  assert.equal(page.byId('status').dataset.error, 'true');
  assert.equal(page.byId('save-site').disabled, true);
  assert.deepEqual(page.commands, []);
});

for (const state of ['invalid', 'unreadable']) {
  test(`explicit reset refreshes the background revision for unchanged ${state} recovery state`, async context => {
    const page = await openOptions(context, { state, settings: null });
    page.backend.revision += 1;
    page.byId('reset-settings').click();
    await page.settle();
    assert.deepEqual(page.commands, [{ type: 'reset', expectedRevision: 'revision:2' }]);
    assert.deepEqual(page.backend.settings, settings());
    assert.equal(page.byId('status').dataset.error, 'false');
  });
}

test('reset cannot discard valid settings that replaced the rendered recovery state', async context => {
  const page = await openOptions(context, { state: 'invalid', settings: null });
  page.backend.state = 'ok';
  page.backend.settings = settings({ excludedOrigins: ['https://other.example'] });
  page.backend.revision += 1;
  page.byId('reset-settings').click();
  await page.settle();
  assert.deepEqual(page.commands, []);
  assert.deepEqual(page.backend.settings.excludedOrigins, ['https://other.example']);
  assert.equal(page.byId('status').dataset.error, 'true');
});

test('whitelist rows render as text, add canonical origins and never touch overrides or permissions', async (context) => {
  const page = await openOptions(context, { state: 'ok', settings: settings({ siteOverrides: [override({ mode: 'auto', autoApproved: true, fillPassword: true })] }) });
  await page.exclude('http://LOCALHOST:8787/signup?private=value#fragment');
  assert.deepEqual(page.commands.map(command => ({ ...command, expectedRevision: undefined })), [{ type: 'exclude-add', origin: 'http://localhost:8787', expectedRevision: undefined }]);
  assert.deepEqual(page.backend.settings.excludedOrigins, ['http://localhost:8787']);
  assert.deepEqual(page.backend.settings.siteOverrides, [override({ mode: 'auto', autoApproved: true, fillPassword: true })]);
  assert.equal(JSON.stringify(page.commands).includes('private'), false);
  assert.equal(page.byId('exclude-list').children.length, 1);
  assert.match(page.byId('exclude-list').textContent, /http:\/\/localhost:8787/);
  assert.equal(page.byId('exclude-origin').value, '');
  page.byId('exclude-list').querySelector('button').click();
  await page.settle();
  assert.deepEqual(page.backend.settings.excludedOrigins, []);
  assert.equal(page.backend.settings.siteOverrides.length, 1);
});

test('whitelist rejects hostile, wildcard, userinfo, trailing-dot and duplicate inputs without sending', async (context) => {
  const page = await openOptions(context, { state: 'ok', settings: settings({ excludedOrigins: ['http://localhost:8787'] }) });
  for (const value of ['https://*.example.com', 'https://user:pass@example.com', 'https://example.com.', 'ftp://example.com', 'javascript:alert(1)', 'http://localhost:8787/other']) {
    page.byId('exclude-origin').value = value;
    await page.submit('exclude-form');
    assert.equal(page.byId('status').dataset.error, 'true', value);
  }
  assert.equal(page.commands.length, 0);
});

test('automatic mode requires acknowledgement that names every exposed field type', async (context) => {
  const page = await openOptions(context);
  page.byId('origin').value = 'http://localhost:8787';
  page.byId('mode').value = 'auto';
  page.byId('mode').dispatchEvent(new page.window.Event('change'));
  await page.submit();
  assert.equal(page.commands.length, 0);
  assert.match(page.byId('status').textContent, /確認なし|同意|許可/);
  const acknowledgement = page.byId('auto-approved').labels[0].textContent;
  for (const fieldType of ['氏名', 'カナ', 'ユーザー名', '町域', 'パスワード', '電話番号']) assert.ok(acknowledgement.includes(fieldType), fieldType);
  page.byId('auto-approved').checked = true;
  page.byId('fill-password').checked = true;
  page.byId('fill-tel').checked = true;
  await page.submit();
  assert.deepEqual(page.backend.settings.siteOverrides, [override({ mode: 'auto', autoApproved: true, fillPassword: true, fillTel: true })]);
});

test('settings offer page-open and field-focus triggers, never the retired manual choice', async (context) => {
  const page = await openOptions(context);
  const choices = [...page.byId('trigger').options].filter(option => !option.disabled).map(option => option.value);
  assert.deepEqual(choices, ['load', 'focus']);
});

test('retired manual settings stay inert until the user explicitly chooses a supported trigger', async (context) => {
  const saved = settings({ siteOverrides: [override({ trigger: 'manual' })] });
  const page = await openOptions(context, { state: 'ok', settings: saved });
  assert.equal(page.commands.length, 0);
  page.byId('site-list').querySelector('[data-action="edit"]').click();
  assert.equal(page.byId('trigger').value, '');
  assert.equal(page.byId('save-site').disabled, true);
  assert.equal(page.byId('mode').disabled, true);
  await page.submit();
  assert.equal(page.commands.length, 0);
  assert.deepEqual(page.backend.settings, saved);
  page.byId('trigger').value = 'focus';
  page.byId('trigger').dispatchEvent(new page.window.Event('change'));
  assert.equal(page.byId('save-site').disabled, false);
  await page.submit();
  assert.deepEqual(page.backend.settings.siteOverrides, [override({ trigger: 'focus' })]);
});

test('a forged retired manual selection cannot create an override', async (context) => {
  const page = await openOptions(context);
  page.byId('origin').value = 'http://localhost:8787';
  const option = page.document.createElement('option');
  option.value = 'manual';
  page.byId('trigger').append(option);
  page.byId('trigger').value = 'manual';
  page.byId('trigger').dispatchEvent(new page.window.Event('change'));
  await page.submit();
  assert.equal(page.commands.length, 0);
  assert.deepEqual(page.backend.settings.siteOverrides, []);
});
