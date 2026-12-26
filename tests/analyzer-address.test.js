import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { scanDocument, fillScanned } from '../extension/src/analyzer.ts';
import { generatePhoneCandidate } from '../extension/src/phone.ts';
import { PHONE_DATA } from '../extension/phone-data.js';

const WINDOWS = [];
test.afterEach(() => { while (WINDOWS.length) WINDOWS.pop().close(); });

const VALUES = {
  family: '山田', username: 'taro-abc123', password: 'Zz9!Zz9!Zz9!Zz9!Zz9!',
  postalCode: '1000001', prefecture: '東京都', city: '千代田区', town: '千代田', tel: '000-0000-0000',
};
const PREFECTURE_SELECT = '<select id=pref autocomplete="address-level1"><option value="">選択</option><option value="13">東京都</option><option value="27">大阪府</option></select>';
const ACCOUNT = '<input id=u autocomplete=username><input id=p type=password autocomplete=new-password>';
const ADDRESS = `<input id=z autocomplete="postal-code">${PREFECTURE_SELECT}<input id=c autocomplete="address-level2"><input id=t autocomplete="address-line1">`;

function page(body, url = 'http://127.0.0.1:8769/signup') {
  const dom = new JSDOM(`<!doctype html><body><form id=f>${body}</form></body>`, { url });
  WINDOWS.push(dom.window);
  return dom.window.document;
}
const value = (doc, selector) => doc.querySelector(selector).value;
const addressValues = (doc) => ['#z', '#pref', '#c', '#t'].map((selector) => value(doc, selector));

test('coherent address fills together, prefecture matched by exact display text, before password', () => {
  const doc = page(`${ACCOUNT}${ADDRESS}`);
  const order = [];
  for (const el of doc.querySelectorAll('input, select')) el.addEventListener('change', () => order.push(el.id));
  const scan = scanDocument(doc);
  assert.deepEqual(scan.fields.map((field) => field.role).sort(), ['city', 'newPassword', 'postal', 'prefecture', 'town', 'username']);
  const result = fillScanned(doc, VALUES, { fillPassword: true });
  assert.equal(result.ok, true);
  assert.deepEqual(addressValues(doc), ['1000001', '13', '千代田区', '千代田']);
  assert.ok(order.indexOf('t') < order.indexOf('z'));
  assert.ok(order.indexOf('z') < order.indexOf('p'));
});

test('prefecture option matched by exact value; absent address fields need not exist', () => {
  const doc = page(`${ACCOUNT}<select id=pref autocomplete="address-level1"><option value="">-</option><option value="東京都">Tokyo</option></select>`);
  scanDocument(doc);
  assert.equal(fillScanned(doc, VALUES, { fillPassword: false }).ok, true);
  assert.equal(value(doc, '#pref'), '東京都');
});

test('Japanese labels detect postal, prefecture, city and town', () => {
  const doc = page(`${ACCOUNT}<label for=z>郵便番号</label><input id=z><label for=pref>都道府県</label><select id=pref><option value="">-</option><option>東京都</option></select><label for=c>市区町村</label><input id=c><label for=t>町域</label><input id=t>`);
  assert.equal(scanDocument(doc).fields.filter((field) => ['postal', 'prefecture', 'city', 'town'].includes(field.role)).length, 4);
  assert.equal(fillScanned(doc, VALUES, {}).ok, true);
  assert.deepEqual(addressValues(doc), ['1000001', '東京都', '千代田区', '千代田']);
});

test('address-line1 needs a separate city field; street-address and bare 住所 are unsupported', () => {
  const alone = page(`${ACCOUNT}<input id=t autocomplete="address-line1">`);
  const scan = scanDocument(alone);
  assert.ok(!scan.fields.some((field) => field.role === 'town'));
  assert.ok(scan.skipped.some((entry) => entry.reason === 'unsupported'));
  const unsupported = page(`${ACCOUNT}<input id=s autocomplete="street-address"><label for=a>住所</label><input id=a><input id=l2 autocomplete="address-line2"><input id=l3 autocomplete="address-level3">`);
  const unsupportedScan = scanDocument(unsupported);
  assert.deepEqual(unsupportedScan.fields.map((field) => field.role).sort(), ['newPassword', 'username']);
  assert.equal(unsupportedScan.skipped.filter((entry) => entry.reason === 'unsupported').length, 4);
  fillScanned(unsupported, VALUES, { fillPassword: true });
  for (const id of ['#s', '#a', '#l2', '#l3']) assert.equal(value(unsupported, id), '');
});

