import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { initPopup } from '../extension/src/popup.ts';
import { PHONE_DATA } from '../extension/phone-data.js';
import { generatePhoneCandidate } from '../extension/src/phone.ts';
import { localeBody } from './fixtures/locales.js';
import { allowed, basePolicy, features, open } from './helpers/page-controller.js';

// These drive the real page script and analyzer, so the preview is always compared with what the page really received.
const html = fs.readFileSync(new URL('../extension/popup.html', import.meta.url), 'utf8');
const NEW_PASSWORD = '<input id=password type=password autocomplete=new-password>';
const CANDIDATE = { family: '山田', given: '真冬', fullName: '山田 真冬', fullKana: 'ヤマダ マフユ', username: 'mafuyu-s03m35', birthday: '1990/04/05', password: 'S3cretPassw0rd' };
const ADDRESS = { postalCode: '1000001', prefecture: '東京都', city: '千代田区', town: '千代田' };
const settle = async () => { for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setImmediate(resolve)); };
const username = maxLength => `<form><input id=user autocomplete=username maxlength=${maxLength}>${NEW_PASSWORD}</form>`;

async function openPopup(context, { markup, policy = {}, candidates = [CANDIDATE], readOnly = true, language = 'en', phone = async () => null }) {
  const pagePolicy = basePolicy(policy);
  let generated = 0;
  const page = await open(context, { html: markup,
    session: () => ({ authorize: async () => allowed(pagePolicy), requestAddress: async () => ({ ...ADDRESS }), close() {} }),
    loadFeatures: () => features({ generatePhoneCandidate: phone, generateCandidate: () => ({ ...candidates[Math.min(generated++, candidates.length - 1)] }) }) });
  context.mock.method(globalThis, 'fetch', async url => ({ ok: true, json: async () => localeBody(url) }));
  const dom = new JSDOM(html, { url: 'safari-web-extension://unit/popup.html' });
  context.after(() => dom.window.close());
  Object.defineProperty(dom.window.navigator, 'language', { value: language });
  const { document } = dom.window;
  const actions = [];
  await initPopup({ document, browser: {
    runtime: { getManifest: () => ({ version: '1.0.0' }), getURL: name => `safari-web-extension://unit/${name}`,
      sendMessage: async message => message.type === 'ui-state' ? { ok: true, readOnly } : { ok: true, documentEpoch: 'epoch-1' } },
    tabs: { query: async () => [{ id: 7 }], sendMessage: async (_tab, message) => { actions.push(message.action); return page.onMessage.call(message, page.sender); } },
  } });
  const byId = identifier => document.getElementById(identifier);
  return { byId, page: page.document, value: identifier => page.document.getElementById(identifier).value,
    text: identifier => byId(identifier).textContent, steps: () => actions.splice(0),
    click: async identifier => { byId(identifier).click(); await settle(); } };
}

test('a username shortened for the field is previewed exactly as it is written', async context => {
  const popup = await openPopup(context, { markup: username(4) });
  assert.equal(popup.text('preview-username'), 's03m');
  assert.equal(popup.text('scan-text'), '1 field can be filled: Username');
  assert.equal(popup.value('user'), '', 'the preview never writes');
  await popup.click('btn-fill');
  assert.equal(popup.value('user'), 's03m');
  assert.equal(popup.text('result'), 'Filled 1 field. Nothing was submitted.');
  assert.equal(popup.text('preview-username'), 's03m', 'the filled value stays visible');
});

test('a username that fits no spelling leaves nothing to fill and says why', async context => {
  const popup = await openPopup(context, { markup: username(3) });
  assert.equal(popup.text('scan-text'), '0 fields can be filled: (none)');
  assert.equal(popup.text('preview-username'), 'Not filled');
  assert.match(popup.text('scan-skipped'), /Skipped: Username \(Format does not match\)/);
  assert.equal(popup.byId('btn-fill').disabled, true);
  popup.steps();
  await popup.click('btn-fill');
  assert.deepEqual(popup.steps(), []);
});

for (const [language, expected] of [['en', 'Not filled'], ['ja', '入力しません']]) {
  test(`password filling turned off is shown as such in ${language}, without a Show button`, async context => {
    const popup = await openPopup(context, { markup: username(20), language });
    assert.equal(popup.text('preview-password'), expected);
    assert.equal(popup.byId('btn-toggle-password').hidden, true);
    await popup.click('btn-fill');
    assert.deepEqual([popup.value('user'), popup.value('password')], ['mafuyu-s03m35', '']);
  });
}

