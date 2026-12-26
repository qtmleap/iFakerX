import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { LABELS, initPopup } from '../extension/src/popup.ts';
import { findExperimentMarkers } from '../scripts/release/artifact-flavor.mjs';
import { catalogs, localeBody } from './fixtures/locales.js';
import { defaults, fixture, origin } from './helpers/excluded-sites-integration.js';

const read = name => fs.readFileSync(new URL(`../extension/${name}`, import.meta.url), 'utf8');
const html = read('popup.html');
const css = read('popup.css');
const POLICY = { nameStyle: 'female', fillPassword: true, fillTel: false };
const CANDIDATE = { family: '山田', given: '花子', fullName: '山田 花子', fullKana: 'ヤマダ ハナコ', username: 'hanako-ab12cd', birthday: '1990/04/05',
  postalCode: '1000001', prefecture: '東京都', city: '千代田区', town: '千代田', password: 'S3cret-Passw0rd' };
const SCAN = { ok: true, form: 'signup', fields: [{ role: 'fullName', target: 'input#n', label: '氏名', value: '山田 花子' }, { role: 'birthday', target: 'input#b', label: '', value: '1990/04/05' },
  { role: 'newPassword', target: 'input#p', label: '', value: CANDIDATE.password }], skipped: [{ reason: 'nonempty', target: 'input#mail', label: 'Mail' }] };
const scanWith = (...fields) => ({ ...SCAN, fields: [...SCAN.fields, ...fields.map(([role, value]) => ({ role, target: `input#${role}`, label: '', value }))] });
const FILLED = { ok: true, filled: [{ role: 'fullName' }, { role: 'birthday' }], skipped: [{ reason: 'phone-unavailable', target: 'input#tel', label: '' }] };

const settle = async () => { for (let turn = 0; turn < 5; turn++) await new Promise(resolve => setImmediate(resolve)); };

async function render(context, browser, { language = 'en' } = {}) {
  const dom = new JSDOM(html, { url: 'safari-web-extension://unit/popup.html' });
  Object.defineProperty(dom.window.navigator, 'language', { value: language });
  const requested = [];
  context.mock.method(globalThis, 'fetch', async url => {
    requested.push(String(url));
    const body = localeBody(url);
    return { ok: body !== null, json: async () => body };
  });
  context.after(() => dom.window.close());
  const { document } = dom.window;
  await initPopup({ document, browser });
  const byId = identifier => document.getElementById(identifier);
  return { document, byId, requested, text: identifier => byId(identifier).textContent,
    click: async identifier => { byId(identifier).click(); await settle(); },
    choose: async (identifier, value) => {
      if (typeof value === 'boolean') byId(identifier).checked = value; else byId(identifier).value = value;
      byId(identifier).dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      await settle();
    } };
}

async function openPopup(context, options = {}) {
  const sent = [];
  const { tabs = [{ id: 7 }], uiState = { ok: true, readOnly: true, state: 'ok', revision: 'r:1', settings: null },
    target = { ok: true, documentEpoch: 'epoch-1' }, policy = POLICY } = options;
  const replies = { state: () => ({ ok: true, policy }), generate: () => ({ ok: true, candidate: { ...CANDIDATE }, policy, addressWarning: false }),
    scan: () => SCAN, fill: () => FILLED, ...options.page };
  const page = { target };
  let opened = 0;
  const browser = {
    runtime: {
      getManifest: () => { if (options.throws) throw new Error('manifest unavailable'); return Object.hasOwn(options, 'manifest') ? options.manifest : { version: '2.7.4' }; },
      getURL: name => `safari-web-extension://unit/${name}`,
      openOptionsPage: async () => { opened += 1; if (options.settingsFail) throw new Error('refused'); },
      sendMessage: async message => { sent.push(message); return message.type === 'ui-state' ? uiState : message.type === 'popup-target' ? page.target : { ok: false }; },
    },
    tabs: {
      query: async query => { assert.deepEqual(query, { active: true, currentWindow: true }); return tabs; },
      sendMessage: async (tabId, message) => { assert.equal(tabId, 7); sent.push(message); return replies[message.action](message); },
    },
  };
  const view = await render(context, options.unavailable ? undefined : browser, options);
  const steps = () => sent.splice(0).map(message => message.action ?? message.type);
  return { ...view, sent, steps, replies, page, openedSettings: () => opened };
}