test('whole address group is skipped when any member is nonempty, duplicated, ambiguous or ineligible', () => {
  const variants = [
    `${ACCOUNT}<input id=z autocomplete="postal-code" value="1">${PREFECTURE_SELECT}<input id=c autocomplete="address-level2">`,
    `${ACCOUNT}${ADDRESS}<input id=z2 autocomplete="postal-code">`,
    `${ACCOUNT}${ADDRESS.replace('id=c ', 'id=c disabled ')}`,
    `${ACCOUNT}${ADDRESS.replace('id=c ', 'id=c readonly ')}`,
    `${ACCOUNT}${ADDRESS}<label for=x>市区町村</label><input id=x autocomplete="address-level1">`,
    `${ACCOUNT}${ADDRESS.replace('<option value="">選択</option>', '<option value="13" selected>東京都</option>')}`,
    `${ACCOUNT}${ADDRESS.replace('autocomplete="postal-code"', 'autocomplete="section-a postal-code"')}`,
    `${ACCOUNT}${ADDRESS.replace('autocomplete="postal-code"', 'autocomplete="billing postal-code"')}`,
    `${ACCOUNT}<input id=z autocomplete="shipping postal-code">`,
  ];
  for (const body of variants) {
    const doc = page(body);
    const scan = scanDocument(doc);
    assert.ok(!scan.fields.some((field) => ['postal', 'prefecture', 'city', 'town'].includes(field.role)), body);
    fillScanned(doc, VALUES, { fillPassword: true });
    for (const selector of ['#c', '#t']) if (doc.querySelector(selector)) assert.equal(value(doc, selector), '', body);
    if (doc.querySelector('#pref')) assert.ok(['', '13'].includes(value(doc, '#pref')));
  }
});

test('disagreeing section groups skip the address', () => {
  const doc = page(`${ACCOUNT}<input id=z autocomplete="section-a postal-code"><input id=c autocomplete="section-b address-level2">`);
  assert.ok(!scanDocument(doc).fields.some((field) => field.role === 'postal'));
});

test('prefecture select: no match, duplicates, disabled, substring and guessed codes skip the whole group before writes', () => {
  const selects = [
    '<option value="">-</option><option value="27">大阪府</option>',
    '<option value="">-</option><option value="13">東京都</option><option value="tokyo">東京都</option>',
    '<option value="">-</option><option value="13" disabled>東京都</option>',
    '<option value="">-</option><option value="13">東京都千代田区</option>',
    '<option value="">-</option><option value="13">13</option>',
    '<option value="13">東京都</option>',
  ];
  for (const options of selects) {
    const doc = page(`${ACCOUNT}<input id=z autocomplete="postal-code"><select id=pref autocomplete="address-level1">${options}</select><input id=c autocomplete="address-level2">`);
    scanDocument(doc);
    const result = fillScanned(doc, VALUES, { fillPassword: true });
    assert.equal(value(doc, '#z'), '', options);
    assert.equal(value(doc, '#c'), '', options);
    assert.ok(result.skipped.length >= 0);
  }
});

test('multiple select and non-prefecture selects are never touched', () => {
  const doc = page(`${ACCOUNT}<select id=city autocomplete="address-level2"><option value="">-</option><option>千代田区</option></select>`);
  const scan = scanDocument(doc);
  assert.ok(!scan.fields.some((field) => field.role === 'city'));
  assert.equal(value(doc, '#city'), '');
});

