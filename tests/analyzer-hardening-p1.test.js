import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { countFillable, fillScanned, inspectDocument, scanDocument } from '../extension/src/analyzer.ts';
import { isConcealed } from '../extension/src/analyzer-roles.ts';
import { hintConstraint } from '../extension/src/analyzer-values.ts';
import { createEmailSession } from '../experimental/hme/email-analyzer.ts';
import { generateCandidate } from '../extension/src/generator.ts';
import { generatePhoneCandidate } from '../extension/src/phone.ts';
import { PHONE_DATA } from '../extension/phone-data.js';

const VALUES = { family: '山田', given: '太郎', fullName: '山田 太郎', familyKana: 'ヤマダ', givenKana: 'タロウ', username: 'taro-abc123',
  birthday: '1990/01/02', postalCode: '1234567', prefecture: '東京都', city: '千代田区', town: '千代田', password: 'Zz9!Zz9!Zz9!Zz9!' };
const PASSWORD = '<input id=password type=password autocomplete=new-password>';

function open(context, fields, head = '') {
  const dom = new JSDOM(`<!doctype html><head>${head}</head><form><input id=user autocomplete=username>${fields}${PASSWORD}</form>`, { url: 'http://localhost:8770/signup' });
  context.after(() => dom.window.close());
  return dom.window.document;
}