const disabled = (popup, ...identifiers) => identifiers.map(identifier => popup.byId(identifier).disabled);

test('popup shows the installed manifest version', async context => {
  const popup = await openPopup(context, { manifest: { version: '9.10.11.12' } });
  assert.equal(popup.document.title, 'iFakerX');
  assert.equal(popup.document.querySelector('h1').textContent, 'iFakerX');
  assert.equal(popup.text('version'), 'v9.10.11.12');
});

for (const [name, options] of [
  ['missing manifest', { manifest: undefined }],
  ['null manifest', { manifest: null }],
  ['missing version', { manifest: {} }],
  ['empty version', { manifest: { version: '' } }],
  ['non-string version', { manifest: { version: 2 } }],
  ['malformed version', { manifest: { version: 'not a version' } }],
  ['markup in the version', { manifest: { version: '<img src=x onerror=alert(1)>' } }],
  ['manifest exception', { throws: true }],
  ['unavailable browser API', { unavailable: true }],
]) {
  test(`popup keeps the app name with a neutral fallback for ${name}`, async context => {
    const popup = await openPopup(context, options);
    assert.equal(popup.document.querySelector('h1').textContent, 'iFakerX');
    assert.equal(popup.text('version'), '—');
    assert.equal(popup.document.querySelector('img'), null);
  });
}

test('opening the popup previews a candidate through the exact page protocol', async context => {
  const popup = await openPopup(context, { page: { scan: () => scanWith(['username', 'hana'], ['prefecture', '東京都'], ['city', '千代田区']) } });
  const page = (action, args) => ({ protocol: 4, type: 'page-action', action, args, documentEpoch: 'epoch-1' });
  assert.deepEqual(popup.sent, [{ protocol: 4, type: 'ui-state' }, { protocol: 4, type: 'popup-target', tabId: 7 },
    page('state', {}), page('generate', { nameStyle: 'female' }), page('scan', {})]);
  assert.deepEqual(popup.requested, ['en', 'ja'].map(code => `safari-web-extension://unit/_locales/${code}/messages.json`), 'only packaged catalogs are loaded');
  assert.equal(popup.text('site-status'), 'Ready');
  assert.deepEqual(['name', 'kana', 'username', 'birthday', 'postal', 'address', 'tel'].map(name => popup.text(`preview-${name}`)),
    ['山田 花子', 'Not filled', 'hana', '1990/04/05', 'Not filled', '東京都千代田区', 'Not filled'], 'only what the page plans to write is shown');
  assert.equal(popup.text('scan-text'), '6 fields can be filled: Full name, Birthday, New password, Username, Prefecture, City');
  assert.equal(popup.text('scan-skipped'), 'Skipped: Mail (Already filled)');
  assert.deepEqual(disabled(popup, 'btn-fill', 'btn-regenerate'), [false, false]);
  assert.equal(popup.byId('result').hidden, true);
});

test('the password stays masked until it is shown and is masked again for a new candidate', async context => {
  const popup = await openPopup(context);
  assert.equal(popup.text('preview-password'), '••••••••');
  assert.equal(popup.document.documentElement.outerHTML.includes(CANDIDATE.password), false);
  await popup.click('btn-toggle-password');
  assert.equal(popup.text('preview-password'), CANDIDATE.password);
  assert.equal(popup.text('btn-toggle-password'), 'Hide');
  await popup.click('btn-toggle-password');
  assert.equal(popup.text('preview-password'), '••••••••');
  await popup.click('btn-toggle-password');
  await popup.click('btn-regenerate');
  assert.equal(popup.text('preview-password'), '••••••••');
  assert.equal(popup.text('btn-toggle-password'), 'Show');
});

test('one click fills the previewed candidate and lists what was skipped', async context => {
  const popup = await openPopup(context);
  popup.steps();
  popup.byId('btn-fill').click();
  popup.byId('btn-fill').click();
  assert.deepEqual(disabled(popup, 'btn-fill', 'btn-regenerate'), [true, true], 'busy controls are locked');
  await settle();
  assert.deepEqual(popup.sent.map(message => message.args), [{ fillPassword: true, fillTel: false }]);
  assert.deepEqual(popup.steps(), ['fill']);
  assert.equal(popup.text('result'), 'Filled 2 fields. Nothing was submitted. 1 field skipped (input#tel: Phone data unavailable)');
  assert.equal(popup.byId('result').dataset.error, 'false');
  assert.equal(popup.byId('scan-summary').hidden, true, 'the used scan is not shown as pending');
});