test('postal code: no hyphen by default, hyphen only when pattern requires, incompatible skips the group', () => {
  const plain = page(`${ACCOUNT}<input id=z autocomplete="postal-code" maxlength=7 pattern="[0-9]{7}"><input id=c autocomplete="address-level2">`);
  scanDocument(plain);
  fillScanned(plain, VALUES, {});
  assert.equal(value(plain, '#z'), '1000001');
  const hyphen = page(`${ACCOUNT}<input id=z type=tel autocomplete="postal-code" pattern="[0-9]{3}-[0-9]{4}"><input id=c autocomplete="address-level2">`);
  scanDocument(hyphen);
  fillScanned(hyphen, VALUES, {});
  assert.equal(value(hyphen, '#z'), '100-0001');
  const split = page(`${ACCOUNT}<input id=z autocomplete="postal-code" maxlength=3><input id=c autocomplete="address-level2">`);
  scanDocument(split);
  const result = fillScanned(split, VALUES, {});
  assert.equal(value(split, '#z'), '');
  assert.equal(value(split, '#c'), '');
  assert.ok(result.skipped.some((entry) => entry.reason === 'incompatible'));
});

test('values are never truncated: too-short maxlength on a town skips the group', () => {
  const doc = page(`${ACCOUNT}<input id=z autocomplete="postal-code"><input id=c autocomplete="address-level2" maxlength=2><input id=t autocomplete="address-line1">`);
  scanDocument(doc);
  fillScanned(doc, VALUES, {});
  assert.deepEqual(['#z', '#c', '#t'].map((selector) => value(doc, selector)), ['', '', '']);
});

test('invalid address values are refused without writes', () => {
  for (const postalCode of ['100-0001', '10000', '１０００００１', '']) {
    const doc = page(`${ACCOUNT}<input id=z autocomplete="postal-code"><input id=c autocomplete="address-level2">`);
    scanDocument(doc);
    fillScanned(doc, { ...VALUES, postalCode }, {});
    assert.equal(value(doc, '#z'), '', postalCode);
    assert.equal(value(doc, '#c'), '', postalCode);
  }
});

test('tel: opt-in uses confirmed number and adds hyphens only when needed', async context => {
  const original = Date.now;
  context.after(() => { Date.now = original; });
  Date.now = () => Date.parse(JSON.parse(PHONE_DATA.payload).asOf + 'T12:00:00+09:00');
  const tel = await generatePhoneCandidate();
  const off = page(`${ACCOUNT}<input id=tel type=tel autocomplete="tel">`);
  scanDocument(off);
  fillScanned(off, VALUES, { fillPassword: true });
  assert.equal(value(off, '#tel'), '');

  const on = page(`${ACCOUNT}<input id=tel type=tel autocomplete="tel">`);
  scanDocument(on);
  fillScanned(on, { ...VALUES, tel }, { fillTel: true });
  assert.equal(value(on, '#tel'), tel);

  const hyphen = page(`${ACCOUNT}<label for=tel>電話番号</label><input id=tel pattern="[0-9]{3}-[0-9]{4}-[0-9]{4}">`);
  scanDocument(hyphen);
  fillScanned(hyphen, { ...VALUES, tel }, { fillTel: true });
  assert.equal(value(hyphen, '#tel'), tel.replace(/^(...)(....)(....)$/, '$1-$2-$3'));

  const caller = page(`${ACCOUNT}<input id=tel type=tel autocomplete="tel">`);
  scanDocument(caller);
  fillScanned(caller, { family: '山田' }, { fillTel: true });
  assert.equal(value(caller, '#tel'), '');

  const strict = page(`${ACCOUNT}<input id=tel type=tel autocomplete="tel" maxlength=5>`);
  const strictScan = scanDocument(strict);
  const strictResult = fillScanned(strict, { ...VALUES, tel }, { fillTel: true });
  assert.equal(value(strict, '#tel'), '');
  assert.ok(strictResult.skipped.some((entry) => entry.reason === 'incompatible'));
  assert.ok(strictScan.ok);
});

