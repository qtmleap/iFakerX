import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { scanDocument, fillScanned, isAllowedLocation } from '../extension/src/analyzer.ts';

const VALUES = {
  family: '山田', given: '太郎', fullName: '山田 太郎',
  familyKana: 'ヤマダ', givenKana: 'タロウ', fullKana: 'ヤマダ タロウ',
  username: 'taro-abc123', password: 'Zz9!Zz9!Zz9!Zz9!Zz9!',
};

function page(body, url = 'http://127.0.0.1:8769/signup') {
  const dom = new JSDOM(`<!doctype html><body>${body}</body>`, { url });
  return dom.window.document;
}
const queryOne = (doc, selector) => doc.querySelector(selector);
const roles = (scan) => scan.fields.map((field) => field.role).sort();

const FULL = `<form id=f>
  <label for=a>姓</label><input id=a>
  <label for=b>名</label><input id=b>
  <label for=c>セイ</label><input id=c>
  <label for=d>メイ</label><input id=d>
  <input id=u autocomplete="username">
  <input id=p type=password autocomplete="new-password">
  <input id=p2 type=password autocomplete="new-password">
  <button>送信</button></form>`;

test('signup form: all roles matched and filled with events, never submitted', () => {
  const doc = page(FULL);
  let submitted = false; const events = [];
  queryOne(doc, 'form').addEventListener('submit', () => { submitted = true; });
  for (const el of doc.querySelectorAll('input')) for (const eventType of ['input', 'change']) el.addEventListener(eventType, () => events.push(`${el.id}:${eventType}`));
  const scan = scanDocument(doc);
  assert.equal(scan.ok, true);
  assert.deepEqual(roles(scan), ['confirmPassword', 'family', 'familyKana', 'given', 'givenKana', 'newPassword', 'username']);
  const result = fillScanned(doc, VALUES, { fillPassword: true });
  assert.equal(result.ok, true);
  assert.equal(queryOne(doc, '#a').value, '山田');
  assert.equal(queryOne(doc, '#b').value, '太郎');
  assert.equal(queryOne(doc, '#c').value, 'ヤマダ');
  assert.equal(queryOne(doc, '#d').value, 'タロウ');
  assert.equal(queryOne(doc, '#u').value, 'taro-abc123');
  assert.equal(queryOne(doc, '#p').value, VALUES.password);
  assert.equal(queryOne(doc, '#p2').value, VALUES.password);
  assert.equal(events.length, 14);
  assert.equal(submitted, false);
});

test('scan result is structured-cloneable and holds no secrets/values', () => {
  const doc = page(FULL);
  const scan = scanDocument(doc);
  structuredClone(scan);
  assert.ok(!JSON.stringify(scan).includes('Zz9'));
});

test('password fill is optional', () => {
  const doc = page(FULL);
  scanDocument(doc);
  fillScanned(doc, VALUES, { fillPassword: false });
  assert.equal(queryOne(doc, '#p').value, '');
  assert.equal(queryOne(doc, '#p2').value, '');
  assert.equal(queryOne(doc, '#u').value, 'taro-abc123');
});

test('login form is refused', () => {
  const doc = page(`<form><input autocomplete=username><input type=password autocomplete=current-password></form>`);
  const scan = scanDocument(doc);
  assert.equal(scan.ok, false);
  assert.equal(queryOne(doc, 'input').value, '');
});

test('change-password form (current + new) is refused', () => {
  const doc = page(`<form><input autocomplete=username><input id=o type=password autocomplete=current-password>
    <input type=password autocomplete=new-password></form>`);
  assert.equal(scanDocument(doc).ok, false);
});

test('login form next to signup form is left untouched', () => {
  const doc = page(`<form id=login><input id=lu autocomplete=username><input type=password autocomplete=current-password></form>${FULL}`);
  assert.equal(scanDocument(doc).ok, true);
  fillScanned(doc, VALUES, { fillPassword: true });
  assert.equal(queryOne(doc, '#lu').value, '');
  assert.equal(queryOne(doc, '#u').value, 'taro-abc123');
});

test('no new-password signal means no fill (even with matching labels)', () => {
  const doc = page(`<form><label for=a>姓</label><input id=a><input type=password></form>`);
  assert.equal(scanDocument(doc).ok, false);
});

test('two signup forms are ambiguous', () => {
  const doc = page(FULL.replace(/id=/g, 'data-x=') + FULL.replace(/id=/g, 'data-y='));
  const scan = scanDocument(doc);
  assert.equal(scan.ok, false);
});