test('filling again only previews first, and keeps the filled preview when nothing is left', async context => {
  const popup = await openPopup(context);
  await popup.click('btn-fill');
  popup.steps();
  popup.replies.scan = () => scanWith(['username', 'second-user']);
  await popup.click('btn-fill');
  assert.deepEqual(popup.steps(), ['generate', 'scan']);
  assert.equal(popup.text('preview-username'), 'second-user');
  assert.equal(popup.text('result'), 'Check the preview and press Fill.');
  await popup.click('btn-fill');
  assert.deepEqual(popup.steps(), ['fill']);
  popup.replies.scan = () => ({ ok: false, reason: 'nothing-to-fill', fields: [], skipped: SCAN.skipped });
  await popup.click('btn-fill');
  assert.deepEqual(popup.steps(), ['generate', 'scan']);
  assert.equal(popup.text('preview-username'), 'second-user');
  assert.equal(popup.text('scan-text'), 'There are no empty fields to fill');
  assert.deepEqual(disabled(popup, 'btn-fill', 'btn-regenerate'), [true, false]);
});

test('a repeat Fill that finds only disabled fields keeps the filled preview, and re-enabling them previews again before filling', async context => {
  const popup = await openPopup(context, { policy: { ...POLICY, fillTel: true }, uiState: { ok: true, readOnly: false } });
  await popup.click('btn-fill');
  await popup.click('btn-toggle-password');
  await popup.choose('fill-tel', false);
  popup.steps();
  popup.replies.scan = () => ({ ok: true, fields: [{ role: 'tel', target: 'input#t', label: '', value: '07012345678' }], skipped: [] });
  await popup.click('btn-fill');
  assert.deepEqual(popup.steps(), ['generate', 'scan']);
  assert.equal(popup.text('preview-password'), CANDIDATE.password);
  assert.equal(popup.document.documentElement.outerHTML.includes('07012345678'), false);
  assert.deepEqual(disabled(popup, 'btn-fill', 'btn-regenerate'), [true, false]);
  await popup.choose('fill-tel', true);
  await popup.click('btn-fill');
  assert.deepEqual(popup.steps(), ['generate', 'scan'], 'the kept preview is never used to fill another candidate');
  assert.equal(popup.text('preview-tel'), '07012345678');
  assert.equal(popup.text('preview-password'), 'Not filled');
});

for (const [name, reply, expected] of [
  ['a partial fill', { ok: false, reason: 'stale', filled: [{ role: 'fullName' }], skipped: [] }, 'The page changed after 1 field was filled, so it stopped. Check what was filled.'],
  ['a stale page', { ok: false, reason: 'stale' }, 'The page changed. Reload it and try again.'],
  ['a denial', { ok: false, reason: 'policy-changed' }, 'The settings changed. Reload the page and try again.'],
  ['a reason without a translation', { ok: false, reason: 'operation-unavailable' }, 'Filling failed'],
]) {
  test(`fill reports ${name}`, async context => {
    const popup = await openPopup(context, { page: { fill: () => reply } });
    await popup.click('btn-fill');
    assert.equal(popup.text('result'), expected);
    assert.equal(popup.byId('result').dataset.error, 'true');
  });
}

test('regenerate requests a new candidate and scan, and clears the previous result', async context => {
  const popup = await openPopup(context);
  await popup.click('btn-fill');
  popup.steps();
  popup.replies.generate = () => ({ ok: true, candidate: { ...CANDIDATE, prefecture: undefined, postalCode: undefined }, policy: POLICY, addressWarning: true });
  await popup.click('btn-regenerate');
  assert.deepEqual(popup.steps(), ['generate', 'scan']);
  assert.equal(popup.byId('result').hidden, true);
  assert.equal(popup.text('preview-address'), catalogs.en.popup_address_warning.message);
  assert.equal(popup.text('preview-postal'), 'Not filled');
});