test('a planned password can be shown and matches what is written', async context => {
  const popup = await openPopup(context, { markup: username(20), policy: { fillPassword: true } });
  assert.deepEqual([popup.text('preview-password'), popup.byId('btn-toggle-password').hidden], ['••••••••', false]);
  await popup.click('btn-toggle-password');
  const shown = popup.text('preview-password');
  await popup.click('btn-fill');
  assert.equal(popup.value('password'), shown);
  assert.equal(popup.text('result'), 'Filled 2 fields. Nothing was submitted.');
});

test('a password the field cannot take is not previewed', async context => {
  const popup = await openPopup(context, { markup: `<form><input id=user autocomplete=username>${NEW_PASSWORD.replace('>', ' maxlength=6>')}</form>`, policy: { fillPassword: true } });
  assert.deepEqual([popup.text('preview-password'), popup.byId('btn-toggle-password').hidden], ['Not filled', true]);
  assert.match(popup.text('scan-skipped'), /Skipped: New password \(Format does not match\)/);
  assert.equal(popup.text('scan-text'), '1 field can be filled: Username');
});

test('an address without a matching prefecture option is counted and previewed as skipped', async context => {
  const address = options => `<form><input id=user autocomplete=username><input id=postal autocomplete=postal-code>
    <select id=prefecture autocomplete=address-level1><option value="">選択してください</option>${options}</select>
    <input id=city autocomplete=address-level2>${NEW_PASSWORD}</form>`;
  const missing = await openPopup(context, { markup: address('<option>大阪府</option>') });
  assert.equal(missing.text('scan-text'), '1 field can be filled: Username');
  assert.deepEqual([missing.text('preview-address'), missing.text('preview-postal')], ['Not filled', 'Not filled']);
  assert.match(missing.text('scan-skipped'), /Skipped: Prefecture \(No matching option\)/);
  await missing.click('btn-fill');
  assert.deepEqual([missing.value('user'), missing.value('postal'), missing.value('city')], ['mafuyu-s03m35', '', '']);
  context.mock.restoreAll();
  const present = await openPopup(context, { markup: address('<option>大阪府</option><option>東京都</option>') });
  assert.equal(present.text('scan-text'), '4 fields can be filled: Username, City, Prefecture, Postal code');
  assert.deepEqual([present.text('preview-address'), present.text('preview-postal')], ['東京都千代田区', '1000001']);
  await present.click('btn-fill');
  assert.equal(present.value('prefecture') + present.value('city'), '東京都千代田区');
});

test('separate birthday controls are previewed as one date', async context => {
  const popup = await openPopup(context, { markup: `<form><input id=year autocomplete=bday-year><input id=month autocomplete=bday-month><input id=day autocomplete=bday-day>${NEW_PASSWORD}</form>` });
  assert.equal(popup.text('preview-birthday'), '1990/04/05');
  await popup.click('btn-fill');
  assert.deepEqual(['year', 'month', 'day'].map(popup.value).map(Number), [1990, 4, 5]);
});

test('the previewed phone number is the one that is written', async context => {
  const now = Date.parse(JSON.parse(PHONE_DATA.payload).asOf + 'T00:00:00+09:00') + 86_400_000;
  context.mock.method(Date, 'now', () => now);
  const markup = `<form><input id=tel type=tel autocomplete=tel>${NEW_PASSWORD}</form>`;
  const popup = await openPopup(context, { markup, policy: { fillTel: true }, phone: generatePhoneCandidate });
  const shown = popup.text('preview-tel');
  assert.match(shown, /^070\d{8}$/);
  await popup.click('btn-fill');
  assert.equal(popup.value('tel'), shown);
});

test('a phone number split over three boxes is previewed with every part that is written', async context => {
  const now = Date.parse(JSON.parse(PHONE_DATA.payload).asOf + 'T00:00:00+09:00') + 86_400_000;
  context.mock.method(Date, 'now', () => now);
  const box = (name, length) => `<input id=${name} name=${name} type=tel maxlength=${length}>`;
  const markup = `<form><label>電話番号</label>${box('tel1', 3)}-${box('tel2', 4)}-${box('tel3', 4)}${NEW_PASSWORD}</form>`;
  const popup = await openPopup(context, { markup, policy: { fillTel: true }, phone: generatePhoneCandidate });
  const shown = popup.text('preview-tel');
  assert.match(shown, /^070-\d{4}-\d{4}$/);
  await popup.click('btn-fill');
  assert.equal(['tel1', 'tel2', 'tel3'].map(popup.value).join('-'), shown);
  assert.equal(popup.text('preview-tel'), shown);
});