test('negative labels: company, search, email, bare name, unrelated', () => {
  const doc = page(`<form>
    <label for=c>会社名</label><input id=c name=company>
    <input id=s type=search placeholder="検索">
    <input id=e type=email autocomplete=email>
    <input id=n name=name>
    <input id=o name=organization_name placeholder="Company name">
    <input id=k placeholder="ニックネーム">
    <input type=password autocomplete=new-password></form>`);
  const scan = scanDocument(doc);
  assert.equal(scan.ok, true);
  assert.deepEqual(roles(scan), ['newPassword']);
  fillScanned(doc, VALUES, { fillPassword: true });
  for (const id of ['c', 's', 'e', 'n', 'o', 'k']) assert.equal(queryOne(doc, '#' + id).value, '', id);
});

test('ambiguous: duplicate roles and conflicting label sources are skipped', () => {
  const doc = page(`<form>
    <input id=u1 autocomplete=username><input id=u2 autocomplete=username>
    <label for=x>姓</label><input id=x placeholder="名">
    <input id=g autocomplete=given-name>
    <input type=password autocomplete=new-password></form>`);
  const scan = scanDocument(doc);
  fillScanned(doc, VALUES, { fillPassword: false });
  assert.equal(queryOne(doc, '#u1').value, '');
  assert.equal(queryOne(doc, '#u2').value, '');
  assert.equal(queryOne(doc, '#x').value, '');
  assert.equal(queryOne(doc, '#g').value, '太郎');
  assert.ok(scan.skipped.length >= 3);
});

test('more than two new-password inputs: password not filled', () => {
  const doc = page(`<form><input autocomplete=username>${'<input type=password autocomplete=new-password>'.repeat(3)}</form>`);
  scanDocument(doc);
  fillScanned(doc, VALUES, { fillPassword: true });
  for (const passwordInput of doc.querySelectorAll('input[type=password]')) assert.equal(passwordInput.value, '');
});

test('password input without autocomplete token is not treated as new password', () => {
  const doc = page(`<form><input autocomplete=username><input id=p1 type=password autocomplete=new-password><input id=p3 type=password></form>`);
  scanDocument(doc);
  fillScanned(doc, VALUES, { fillPassword: true });
  assert.equal(queryOne(doc, '#p1').value, VALUES.password);
  assert.equal(queryOne(doc, '#p3').value, '');
});

test('non-empty values, including whitespace, are never overwritten', () => {
  const doc = page(FULL);
  queryOne(doc, '#a').value = ' ';
  queryOne(doc, '#u').value = 'mine';
  queryOne(doc, '#p').value = '\t';
  const scan = scanDocument(doc);
  assert.ok(scan.skipped.some((entry) => entry.reason === 'nonempty'));
  fillScanned(doc, VALUES, { fillPassword: true });
  assert.equal(queryOne(doc, '#a').value, ' ');
  assert.equal(queryOne(doc, '#u').value, 'mine');
  assert.equal(queryOne(doc, '#p').value, '\t');
  assert.equal(queryOne(doc, '#b').value, '太郎');
});

test('hidden / disabled / readonly / inert fields are skipped', () => {
  const doc = page(`<form>
    <input id=h1 autocomplete=given-name hidden>
    <input id=h2 autocomplete=given-name style="display:none">
    <div hidden><input id=h3 autocomplete=family-name></div>
    <input id=h4 autocomplete=family-name style="visibility:hidden">
    <input id=di autocomplete=username disabled>
    <input id=ro autocomplete=nickname readonly>
    <fieldset disabled><input id=fs autocomplete=name></fieldset>
    <div inert><input id=in autocomplete=name></div>
    <input id=rok autocomplete=username readonly>
    <input type=password autocomplete=new-password></form>`);
  const scan = scanDocument(doc);
  assert.equal(scan.ok, true);
  assert.deepEqual(roles(scan), ['newPassword']);
  fillScanned(doc, VALUES, { fillPassword: true });
  for (const id of ['h1', 'h2', 'h3', 'h4', 'di', 'ro', 'fs', 'in', 'rok']) assert.equal(queryOne(doc, '#' + id).value, '', id);
});