test('a page that stopped answering becomes unavailable, and Regenerate reconnects to the new document', async context => {
  const popup = await openPopup(context, { page: { fill: () => { throw new Error('no receiver'); } } });
  await popup.click('btn-toggle-password');
  await popup.click('btn-fill');
  assert.equal(popup.text('result'), 'The page was updated. Reload it and try again.');
  assert.equal(popup.text('site-status'), 'Unavailable');
  assert.deepEqual(disabled(popup, 'btn-fill', 'btn-regenerate'), [true, false]);
  assert.deepEqual([popup.text('preview-password'), popup.text('btn-toggle-password')], ['••••••••', 'Show']);
  popup.steps();
  popup.page.target = { ok: true, documentEpoch: 'epoch-2' };
  await popup.click('btn-regenerate');
  assert.ok(popup.sent.slice(1).every(message => message.documentEpoch === 'epoch-2'));
  assert.deepEqual(popup.steps(), ['popup-target', 'state', 'generate', 'scan']);
  assert.equal(popup.text('site-status'), 'Ready');
  assert.equal(popup.byId('btn-fill').disabled, false);
});

for (const action of ['generate', 'scan']) {
  test(`a stale document reported by ${action} during Regenerate makes the page unavailable`, async context => {
    const popup = await openPopup(context);
    await popup.click('btn-toggle-password');
    popup.replies[action] = () => ({ ok: false, reason: 'stale-document' });
    await popup.click('btn-regenerate');
    assert.equal(popup.text('site-status'), 'Unavailable');
    assert.deepEqual(disabled(popup, 'btn-fill', 'btn-regenerate'), [true, false]);
    assert.equal(popup.document.documentElement.outerHTML.includes(CANDIDATE.password), false);
  });
}

test('an excluded site locks every action and opens the host app guidance', async context => {
  const popup = await openPopup(context, { target: { ok: false, reason: 'site-excluded' } });
  assert.deepEqual(popup.steps(), ['ui-state', 'popup-target']);
  assert.equal(popup.text('site-status'), 'Excluded');
  assert.equal(popup.byId('site-status').dataset.status, 'excluded');
  assert.equal(popup.text('result'), 'Stopped: excluded site');
  assert.equal(popup.byId('preview').hidden, true);
  assert.deepEqual(disabled(popup, 'btn-fill', 'btn-regenerate', 'btn-open-settings'), [true, true, false]);
  assert.equal(popup.text('btn-open-settings'), 'Open iFakerX');
  await popup.click('btn-open-settings');
  assert.equal(popup.openedSettings(), 1);
});

test('a refused settings page explains where to find the settings', async context => {
  const popup = await openPopup(context, { settingsFail: true });
  await popup.click('btn-open-settings');
  assert.equal(popup.text('result'), catalogs.en.popup_settings_open_failed.message);
});

for (const [reason, key] of [['no-live-document', 'reason_site_not_allowed'], ['needs-permission', 'reason_site_not_allowed'],
  ['native-timeout', 'reason_native_timeout'], ['authorization-unavailable', 'popup_scan_unavailable']]) {
  test(`an unreachable page (${reason}) is unavailable but can be retried`, async context => {
    const popup = await openPopup(context, { target: { ok: false, reason } });
    assert.equal(popup.text('site-status'), 'Unavailable');
    assert.equal(popup.text('result'), catalogs.en[key].message);
    assert.deepEqual(disabled(popup, 'btn-fill', 'btn-regenerate'), [true, false]);
    popup.page.target = { ok: true, documentEpoch: 'epoch-1' };
    await popup.click('btn-regenerate');
    assert.equal(popup.text('site-status'), 'Ready');
    assert.equal(popup.byId('btn-fill').disabled, false);
  });
}

test('a missing active tab never reaches a page', async context => {
  const popup = await openPopup(context, { tabs: [] });
  assert.deepEqual(popup.steps(), ['ui-state']);
  assert.equal(popup.text('site-status'), 'Unavailable');
  assert.deepEqual(disabled(popup, 'btn-fill', 'btn-regenerate'), [true, true]);
});