for (const [language, reason] of [['en', 'The page changed or cleared the value'], ['ja', 'ページが値を変更または消去しました']]) {
  test(`a value the page clears while it is written is explained in ${language}`, async context => {
    const popup = await openPopup(context, { markup: username(20), language });
    const user = popup.page.getElementById('user');
    user.addEventListener('input', () => { user.value = ''; });
    await popup.click('btn-fill');
    assert.equal(user.value, '');
    assert.ok(popup.text('result').includes(reason), popup.text('result'));
  });
}

test('missing phone data disables Fill instead of promising a number', async context => {
  const popup = await openPopup(context, { markup: `<form><input id=tel type=tel autocomplete=tel>${NEW_PASSWORD}</form>`, policy: { fillTel: true } });
  assert.equal(popup.text('preview-tel'), 'Not filled');
  assert.match(popup.text('scan-skipped'), /Skipped: Phone \(Phone data unavailable\)/);
  assert.equal(popup.byId('btn-fill').disabled, true);
});

test('Fill after clearing a field shows the new candidate and writes it only on the next click', async context => {
  const popup = await openPopup(context, { markup: username(20), candidates: [CANDIDATE, { ...CANDIDATE, username: 'haruka-x9y8z7' }] });
  await popup.click('btn-fill');
  assert.equal(popup.value('user'), 'mafuyu-s03m35');
  popup.page.getElementById('user').value = '';
  popup.steps();
  await popup.click('btn-fill');
  assert.deepEqual(popup.steps(), ['generate', 'scan']);
  assert.equal(popup.value('user'), '', 'the unseen candidate is not written');
  assert.equal(popup.text('preview-username'), 'haruka-x9y8z7');
  assert.equal(popup.text('result'), 'Check the preview and press Fill.');
  await popup.click('btn-fill');
  assert.deepEqual(popup.steps(), ['fill']);
  assert.equal(popup.value('user'), 'haruka-x9y8z7');
});

test('a limit that changes after the preview stops the fill instead of writing another value', async context => {
  const popup = await openPopup(context, { markup: username(20) });
  popup.page.getElementById('user').maxLength = 4;
  await popup.click('btn-fill');
  assert.equal(popup.value('user'), '');
  assert.equal(popup.byId('result').dataset.error, 'true');
});

test('only the debug popup offers the policy controls', async context => {
  const production = await openPopup(context, { markup: username(20) });
  assert.ok(production.byId('fill-password').closest('[hidden]') && production.byId('fill-tel').closest('[hidden]') && production.byId('name-style').closest('[hidden]'));
  assert.equal(production.text('policy-summary'), 'Names: Any · Password: Off · Phone: Off');
  assert.equal(production.byId('btn-open-settings').closest('[hidden]'), null);
  context.mock.restoreAll();
  const debug = await openPopup(context, { markup: username(20), policy: { fillPassword: true }, readOnly: false });
  assert.equal(debug.byId('fill-password').closest('[hidden]'), null);
  assert.equal(debug.byId('fill-password').disabled, false);
  assert.equal(debug.byId('policy-summary').hidden, true);
  await debug.click('fill-password');
  assert.deepEqual([debug.text('preview-password'), debug.byId('btn-toggle-password').hidden], ['Not filled', true]);
  assert.equal(debug.text('scan-text'), '1 field can be filled: Username');
});

test('an email field is shown as not filled before and after the fill', async context => {
  const popup = await openPopup(context, { markup: `<form><input id=mail type=email autocomplete=email><input id=user autocomplete=username>${NEW_PASSWORD}</form>` });
  assert.deepEqual([popup.text('label-email'), popup.text('preview-email')], ['Email', 'Not filled']);
  await popup.click('btn-fill');
  assert.deepEqual([popup.value('user'), popup.value('mail'), popup.text('preview-email')], ['mafuyu-s03m35', '', 'Not filled']);
});