test('full name field only, vs split fields preferred when both exist', () => {
  let doc = page(`<form><label for=n>氏名</label><input id=n><input type=password autocomplete=new-password></form>`);
  scanDocument(doc); fillScanned(doc, VALUES, { fillPassword: false });
  assert.equal(queryOne(doc, '#n').value, '山田 太郎');

  doc = page(`<form><input id=n autocomplete=name><input id=f autocomplete=family-name><input id=g autocomplete=given-name>
    <input type=password autocomplete=new-password></form>`);
  scanDocument(doc); fillScanned(doc, VALUES, { fillPassword: false });
  assert.equal(queryOne(doc, '#n').value, '');
  assert.equal(queryOne(doc, '#f').value, '山田');
  assert.equal(queryOne(doc, '#g').value, '太郎');
});

test('kana: full kana field, hiragana label', () => {
  const doc = page(`<form><label for=k>フリガナ</label><input id=k>
    <label for=s>せい</label><input id=s><label for=m>めい</label><input id=m>
    <input type=password autocomplete=new-password></form>`);
  scanDocument(doc); fillScanned(doc, VALUES, { fillPassword: false });
  assert.equal(queryOne(doc, '#k').value, '');
  assert.equal(queryOne(doc, '#s').value, 'やまだ');
  assert.equal(queryOne(doc, '#m').value, 'たろう');
  const secondDoc = page(`<form><label for=k>フリガナ</label><input id=k><input type=password autocomplete=new-password></form>`);
  scanDocument(secondDoc); fillScanned(secondDoc, VALUES, { fillPassword: false });
  assert.equal(queryOne(secondDoc, '#k').value, 'ヤマダ タロウ');
});

test('English labels and autocomplete tokens with sections', () => {
  const doc = page(`<form><label>First name <input id=g name=fn></label><label>Last name<input id=f></label>
    <input id=u placeholder="Username"><input id=x autocomplete="section-a shipping given-name">
    <input type=password autocomplete=new-password></form>`);
  scanDocument(doc);
  fillScanned(doc, VALUES, { fillPassword: false });
  assert.equal(queryOne(doc, '#f').value, '山田');
  assert.equal(queryOne(doc, '#u').value, 'taro-abc123');
  assert.equal(queryOne(doc, '#g').value, '');
  assert.equal(queryOne(doc, '#x').value, '');
});

test('stale preview: mutation between scan and fill refuses everything', () => {
  const mutations = [
    (doc) => queryOne(doc, '#u').remove(),
    (doc) => queryOne(doc, '#a').setAttribute('autocomplete', 'username'),
    (doc) => { queryOne(doc, '#a').value = 'x'; },
    (doc) => { const extra = doc.createElement('input'); extra.setAttribute('autocomplete', 'username'); queryOne(doc, 'form').prepend(extra); },
    (doc) => queryOne(doc, '#b').setAttribute('hidden', ''),
    (doc) => queryOne(doc, '#p').setAttribute('autocomplete', 'current-password'),
    (doc) => { const clone = queryOne(doc, '#a').cloneNode(); clone.id = 'a'; queryOne(doc, '#a').replaceWith(clone); },
  ];
  for (const mutate of mutations) {
    const doc = page(FULL);
    scanDocument(doc);
    mutate(doc);
    const before = [...doc.querySelectorAll('input')].map((input) => input.value);
    const result = fillScanned(doc, VALUES, { fillPassword: true });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'stale');
    assert.deepEqual([...doc.querySelectorAll('input')].map((input) => input.value), before);
  }
});

test('fill without prior scan is refused; second fill does not overwrite', () => {
  const doc = page(FULL);
  assert.equal(fillScanned(doc, VALUES, { fillPassword: true }).reason, 'no-scan');
  scanDocument(doc);
  assert.equal(fillScanned(doc, VALUES, { fillPassword: true }).ok, true);
  const result = fillScanned(doc, { ...VALUES, username: 'other' }, { fillPassword: true });
  assert.equal(result.ok, false);
  assert.equal(queryOne(doc, '#u').value, 'taro-abc123');
});

test('external origins refused at scan and fill', () => {
  for (const url of ['https://localhost/', 'https://127.0.0.1:8769/', 'http://localhost.evil.com/', 'http://127.0.0.1.evil.com/',
    'http://evil-localhost.com/', 'http://localhost@evil.com/', 'http://example.com/', 'http://[::1]:8769/', 'http://0.0.0.0:8769/']) {
    const doc = page(FULL, url);
    const scan = scanDocument(doc);
    assert.equal(scan.ok, false, url);
    assert.equal(scan.reason, 'origin-not-allowed', url);
    assert.equal(fillScanned(doc, VALUES, { fillPassword: true }).ok, false);
    assert.equal(queryOne(doc, '#u').value, '');
  }
});