// Scans and fills one page. `between` may change it after the scan. Returns the report and every value by id.
function run(context, fields, { values = VALUES, options = {}, between, head } = {}) {
  const document = open(context, fields, head);
  const scan = scanDocument(document);
  between?.(id => document.getElementById(id), document);
  const fill = fillScanned(document, values, options);
  const reasons = list => Object.fromEntries((list ?? []).map(item => [/#([\w-]+)/.exec(item.target)?.[1], item.reason]));
  return { document, scan, fill, scanned: reasons(scan.skipped), skipped: reasons(fill.skipped), roles: scan.fields.map(field => field.role),
    filled: (fill.filled ?? []).map(field => /#([\w-]+)/.exec(field.target)[1]),
    all: (...ids) => ids.map(id => document.getElementById(id)?.value) };
}

async function confirmedPhone(context) {
  const original = Date.now;
  context.after(() => { Date.now = original; });
  Date.now = () => Date.parse(JSON.parse(PHONE_DATA.payload).asOf + 'T12:00:00+09:00');
  return generatePhoneCandidate();
}

// 1. Ownership

const TOKENS = { family: 'family-name', given: 'given-name', full: 'name', postal: 'postal-code', city: 'address-level2', town: 'address-line1', user2: 'username' };
const PREFECTURE = '<select id=pref autocomplete="PREFIXaddress-level1"><option value="">-</option><option>東京都</option></select>';

test('shipping and billing tokens are refused for every role', context => {
  for (const scope of ['shipping', 'billing', 'section-x shipping']) {
    for (const [id, token] of Object.entries(TOKENS)) {
      const result = run(context, `<input id=${id} autocomplete="${scope} ${token}">`);
      assert.deepEqual([result.all(id), result.scanned[id]], [[''], 'unsupported'], `${scope} ${token}`);
    }
    const select = run(context, PREFECTURE.replace('PREFIX', `${scope} `));
    assert.deepEqual([select.all('pref'), select.scanned.pref], [[''], 'unsupported']);
  }
});

const PERSON = '<label for=f>姓</label><input id=f><input id=g autocomplete=given-name><label for=k>セイ</label><input id=k>' +
  '<input id=z autocomplete=postal-code><input id=c autocomplete=address-level2><input id=t autocomplete=address-line1>' + PREFECTURE.replace('PREFIX', '');
const PERSON_IDS = ['f', 'g', 'k', 'z', 'c', 't', 'pref'];

test('a group or heading about someone else covers every field in it', context => {
  const titles = ['配送先', 'お届け先', '請求先', 'お子様の情報', 'ご家族', '保護者', '勤務先', 'Shipping address', 'Billing', 'Delivery details', 'Recipient', 'Step 2: Delivery address'];
  for (const title of titles) for (const wrap of [
    body => `<fieldset><legend>${title}</legend>${body}</fieldset>`,
    body => `<div role=group aria-label="${title}"><div>${body}</div></div>`,
    body => `<section aria-labelledby=h><p id=h>${title}</p>${body}</section>`,
    body => `<h2>${title}</h2><h3>お名前</h3>${body}`,
    body => `<div><div><h3>${title}</h3></div><div>${body}</div></div>`,
  ]) {
    const result = run(context, wrap(PERSON));
    assert.deepEqual(result.all(...PERSON_IDS, 'user'), [...PERSON_IDS.map(() => ''), VALUES.username], wrap(title));
  }
});

test('names, labels and row headers of a control tell whose data it is', context => {
  for (const markup of [
    '<input id=x name=shipping_last_name autocomplete=family-name>', '<input id=x name="billingAddress.familyName" autocomplete=family-name>',
    '<input id=x name=ship_to_name autocomplete=name>', '<label for=x>お届け先 姓</label><input id=x autocomplete=family-name>',
    '<input id=x aria-label="Billing first name" autocomplete=given-name>', '<label for=x>保護者氏名</label><input id=x autocomplete=name>',
    '<table><tr><th>配送先氏名</th><td><input id=x autocomplete=name></td></tr></table>', '<dl><dt>お子様のお名前</dt><dd><input id=x autocomplete=name></dd></dl>',
    '<fieldset name=billing><input id=x autocomplete=family-name></fieldset>',
  ]) assert.deepEqual(run(context, markup).all('x', 'user'), ['', VALUES.username], markup);
});

test('the registrant is filled next to a separate block about someone else', context => {
  const own = PERSON.replaceAll('id=', 'id=own-').replaceAll('for=', 'for=own-');
  const expected = ['山田', '太郎', 'ヤマダ', '1234567', '千代田区', '千代田', '東京都'];
  for (const markup of [`${own}<fieldset><legend>配送先</legend>${PERSON}</fieldset>`, `<div><h3>Shipping address</h3>${PERSON}</div>${own}`,
    `<h3>お届け先</h3>${PERSON}<h3>会員情報</h3>${own}`]) {
    const result = run(context, markup);
    assert.deepEqual([result.all(...PERSON_IDS.map(id => `own-${id}`)), result.all(...PERSON_IDS)], [expected, PERSON_IDS.map(() => '')], markup);
  }
  const tokens = run(context, '<input id=a autocomplete=family-name><input id=b autocomplete="shipping family-name"><input id=z autocomplete=postal-code><input id=y autocomplete="billing postal-code">');
  assert.deepEqual(tokens.all('a', 'b', 'z', 'y'), ['山田', '', '1234567', '']);
  const unmarked = run(context, '<label for=a>姓</label><input id=a><input id=b autocomplete="shipping family-name">');
  assert.deepEqual([unmarked.all('a', 'b'), unmarked.scanned], [['', ''], { a: 'duplicate', b: 'unsupported' }]);
});

test('registration titles and ordinary words do not make a form foreign', context => {
  for (const title of ['会員登録（ご家族でお得）', 'Sign up for free delivery', 'お客様情報', '資料請求', 'Create your account']) {
    assert.deepEqual(run(context, `<h1>${title}</h1><fieldset><legend>${title}</legend>${PERSON}</fieldset>`).all('f', 'z'), ['山田', '1234567'], title);
  }
  assert.deepEqual(run(context, '<input id=x name=membership_name autocomplete=name>').all('x'), ['山田 太郎']);
});

test('a title that registers an address does not count as a registration', context => {
  for (const title of ['Register shipping address', 'Register new shipping address', 'Register another delivery address', 'Register new billing address', 'Registered shipping address']) {
    assert.deepEqual(run(context, `<h2>${title}</h2>${PERSON}`).all('f', 'z'), ['', ''], title);
  }
});

test('a scope that appears after the scan stops the fill', context => {
  const result = run(context, '<fieldset><legend>お客様</legend><input id=f autocomplete=family-name></fieldset>',
    { between: (id, document) => { document.querySelector('legend').textContent = '配送先'; } });
  assert.deepEqual([result.fill.reason, result.all('f', 'user')], ['stale', ['', '']]);
});

function email(context, fields, head) {
  const document = open(context, fields, head);
  document.defaultView.HTMLElement.prototype.getClientRects = () => [{ width: 120, height: 24 }];
  const session = createEmailSession({ document, inspectRegistration: inspectDocument });
  const token = session.scan();
  return { ok: token.ok && session.fill('sample@icloud.com', token).ok, value: id => document.getElementById(id).value };
}

test('the hidden email session refuses a shipping, billing or family address', context => {
  for (const other of ['<input id=other type=email autocomplete="shipping email">', '<input id=other type=email name=billing_email>',
    '<label for=other>Shipping email</label><input id=other type=email>', '<label for=other>メールアドレス（保護者）</label><input id=other type=email>',
    '<fieldset><legend>配送先</legend><input id=other type=email></fieldset>', '<div><h3>Billing</h3><input id=other type=email></div>']) {
    const alone = email(context, other);
    assert.deepEqual([alone.ok, alone.value('other')], [false, ''], other);
    const both = email(context, `<input id=own type=email>${other}`);
    assert.deepEqual([both.ok, both.value('own'), both.value('other')], [true, 'sample@icloud.com', ''], other);
  }
});

test('a prefecture in a text box is previewed and filled like any other address field', context => {
  for (const markup of ['<label for=p>都道府県</label><input id=p>', '<input id=p autocomplete="address-level1">']) {
    const group = `${markup}<input id=c autocomplete=address-level2>`;
    const document = open(context, group);
    const scan = scanDocument(document, { values: VALUES, options: {} });
    assert.deepEqual([scan.ok, scan.fields.find(field => field.role === 'prefecture')?.value], [true, VALUES.prefecture], markup);
    const report = fillScanned(document, VALUES, {});
    assert.deepEqual([report.ok, document.getElementById('p').value, document.getElementById('c').value], [true, VALUES.prefecture, VALUES.city], markup);
    const short = run(context, group.replace('id=p', 'id=p maxlength=2'));
    assert.deepEqual([short.fill.ok, short.all('p', 'c'), short.skipped.p], [true, ['', ''], 'incompatible'], markup);
  }
});

// 2. Concealed fields

const CONCEALING = ['clip-path:inset(50%)', 'clip-path:inset(100%)', 'clip-path:inset(0 50% 0 50% round 2px)', 'transform:translateX(-999px)', 'transform:translateY(-9999px)',
  'transform:translate(-9999px, 0)', 'transform:translate3d(0, -9999px, 0)', 'transform:matrix(1, 0, 0, 1, -9999, 0)', 'transform:translateX(9999px)', 'translate:-9999px 0',
  'margin-left:-9999px', 'margin-top:-9999px', 'position:absolute;right:-9999px', 'position:absolute;top:-500px', 'content-visibility:hidden'];
const HARMLESS = ['clip-path:inset(0)', 'clip-path:inset(10% 5%)', 'transform:translateX(-10px)', 'transform:matrix(1, 0, 0, 1, 0, 0)', 'transform:none', 'transform:translateX(-50%)',
  'margin-left:-12px', 'right:-9999px', 'position:relative;top:-4px', 'content-visibility:auto', 'overflow:hidden'];
const CLIPPED = ['overflow:hidden;height:0px', 'overflow:hidden;height:1px', 'overflow:hidden;width:0px', 'overflow:hidden;width:1px', 'overflow:hidden;max-height:0', 'overflow-y:hidden;height:0px'];

test('every way to conceal a trap is recognized, on the control and around it', context => {
  const traps = [...CONCEALING.flatMap(css => [`<input id=trap autocomplete=family-name style="${css}">`, `<div style="${css}"><input id=trap autocomplete=family-name></div>`]),
    ...CLIPPED.map(css => `<div style="${css}"><p><input id=trap autocomplete=family-name></p></div>`),
    '<details><summary>More</summary><input id=trap autocomplete=family-name></details>',
    '<details open><summary>More</summary><details><input id=trap autocomplete=family-name></details></details>'];
  for (const trap of traps) {
    const result = run(context, trap);
    assert.deepEqual([result.all('trap', 'user'), result.scanned.trap], [['', VALUES.username], 'hidden'], trap);
  }
  assert.deepEqual(run(context, '<input id=trap class=t autocomplete=family-name>', { head: '<style>.t{transform:translateX(-9999px)}</style>' }).all('trap'), ['']);
});

test('ordinary styles, open details and a summary stay fillable', context => {
  for (const markup of [...HARMLESS.map(css => `<div style="${css}"><input id=x autocomplete=family-name style="${css}"></div>`),
    '<details open><summary>More</summary><input id=x autocomplete=family-name></details>', '<details><summary><input id=x autocomplete=family-name></summary></details>',
    '<div style="height:0px"><input id=x autocomplete=family-name></div>', '<div style="overflow:hidden;height:0px;padding-bottom:60px"><input id=x autocomplete=family-name></div>',
    '<div style="overflow-x:hidden;height:0px"><input id=x autocomplete=family-name></div>',
  ]) assert.deepEqual(run(context, markup).all('x'), ['山田'], markup);
});

test('a shifted control that is on screen in the real layout is not concealed', context => {
  const document = open(context, '<div style="transform:translateX(-1200px)"><input id=x></div>');
  const control = document.getElementById('x');
  for (const [left, top, expected] of [[20, 10, false], [-1200, 10, true], [20, -900, true], [5000, 10, true]]) {
    control.getBoundingClientRect = () => ({ left, top, right: left + 200, bottom: top + 30, width: 200, height: 30 });
    assert.equal(isConcealed(control), expected, `${left},${top}`);
  }
});

test('a concealed trap never blocks the visible fields', context => {
  for (const css of ['clip-path:inset(50%)', 'transform:translateX(-9999px)', 'opacity:0']) {
    const trap = `style="${css}"`;
    const name = run(context, `<input id=trap name=last_name ${trap}><label for=n>氏名</label><input id=n>`);
    assert.deepEqual(name.all('trap', 'n'), ['', '山田 太郎'], css);
    const twin = run(context, `<input id=trap autocomplete=family-name ${trap}><input id=f autocomplete=family-name>`);
    assert.deepEqual(twin.all('trap', 'f'), ['', '山田'], css);
    const address = run(context, `<input id=trap autocomplete=address-level2 ${trap}><label for=both>市区町村</label><input id=both aria-label=町名 ${trap}>` +
      '<input id=z autocomplete=postal-code><input id=c autocomplete=address-level2>');
    assert.deepEqual(address.all('trap', 'both', 'z', 'c'), ['', '', '1234567', '千代田区'], css);
    const zips = run(context, `<div ${trap}><input id=a name=zip1><input id=b name=zip2></div><input id=z autocomplete=postal-code>`);
    assert.deepEqual([zips.all('a', 'b', 'z'), zips.scanned], [['', '', '1234567'], { a: 'hidden', b: 'hidden' }], css);
    const mail = email(context, `<input id=trap type=email ${trap}><input id=own type=email>`);
    assert.deepEqual([mail.ok, mail.value('own'), mail.value('trap')], [true, 'sample@icloud.com', ''], css);
  }
});

// 3. Rollback, 4. Conflicting labels

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => from + index);
const select = (id, from, to) => `<select id=${id}><option value="">--</option>${range(from, to).map(number => `<option value=${number}>${number}</option>`).join('')}</select>`;
const DATE = `<p>生年月日</p>${select('y', 1970, 2000)}年${select('m', 1, 12)}月${select('d', 1, 31)}日`;
const DATE_INPUTS = '<p>生年月日</p><input id=y>年<input id=m>月<input id=d>日';
const ZIP = '<input id=a name=zip1><input id=b name=zip2>';

test('a split group is rolled back when a later member can no longer be written', context => {
  const breaks = { disabled: el => { el.disabled = true; }, readonly: el => { el.readOnly = true; }, hidden: el => { el.hidden = true; }, removed: el => el.remove() };
  for (const [markup, ids] of [[ZIP, ['a', 'b']], [DATE, ['y', 'm', 'd']], [DATE_INPUTS, ['y', 'm', 'd']]]) {
    for (const [name, apply] of Object.entries(breaks)) for (const type of ['input', 'change']) for (const trigger of ids.slice(0, -1)) {
      if (name === 'readonly' && markup === DATE) continue;
      const events = [];
      const result = run(context, `<input id=f autocomplete=family-name>${markup}`, { between: (id, document) => {
        const last = id(ids.at(-1));
        id(trigger).addEventListener(type, () => { if (id(trigger).value) apply(last); });
        for (const kind of ['input', 'change']) document.addEventListener(kind, event => events.push(`${event.target.id}:${kind}:${event.target.value}`));
      } });
      const label = `${ids} ${name} ${type} ${trigger}`;
      assert.equal(result.fill.reason, 'stale', label);
      assert.deepEqual(result.all(...ids).map(value => value ?? ''), ids.map(() => ''), label);
      assert.deepEqual([result.filled.filter(id => ids.includes(id)), result.skipped[ids[0]]], [[], 'incomplete'], label);
      assert.deepEqual(events.slice(-2), [`${ids[0]}:input:`, `${ids[0]}:change:`], label);
    }
  }
});

test('a rollback keeps what the page wrote itself', context => {
  const result = run(context, DATE_INPUTS, { between: id => id('m').addEventListener('input', () => {
    if (id('m').value) { id('y').value = '1985'; id('d').disabled = true; }
  }) });
  assert.deepEqual([result.fill.reason, result.all('y', 'm', 'd')], ['stale', ['1985', '', '']]);
});

test('a later field that clears part of a finished group rolls the rest back', context => {
  const result = run(context, DATE + '<input id=c autocomplete=address-level2>', { between: id => id('c').addEventListener('change', () => { id('d').selectedIndex = 0; }) });
  assert.deepEqual([result.fill.reason, result.all('y', 'm', 'd', 'c')], ['stale', ['', '', '', '千代田区']]);
  assert.deepEqual(result.filled.filter(id => ['y', 'm', 'd'].includes(id)), []);
});

test('birthday tokens that contradict the visible units are refused as a whole', context => {
  const box = (id, part, extra = '') => `<input id=${id} autocomplete=bday-${part} ${extra}>`;
  const conflicts = [
    `${box('y', 'year')}年${box('m', 'day')}月${box('d', 'month')}日`,
    `<label>Year ${box('y', 'year')}</label><label>Month ${box('m', 'day')}</label><label>Day ${box('d', 'month')}</label>`,
    box('y', 'year') + box('m', 'day', 'aria-label=月') + box('d', 'month', 'aria-label=日'),
    box('y', 'year') + box('m', 'day', 'placeholder=MM') + box('d', 'month', 'placeholder=DD'),
    `<span>年</span>${box('y', 'year')}<span>月</span>${box('m', 'day')}<span>日</span>${box('d', 'month')}`,
    `<select id=y autocomplete=bday-year><option value="">年</option><option>1990</option></select><select id=m autocomplete=bday-day><option value="">月</option><option>1</option><option>2</option></select>` +
      '<select id=d autocomplete=bday-month><option value="">日</option><option>1</option><option>2</option></select>',
  ];
  for (const markup of conflicts) {
    const result = run(context, markup);
    assert.deepEqual([result.all('y', 'm', 'd', 'user'), result.scanned], [['', '', '', VALUES.username], { y: 'unsupported', m: 'unsupported', d: 'unsupported' }], markup);
    const swapped = markup.replace('bday-day', 'bday-x').replace('bday-month', 'bday-day').replace('bday-x', 'bday-month');
    assert.deepEqual(run(context, swapped).all('y', 'm', 'd').map(Number), [1990, 1, 2], swapped);
  }
});

// 5. Retained values

test('only values the page kept are reported as filled', context => {
  for (const type of ['input', 'change']) for (const [name, revert] of [['clears', () => ''], ['reverts', () => 'x']]) {
    const result = run(context, '<input id=f autocomplete=family-name><input id=g autocomplete=given-name>', { options: { fillPassword: true },
      between: id => id('f').addEventListener(type, () => { id('f').value = revert(); }) });
    assert.deepEqual([result.fill.ok, result.filled, result.skipped], [true, ['g', 'user', 'password'], { f: 'rejected' }], `${name} on ${type}`);
    for (const id of result.filled) assert.notEqual(result.all(id)[0], '', id);
  }
  const address = run(context, '<input id=z autocomplete=postal-code><input id=c autocomplete=address-level2>',
    { between: id => id('c').addEventListener('input', () => { id('c').value = ''; }) });
  assert.deepEqual([address.fill.ok, address.filled, address.all('z', 'c'), address.skipped], [false, ['user'], ['', ''], { c: 'rejected' }]);
  const split = run(context, ZIP, { between: id => id('b').addEventListener('input', () => { id('b').value = ''; }) });
  assert.deepEqual([split.fill.ok, split.filled, split.all('a', 'b'), split.skipped], [false, ['user'], ['', ''], { a: 'incomplete', b: 'rejected' }]);
});

test('a mask that only adds hyphens keeps the value', context => {
  const result = run(context, '<input id=z autocomplete=postal-code>', { between: id => id('z').addEventListener('input', () => { id('z').value = '123-4567'; }) });
  assert.deepEqual([result.fill.ok, result.filled.includes('z'), result.all('z')], [true, true, ['123-4567']]);
});

// 6. Split telephone numbers, lone first boxes, username hints, 名前

const boxes = (sizes, names = ['', '', '']) => ['a', 'b', 'c'].map((id, index) => `<input id=${id} type=tel ${names[index] && `name=${names[index]}`} ${sizes[index] && `maxlength=${sizes[index]}`}>`);
const COUNTED = ['tel1', 'tel2', 'tel3'];
const PHONES = {
  'one label': `<label for=a>電話番号</label>${boxes([3, 4, 4]).join('-')}`,
  'a caption': `<table><tr><th>携帯電話番号</th><td>${boxes([3, 4, 4]).join(' - ')}</td></tr></table>`,
  'counting names': boxes([3, 4, 4], COUNTED).join(''),
  'counting names without sizes under a caption': `<p>電話番号</p>${boxes(['', '', ''], ['phone[0]', 'phone[1]', 'phone[2]']).join('')}`,
  'example placeholders': '<p>電話番号</p><input id=a placeholder=090><input id=b placeholder=1234><input id=c placeholder=5678>',
  'three tel tokens': boxes([3, 4, 4]).join('').replaceAll('type=tel', 'type=tel autocomplete=tel'),
};

test('a telephone number in three boxes is filled only after the opt-in', async context => {
  const tel = await confirmedPhone(context);
  const values = { ...VALUES, tel };
  for (const [name, markup] of Object.entries(PHONES)) {
    const result = run(context, markup, { values, options: { fillTel: true } });
    assert.deepEqual([result.roles.filter(role => role === 'tel').length, result.all('a', 'b', 'c')], [3, [tel.slice(0, 3), tel.slice(3, 7), tel.slice(7)]], name);
    assert.deepEqual(run(context, markup, { values }).all('a', 'b', 'c'), ['', '', ''], name);
    const forged = run(context, markup, { values: { ...VALUES, tel: '09012345678' }, options: { fillTel: true } });
    assert.deepEqual([forged.all('a', 'b', 'c'), forged.skipped.c], [['', '', ''], 'phone-unavailable'], name);
    assert.equal(countFillable(inspectDocument(open(context, markup)).entries, { tel }, { fillTel: true }), 3);
  }
});

test('a split telephone number is written completely or not at all', async context => {
  const settings = { values: { ...VALUES, tel: await confirmedPhone(context) }, options: { fillTel: true } };
  const constrained = run(context, PHONES['one label'].replace('id=c', 'id=c pattern="[A-Z]+"'), settings);
  assert.deepEqual([constrained.all('a', 'b', 'c'), constrained.skipped], [['', '', ''], { a: 'incompatible', b: 'incompatible', c: 'incompatible' }]);
  const occupied = run(context, PHONES['one label'].replace('id=b', 'id=b value=9'), settings);
  assert.deepEqual([occupied.all('a', 'b', 'c'), occupied.scanned], [['', '9', ''], { a: 'incomplete', b: 'nonempty', c: 'incomplete' }]);
  const late = run(context, PHONES['one label'], { ...settings, between: id => id('b').addEventListener('change', () => { id('c').disabled = true; }) });
  assert.deepEqual([late.fill.reason, late.all('a', 'b', 'c')], ['stale', ['', '', '']]);
});

test('unclear or foreign telephone boxes stay empty', async context => {
  const settings = { values: { ...VALUES, tel: await confirmedPhone(context) }, options: { fillTel: true } };
  for (const markup of [
    boxes([3, 4, 4]).join(''), boxes(['', '', ''], COUNTED).join(''), `<label for=a>電話番号</label>${boxes([5, 4, 4]).join('')}`,
    `<label for=a>会員番号</label>${boxes([3, 4, 4], COUNTED).join('')}`, `<p>FAX番号</p>${boxes([3, 4, 4], ['fax1', 'fax2', 'fax3']).join('')}`,
    `<p>緊急連絡先 電話番号</p>${boxes([3, 4, 4]).join('')}`, `<fieldset><legend>配送先</legend>${PHONES['one label']}</fieldset>`,
    boxes([3, 4, 4], ['shipping_tel1', 'shipping_tel2', 'shipping_tel3']).join(''),
    ['1', '2', '3'].map((digit, index) => `<label for=${'abc'[index]}>電話番号${digit}</label>${boxes(['', '', ''], COUNTED)[index]}`).join(''),
  ]) assert.deepEqual(run(context, markup, settings).all('a', 'b', 'c', 'user'), ['', '', '', VALUES.username], markup);
});

test('a whole number is never written into the first of several nameless boxes', async context => {
  const tel = await confirmedPhone(context);
  const settings = { values: { ...VALUES, tel }, options: { fillTel: true } };
  for (const markup of ['<label for=a>電話番号</label><input id=a><input id=b><input id=c>', '<label for=a>電話番号</label><input id=a>-<input id=b>',
    '<label for=a>郵便番号</label><input id=a>-<input id=b><input id=c>', '<input id=a autocomplete=postal-code> － <input id=b placeholder=4567>']) {
    const result = run(context, markup, settings);
    assert.deepEqual([result.all('a', 'b'), result.scanned.a], [['', ''], 'unsupported'], markup);
  }
  for (const [markup, expected] of [
    ['<label for=a>電話番号</label><input id=a><label for=b>内線</label><input id=b>', tel], ['<label for=a>電話番号</label><input id=a maxlength=11><input id=b>', tel],
    ['<label for=a>電話番号</label><input id=a><input id=b style="opacity:0">', tel], ['<label for=a>電話番号</label><input id=a><input id=b type=checkbox>', tel],
    ['<label for=a>郵便番号</label><input id=a><input id=b autocomplete=address-level2>', '1234567'],
    ['<label for=a>郵便番号</label><input id=a placeholder=1234567><input id=b>', '1234567'],
  ]) assert.deepEqual(run(context, markup, settings).all('a'), [expected], markup);
});

const hinted = hint => `<div><div><label for=u>ユーザー名</label><input id=u></div></div><p>${hint}</p>`;
const UNDERSCORE = 'アルファベット、数字、_（アンダースコア）のみ使用可。';

test('generated usernames adapt to a hint and a manual one is refused', context => {
  const fill = (hint, username, options) => {
    const document = open(context, hinted(hint));
    document.getElementById('user').remove();
    scanDocument(document);
    const report = fillScanned(document, { ...VALUES, username }, options);
    return [document.getElementById('u').value, report.skipped.map(item => item.reason)];
  };
  assert.deepEqual(fill(UNDERSCORE, 'taro-abc123'), ['', ['incompatible']]);
  assert.match(fill(UNDERSCORE, 'taro-abc123', { generatedUsername: true })[0], /^taro_?abc123$/);
  for (const hint of ['半角英数字のみ', '半角英数字のみ使用可。', '半角英数のみ入力してください']) {
    assert.equal(hintConstraint(hint, 'username')?.plain, true, hint);
    for (const username of [generateCandidate({ usernameSeparator: '_' }).username, generateCandidate().username]) {
      assert.deepEqual(fill(hint, username), [username.replace(/[-_]/, ''), []], hint);
    }
  }
  assert.equal(hintConstraint('半角英数字のみ', 'newPassword'), null);
});

test('a plain 名前 label is a full name unless the parts are asked for', context => {
  assert.deepEqual(run(context, '<label for=n>名前</label><input id=n>').all('n'), ['山田 太郎']);
  const parts = run(context, '<label for=n>名前</label><input id=n><input id=f autocomplete=family-name>');
  assert.deepEqual([parts.all('n', 'f'), parts.scanned.n], [['', '山田'], 'redundant']);
});

test('a registration caption of another party does not exempt it', context => {
  const group = title => `<fieldset><legend>${title}</legend><input id=f autocomplete=family-name></fieldset>`;
  for (const title of ['緊急連絡先の新規登録', '配送先の新規登録', 'Shipping address registration', 'Emergency contact (required for registration)',
    'Registration - Emergency Contact', '会員登録（緊急連絡先）', '会員登録者の緊急連絡先', 'Sign up - Emergency contact', '会員登録（配送先）', 'Emergency contact registration',
    'Step 2: Registration - Shipping Address', '2. Registration - Billing Address', '2. Sign up - Recipient Details', '2. 会員登録（配送住所）',
    '会員登録 緊急 連絡先', '緊急時の連絡先', '緊急時連絡先', '緊急時のご連絡先']) {
    const result = run(context, group(title));
    assert.deepEqual([result.all('f'), result.filled.includes('f')], [[''], false], title);
  }
  for (const label of ['緊急時の連絡先', '緊急時連絡先', '緊急時のご連絡先']) {
    assert.deepEqual(run(context, `<label for=f>姓（${label}）</label><input id=f autocomplete=family-name>`).all('f'), [''], label);
  }
  for (const title of ['会員登録（ご家族でお得）', '1. 会員登録（ご家族でお得）', '2. 会員登録（ご家族でお得）', 'Sign up for free delivery',
    'Step 1: Sign up for free delivery', 'Register (Parent)', 'Register - Parent', 'Sign-up (Parent)', 'Create your profile (Parent)']) {
    assert.deepEqual(run(context, group(title)).all('f'), ['山田'], title);
  }
});