test('production mirrors the native policy read-only and never changes settings', async context => {
  const popup = await openPopup(context, { policy: { nameStyle: 'male', fillPassword: true, fillTel: false } });
  const policyInputs = ['name-style', 'fill-password', 'fill-tel'];
  assert.deepEqual([popup.byId('name-style').value, popup.byId('fill-password').checked, popup.byId('fill-tel').checked], ['male', true, false]);
  assert.deepEqual(disabled(popup, ...policyInputs), [true, true, true]);
  assert.deepEqual([popup.byId('policy-overrides').hidden, popup.byId('policy-summary').hidden], [true, false]);
  for (const identifier of policyInputs) assert.ok(popup.byId('policy-overrides').contains(popup.byId(identifier)), 'controls that can never be used are hidden');
  assert.equal(popup.text('policy-summary'), 'Names: Male names · Password: On · Phone: Off');
  assert.equal(popup.text('btn-open-settings'), 'Open iFakerX');
  for (const identifier of ['btn-fill', 'btn-regenerate', 'btn-open-settings']) await popup.click(identifier);
  assert.deepEqual(disabled(popup, ...policyInputs), [true, true, true]);
  assert.equal(popup.sent.some(message => message.type === 'ui-change'), false);
});

test('an unreadable UI state is treated as read-only', async context => {
  const popup = await openPopup(context, { uiState: { ok: false, reason: 'invalid-ui-sender' } });
  assert.deepEqual(disabled(popup, 'name-style', 'fill-password', 'fill-tel'), [true, true, true]);
  assert.equal(popup.byId('policy-overrides').hidden, true);
});

test('debug overrides last for the session and can only narrow the page policy', async context => {
  const popup = await openPopup(context, { uiState: { ok: true, readOnly: false } });
  assert.deepEqual([popup.byId('policy-overrides').hidden, popup.byId('policy-summary').hidden], [false, true]);
  assert.deepEqual(disabled(popup, 'name-style', 'fill-password', 'fill-tel'), [false, false, true]);
  popup.steps();
  await popup.choose('fill-password', false);
  assert.equal(popup.text('scan-text'), '2 fields can be filled: Full name, Birthday');
  assert.match(popup.text('scan-skipped'), /New password: Not filled/);
  await popup.choose('name-style', 'neutral');
  assert.deepEqual(popup.sent.map(message => message.args), [{ nameStyle: 'neutral' }, {}]);
  assert.equal(popup.byId('name-style').value, 'neutral');
  await popup.click('btn-fill');
  assert.deepEqual(popup.sent.at(-1).args, { fillPassword: false, fillTel: false });
  assert.equal(popup.sent.some(message => message.type === 'ui-change'), false);
});

test('Fill is disabled when only fields turned off by the policy were found', async context => {
  const popup = await openPopup(context, { policy: { ...POLICY, fillPassword: false },
    page: { scan: () => ({ ok: true, fields: [{ role: 'newPassword' }], skipped: [] }) } });
  assert.deepEqual([popup.text('preview-password'), popup.byId('btn-toggle-password').hidden], ['Not filled', true]);
  assert.equal(popup.text('scan-text'), '0 fields can be filled: (none)');
  assert.deepEqual(disabled(popup, 'btn-fill', 'btn-regenerate'), [true, false]);
});

test('email controls the page leaves alone are named in the skipped list, and the preview always has an email row', async context => {
  const emails = [{ role: 'email', reason: 'email', target: 'input#mail', label: '' }, { role: 'email', reason: 'nonempty', target: 'input#mail2', label: '' }];
  for (const [language, lines, empty] of [['en', ['Skipped: Email (Not filled from this popup)', 'Skipped: Email (Already filled)'], 'Not filled'],
    ['ja', ['対象外: メールアドレス (ポップアップからは入力しません)', '対象外: メールアドレス (入力済み)'], '入力しません']]) {
    for (const scan of [{ ...SCAN, skipped: emails }, { ok: false, reason: 'nothing-to-fill', fields: [], skipped: emails }]) {
      const popup = await openPopup(context, { language, page: { scan: () => scan } });
      assert.deepEqual([...popup.document.querySelectorAll('#scan-skipped li')].map(row => row.textContent), lines);
      assert.equal(popup.text('preview-email'), empty);
      context.mock.restoreAll();
    }
  }
});