test('isAllowedLocation: loopback http, any port only', () => {
  const parse = (address) => new URL(address);
  for (const address of ['http://localhost/', 'http://localhost:3000/x', 'http://127.0.0.1:8769/', 'http://127.0.0.1:1/']) assert.equal(isAllowedLocation(parse(address)), true, address);
  for (const address of ['https://localhost/', 'http://127.0.0.2/', 'http://LOCALHOST.evil.com/', 'ftp://localhost/', 'http://user:pw@localhost/']) assert.equal(isAllowedLocation(parse(address)), false, address);
});

test('multistep: visible step filled, hidden step skipped (form-level signal)', () => {
  const doc = page(`<form><fieldset id=s1><input id=a autocomplete=family-name><input id=u autocomplete=username></fieldset>
    <fieldset id=s2 hidden><input id=p type=password autocomplete=new-password><input id=p2 type=password autocomplete=new-password></fieldset></form>`);
  assert.equal(scanDocument(doc).ok, true);
  fillScanned(doc, VALUES, { fillPassword: true });
  assert.equal(queryOne(doc, '#a').value, '山田');
  assert.equal(queryOne(doc, '#p').value, '');
});

test('attribute names never override a visible label that conflicts or is unrecognized', () => {
  const doc = page(`<form>
    <label for=e>メールアドレス</label><input id=e name=username>
    <label for=c>会社名</label><input id=c name=first_name>
    <input id=a name=last_name aria-label="部署名">
    <input id=pl name=username placeholder="you@example.com">
    <label for=m>名</label><input id=m name=last_name>
    <input type=password autocomplete=new-password></form>`);
  const scan = scanDocument(doc);
  assert.deepEqual(roles(scan), ['newPassword']);
  fillScanned(doc, VALUES, { fillPassword: true });
  for (const id of ['e', 'c', 'a', 'pl', 'm']) assert.equal(queryOne(doc, '#' + id).value, '', id);
});

test('attribute names still work alone, with matching labels, and autocomplete wins', () => {
  const doc = page(`<form>
    <label for=l>ユーザー名</label><input id=l name=username>
    <label for=f>姓</label><input id=f name=last_name>
    <label for=g>メールアドレス</label><input id=g name=first_name autocomplete=given-name>
    <input type=password autocomplete=new-password></form>`);
  scanDocument(doc);
  fillScanned(doc, VALUES, { fillPassword: false });
  assert.equal(queryOne(doc, '#f').value, '山田');
  assert.equal(queryOne(doc, '#g').value, '太郎');
  assert.equal(queryOne(doc, '#l').value, 'taro-abc123');
});

test('attribute-only role is still inferred when no label text exists', () => {
  const doc = page(`<form><input id=u name=username><input id=n name=first_name>
    <input type=password autocomplete=new-password></form>`);
  scanDocument(doc);
  fillScanned(doc, VALUES, { fillPassword: false });
  assert.equal(queryOne(doc, '#u').value, 'taro-abc123');
  assert.equal(queryOne(doc, '#n').value, '太郎');
});

test('password pair with one ineligible or nonempty member is skipped entirely', () => {
  const variants = [
    '<input id=p1 type=password autocomplete=new-password><input id=p2 type=password autocomplete=new-password hidden>',
    '<input id=p1 type=password autocomplete=new-password readonly><input id=p2 type=password autocomplete=new-password>',
    '<input id=p1 type=password autocomplete=new-password><input id=p2 type=password autocomplete=new-password disabled>',
    '<input id=p1 type=password autocomplete=new-password value=keep><input id=p2 type=password autocomplete=new-password>',
  ];
  for (const markup of variants) {
    const doc = page(`<form><input id=u autocomplete=username>${markup}</form>`);
    const scan = scanDocument(doc);
    assert.equal(scan.ok, true);
    assert.ok(!roles(scan).includes('newPassword'), markup);
    assert.ok(!roles(scan).includes('confirmPassword'), markup);
    fillScanned(doc, VALUES, { fillPassword: true });
    const expected = markup.includes('value=keep') ? 'keep' : '';
    assert.equal(queryOne(doc, '#p1').value, expected, markup);
    assert.equal(queryOne(doc, '#p2').value, '', markup);
  }
});

test('a single fresh password field is still filled', () => {
  const doc = page(`<form><input id=u autocomplete=username><input id=p1 type=password autocomplete=new-password></form>`);
  scanDocument(doc);
  fillScanned(doc, VALUES, { fillPassword: true });
  assert.equal(queryOne(doc, '#p1').value, VALUES.password);
});