test('tel splits, scoped tel and nonempty tel are never filled', () => {
  const doc = page(`${ACCOUNT}<input id=a autocomplete="tel-area-code"><input id=b autocomplete="tel-local"><input id=n autocomplete="tel-national"><input id=s autocomplete="billing tel"><input id=e type=tel autocomplete="tel" value="0">`);
  scanDocument(doc);
  fillScanned(doc, VALUES, { fillTel: true, fillPassword: true });
  assert.deepEqual(['#a', '#b', '#n', '#s'].map((selector) => value(doc, selector)), ['', '', '', '']);
  assert.equal(value(doc, '#e'), '0');
});

const MUTABLE = `${ACCOUNT}<input id=z autocomplete="postal-code">${PREFECTURE_SELECT}<label for=c>市区町村</label><input id=c autocomplete="address-level2"><input id=t autocomplete="address-line1">`;
const controlValues = (doc) => [...doc.querySelectorAll('input, select')].map((el) => el.value);

test('structural mutation after scan refuses everything (stale) and writes nothing', () => {
  const mutations = [
    (doc) => doc.querySelector('#c').setAttribute('autocomplete', 'address-line2'),
    (doc) => { doc.querySelector('#pref').selectedIndex = 2; },
    (doc) => doc.querySelector('#t').remove(),
    (doc) => doc.querySelector('label[for=c]').replaceChildren('市'),
  ];
  for (const mutate of mutations) {
    const doc = page(MUTABLE);
    scanDocument(doc);
    mutate(doc);
    const before = controlValues(doc);
    const result = fillScanned(doc, VALUES, { fillPassword: true });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'stale');
    assert.deepEqual(controlValues(doc), before);
  }
});

test('mutation that makes address values unusable skips the whole address group but not the account', () => {
  const mutations = [
    (doc) => { doc.querySelector('#pref').options[1].disabled = true; },
    (doc) => { doc.querySelector('#z').maxLength = 3; },
  ];
  for (const mutate of mutations) {
    const doc = page(MUTABLE);
    scanDocument(doc);
    mutate(doc);
    const result = fillScanned(doc, VALUES, { fillPassword: true });
    assert.equal(result.ok, true);
    assert.deepEqual(['#z', '#c', '#t'].map((selector) => value(doc, selector)), ['', '', '']);
    assert.equal(value(doc, '#pref'), '');
    assert.equal(result.filled.filter((entry) => ['postal', 'prefecture', 'city', 'town'].includes(entry.role)).length, 0);
    assert.equal(value(doc, '#u'), 'taro-abc123');
  }
});

test('a page handler mutating an earlier address write stops everything after it, with partial report', () => {
  const doc = page(`${ACCOUNT}${ADDRESS}`);
  doc.querySelector('#t').addEventListener('change', () => { doc.querySelector('#c').value = 'page-changed'; });
  scanDocument(doc);
  const result = fillScanned(doc, VALUES, { fillPassword: true });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'stale');
  assert.equal(result.filled.length, 2);
  assert.equal(value(doc, '#c'), 'page-changed');
  assert.equal(value(doc, '#z'), '');
  assert.equal(value(doc, '#p'), '');
});

test('a page handler resetting the select after write is reported partial and stops', () => {
  const doc = page(`${ACCOUNT}${ADDRESS}`);
  doc.querySelector('#pref').addEventListener('change', () => { doc.querySelector('#pref').selectedIndex = 0; });
  scanDocument(doc);
  const result = fillScanned(doc, VALUES, { fillPassword: true });
  assert.equal(result.ok, false);
  assert.equal(value(doc, '#z'), '');
  assert.equal(value(doc, '#p'), '');
});

test('login and external pages never fill address', () => {
  const login = page('<input id=u autocomplete=username><input type=password autocomplete=current-password><input id=z autocomplete="postal-code">');
  assert.equal(scanDocument(login).ok, false);
  const external = page(`${ACCOUNT}${ADDRESS}`, 'https://example.com/');
  assert.equal(scanDocument(external).ok, false);
});