test('messages avoid markup jargon and use the same Japanese name for the extension as the app', () => {
  for (const catalog of Object.values(catalogs)) for (const [key, { message }] of Object.entries(catalog))
    assert.doesNotMatch(message, /new-password|再解析|拡張機能|Analyze it again/, key);
  assert.equal(catalogs.ja.reason_stale.message, 'ページが変化しました。再読み込みしてください');
  assert.match(catalogs.ja.reason_no_signup_form.message, /パスワード/);
  assert.match(catalogs.ja.popup_settings_open_failed.message, /機能拡張/);
});

test('page labels and candidate values are shown as text, never as markup', async context => {
  const markup = '<img src=x onerror=alert(1)>';
  const skipped = [{ reason: 'hidden', target: 'input', label: markup }];
  const popup = await openPopup(context, { page: { scan: () => ({ ...SCAN, fields: [{ role: 'fullName', target: 'input', label: '', value: markup }], skipped }), fill: () => ({ ...FILLED, skipped }) } });
  await popup.click('btn-fill');
  assert.equal(popup.text('preview-name'), markup);
  assert.ok(popup.text('result').includes(markup));
  assert.equal(popup.document.querySelector('img'), null);
});

for (const [language, code] of [['ja-JP', 'ja'], ['en-US', 'en'], ['fr-FR', 'en']]) {
  test(`popup labels are localized for ${language}`, async context => {
    const popup = await openPopup(context, { language, uiState: { ok: true, readOnly: false } });
    assert.equal(popup.document.documentElement.lang, code);
    for (const [identifier, key] of Object.entries(LABELS)) assert.equal(popup.text(identifier), catalogs[code][key].message, identifier);
    assert.equal(popup.text('site-status'), catalogs[code].popup_status_ready.message);
    assert.equal(popup.byId('preview').getAttribute('aria-label'), catalogs[code].popup_preview_hint.message);
  });
}

test('the popup drives the real background and page script', async context => {
  const settings = { ...defaults(), siteOverrides: [{ origin, trigger: 'focus', mode: 'confirm', autoApproved: false, fillPassword: true, fillTel: false, nameStyle: 'any' }] };
  const page = await fixture(context, { settings });
  page.evaluate();
  await page.settle();
  const deliver = (events, message) => events.emit(structuredClone(message), page.popup)[0];
  const popup = await render(context, {
    runtime: { getManifest: () => ({ version: '1.0.0' }), getURL: page.browserApi.runtime.getURL, sendMessage: message => deliver(page.browserApi.runtime.onMessage, message) },
    tabs: { query: async () => [{ id: 1 }], sendMessage: (tabId, message) => deliver(page.dom.window.browser.runtime.onMessage, message) },
  });
  assert.equal(popup.text('site-status'), 'Ready');
  assert.match(popup.text('scan-text'), /^3 fields can be filled: Family name, Username, New password$/);
  popup.byId('btn-toggle-password').click();
  const password = popup.text('preview-password');
  popup.byId('btn-fill').click();
  for (let turn = 0; turn < 100 && popup.byId('result').hidden; turn++) await settle();
  assert.equal(popup.text('result'), 'Filled 3 fields. Nothing was submitted.');
  assert.ok(popup.text('preview-name').startsWith(page.controls[0].value));
  assert.equal(page.controls[2].value, password);
});

test('popup markup satisfies the strict CSP and carries no experiment markers', () => {
  const { document } = new JSDOM(html).window;
  for (const script of document.querySelectorAll('script')) assert.ok(script.getAttribute('src') && script.textContent === '');
  for (const element of document.querySelectorAll('*')) {
    for (const { name } of element.attributes) assert.ok(name !== 'style' && !name.startsWith('on'), `${element.localName} ${name}`);
  }
  assert.equal(document.querySelector('style'), null);
  for (const file of ['popup.html', 'popup.css', 'popup.js', '_locales/en/messages.json', '_locales/ja/messages.json']) assert.deepEqual(findExperimentMarkers(read(file)), [], file);
});

test('popup stylesheet supports system light and dark appearances', () => {
  assert.match(css, /color-scheme:\s*light dark/);
  assert.match(css, /@media\s*\(prefers-color-scheme:\s*dark\)/);
});
