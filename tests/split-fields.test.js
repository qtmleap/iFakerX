import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { scanDocument, fillScanned } from '../extension/src/analyzer.ts';

const PASSWORD = '<input type=password autocomplete=new-password>';
const VALUES = { family: '山田', birthday: '1990/01/02', postalCode: '1234567', prefecture: '東京都', city: '千代田区', town: '千代田' };
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => from + index);
const options = (numbers, { pad = 1, suffix = '', blank = '--', value = String } = {}) => (blank === null ? '' : `<option value="">${blank}</option>`) +
  numbers.map(number => `<option value="${value(number)}">${String(number).padStart(pad, '0')}${suffix}</option>`).join('');
const selects = (settings, names = ['y', 'm', 'd']) => [range(1970, 2000), range(1, 12), range(1, 31)]
  .map((numbers, index) => `<select id=${names[index]} name="${names[index]}">${options(numbers, settings)}</select>`);
const dated = parts => `<dl><dt>生年月日</dt><dd>${parts[0]}年${parts[1]}月${parts[2]}日</dd></dl>`;

// Fills one page and returns every value by id, with the skip reasons of the scan and the fill together.
function run(markup, { values = VALUES, prepare, between } = {}) {
  const dom = new JSDOM(`<form><input id=family autocomplete=family-name>${markup}${PASSWORD}</form>`, { url: 'http://localhost:8770/signup' });
  try {
    const { document } = dom.window;
    prepare?.(document);
    const events = [];
    document.addEventListener('change', event => events.push(event.target.id));
    const scan = scanDocument(document);
    between?.(document, dom.window);
    const fill = fillScanned(document, values);
    const held = new Map([...document.querySelectorAll('[id]')].map(element => [element.id, element.value]));
    const read = id => held.get(id);
    return { read, all: (...ids) => ids.map(read), events, fill, roles: scan.fields.map(field => field.role).filter(role => !['family', 'newPassword'].includes(role)),
      reasons: Object.fromEntries([...scan.skipped, ...fill.skipped ?? []].map(item => [/#([\w-]+)/.exec(item.target)?.[1], item.reason])) };
  } finally { dom.window.close(); }
}
const untouched = (markup, ids, settings) => assert.deepEqual(run(markup, settings).all(...ids), ids.map(() => ''), markup);

const ZIPS = {
  'numbered names': '<input id=a name=zip1><input id=b name=zip2>',
  'numbered names with lengths and a hyphen': '<input id=a name=postal1 maxlength=3>-<input id=b name=postal2 maxlength=4>',
  'postcode names, type tel': '<input id=a name=postcode1 type=tel> － <input id=b name=postcode2 type=tel>',
  'nested and camel-case names': '<input id=a name="user[zipCode1]"><input id=b name="user[zipCode2]">',
  'indexed names': '<input id=a name="zip[0]"><input id=b name="zip[1]">',
  'one label': '<label for=a>郵便番号</label><input id=a maxlength=3><input id=b maxlength=4>',
  'a wrapping label': '<label>郵便番号 <input id=a maxlength=3>-<input id=b maxlength=4></label>',
  'a table heading': '<table><tr><th>郵便番号<span>必須</span></th><td>〒<input id=a maxlength=3>-<input id=b maxlength=4></td></tr></table>',
  'a legend': '<fieldset><legend>郵便番号</legend><input id=a maxlength=3><input id=b maxlength=4></fieldset>',
  'a named group': '<div role=group aria-label=郵便番号><input id=a maxlength=3><input id=b maxlength=4></div>',
  'described halves': '<input id=a aria-label="郵便番号 上3桁" maxlength=3><input id=b aria-label="郵便番号 下4桁" maxlength=4>',
  'autocomplete on both': '<input id=a autocomplete=postal-code maxlength=3><input id=b autocomplete=postal-code maxlength=4>',
  'example placeholders': '<input id=a name=zip1 placeholder=123><input id=b name=zip2 placeholder="例: 4567">'
};
for (const [name, markup] of Object.entries(ZIPS)) test(`split postal code: ${name}`, () => {
  const result = run(markup);
  assert.deepEqual([result.roles, result.all('a', 'b'), result.events], [['postal', 'postal'], ['123', '4567'], ['family', 'a', 'b']]);
});

test('split postal code: leading zeros survive and the address stays coherent', () => {
  const address = ZIPS['numbered names'] + '<input id=c autocomplete=address-level2><input id=t autocomplete=address-line1>';
  assert.deepEqual(run(address, { values: { ...VALUES, postalCode: '0010001' } }).all('a', 'b', 'c', 't'), ['001', '0001', '千代田区', '千代田']);
  assert.deepEqual(run(address.replace('id=b', 'id=b value=9')).all('a', 'b', 'c', 't'), ['', '9', '', '']);
});

test('split postal code: one unavailable half skips both', () => {
  for (const [half, other] of [['a', 'b'], ['b', 'a']]) {
    for (const [attribute, value, reason] of [['value', '9', 'nonempty'], ['readonly', '', 'readonly'], ['disabled', '', 'disabled'], ['hidden', '', 'hidden']]) {
      const result = run(ZIPS['numbered names'], { prepare: document => document.getElementById(half).setAttribute(attribute, value) });
      assert.deepEqual([result.read(half), result.read(other), result.reasons[half], result.reasons[other]], [value, '', reason, 'incomplete'], `${half} ${attribute}`);
      assert.equal(result.read('family'), '山田');
    }
  }
});

test('split postal code: a constraint only one half violates skips both', () => {
  for (const [half, attribute, value] of [['a', 'maxlength', '2'], ['b', 'maxlength', '3'], ['b', 'minlength', '5'], ['a', 'pattern', '[A-Z]+'], ['b', 'pattern', '[']]) {
    const result = run(ZIPS['numbered names'], { prepare: document => document.getElementById(half).setAttribute(attribute, value) });
    assert.deepEqual([result.all('a', 'b'), result.reasons.a, result.reasons.b, result.read('family')], [['', ''], 'incompatible', 'incompatible', '山田'], `${half} ${attribute}`);
  }
  for (const postalCode of ['123-4567', '123456', '']) untouched(ZIPS['numbered names'], ['a', 'b'], { values: { ...VALUES, postalCode } });
});

test('split postal code: ambiguous pairs stay untouched', () => {
  for (const markup of [
    '<input id=a maxlength=3><input id=b maxlength=4>',
    '<label for=a>電話番号</label><input id=a maxlength=3><input id=b maxlength=4>',
    '<label for=a>会員番号</label><input id=a name=zip1><input id=b name=zip2>',
    '<label for=a>郵便番号</label><input id=a maxlength=4><input id=b maxlength=3>',
    '<label for=a>郵便番号</label><input id=a maxlength=3><label for=b>内線番号</label><input id=b maxlength=4>',
    '<label for=a>郵便番号</label><input id=a maxlength=3><input id=x><input id=b maxlength=4>',
    '<input id=a name=zip1 maxlength=7><input id=b name=zip2 maxlength=7>',
    '<input id=a name=zip1 placeholder=1234567><input id=b name=zip2>',
    '<input id=a name=shipping_zip1><input id=b name=shipping_zip2>',
    '<p>お届け先 郵便番号</p><input id=a name=zip1><input id=b name=zip2>',
    '<input id=a name=zip1 autocomplete="shipping postal-code" maxlength=3><input id=b name=zip2 autocomplete="shipping postal-code" maxlength=4>',
    '<input id=a name=home_zip1><input id=b name=work_zip2>',
    ZIPS['numbered names'] + '<input name=zip1><input name=zip2>',
    ZIPS['numbered names'] + '<input autocomplete=postal-code>'
  ]) untouched(markup, ['a', 'b']);
});

test('date input: a stated birthday is filled as an ISO date', () => {
  for (const markup of ['<input id=a type=date autocomplete=bday>', '<label for=a>生年月日</label><input id=a type=date>', '<input id=a type=date aria-label=誕生日>',
    '<label>Date of birth <input id=a type=date></label>', '<input id=a type=date autocomplete=bday min=1990-01-02 max=1990-01-02>']) {
    const result = run(markup);
    assert.deepEqual([result.roles, result.read('a')], [['birthday'], '1990-01-02'], markup);
  }
});

test('date input: other dates, limits and existing values are respected', () => {
  for (const markup of ['<input id=a type=date>', '<input id=a type=date name=birthday>', '<label for=a>配送希望日</label><input id=a type=date>',
    '<label for=a>予約日</label><input id=a type=date autocomplete=bday>', '<input id=a type=date autocomplete="shipping bday">',
    '<label for=a>姓</label><input id=a type=date>']) untouched(markup, ['a']);
  for (const limit of ['min=1990-01-03', 'max=1990-01-01']) {
    const result = run(`<input id=a type=date autocomplete=bday ${limit}>`);
    assert.deepEqual([result.read('a'), result.reasons.a, result.read('family')], ['', 'incompatible', '山田']);
  }
  assert.equal(run('<input id=a type=date autocomplete=bday value=1980-05-05>').read('a'), '1980-05-05');
  untouched('<input id=a type=date autocomplete=bday><input id=b autocomplete=bday placeholder=YYYY/MM/DD>', ['a', 'b']);
});

const names = ['birth_year', 'birth_month', 'birth_day'];
const BIRTHDAYS = {
  'captioned selects': [dated(selects()), ['1990', '1', '2']],
  'zero-padded options': [dated(selects({ pad: 2, value: number => String(number).padStart(2, '0') })), ['1990', '01', '02']],
  'options with units': [dated(selects({ suffix: '年' }).slice(0, 1).concat(selects({ suffix: '月' })[1], selects({ suffix: '日' })[2])), ['1990', '1', '2']],
  'zero-based months follow the shown text': [dated([selects()[0], selects({ value: number => number - 1 })[1], selects()[2]]), ['1990', '0', '2']],
  'units as the first option': ['<p>生年月日</p>' + selects({ blank: '年' })[0] + selects({ blank: '月' })[1] + selects({ blank: '日' })[2], ['1990', '1', '2']],
  'autocomplete tokens': ['<input id=y autocomplete=bday-year><input id=m autocomplete=bday-month><input id=d autocomplete=bday-day>', ['1990', '1', '2']],
  'text inputs': [dated(['<input id=y maxlength=4>', '<input id=m maxlength=2>', '<input id=d maxlength=2>']), ['1990', '1', '2']],
  'padding from the placeholder': [dated(['<input id=y placeholder=YYYY>', '<input id=m placeholder=MM>', '<input id=d placeholder=DD>']), ['1990', '01', '02']],
  'padding from the constraints': [dated(['<input id=y>', '<input id=m minlength=2>', '<input id=d pattern="[0-9]{2}">']), ['1990', '01', '02']],
  'number inputs': [dated(['<input id=y type=number min=1900 max=2020>', '<input id=m type=number min=1 max=12>', '<input id=d type=number min=1 max=31>']), ['1990', '1', '2']],
  'one label per control': ['<label>Birth month <input id=m></label><label>Day <input id=d></label><label>Year <input id=y></label>', ['1990', '1', '2']],
  'a legend and separators': ['<fieldset><legend>生年月日（西暦）</legend><input id=y name=year>/<input id=m name=month>/<input id=d name=day></fieldset>', ['1990', '1', '2']]
};
for (const [name, [markup, expected]] of Object.entries(BIRTHDAYS)) test(`split birthday: ${name}`, () => {
  const result = run(markup);
  assert.deepEqual([result.roles, result.all('y', 'm', 'd'), result.events], [['birthday', 'birthday', 'birthday'], expected, ['family', 'y', 'm', 'd']]);
});

test('split birthday: descriptive names need no caption', () => {
  for (const ids of [names, ['birthYear', 'birthMonth', 'birthDay'], ['birthday_year', 'birthday_month', 'birthday_day'],
    ['birthyear', 'birthmonth', 'birthday'], ['user_birthday_1i', 'user_birthday_2i', 'user_birthday_3i']]) {
    assert.deepEqual(run(selects({}, ids).join('')).all(...ids), ['1990', '1', '2'], ids.join());
  }
});

test('split birthday: one unavailable part skips all three', () => {
  for (const markup of [dated(selects()), BIRTHDAYS['text inputs'][0]]) for (const id of ['y', 'm', 'd']) {
    const value = id === 'y' ? '1985' : '5';
    const filled = run(markup, { prepare: document => { document.getElementById(id).value = value; } });
    assert.deepEqual(filled.all('y', 'm', 'd'), ['y', 'm', 'd'].map(other => other === id ? value : ''));
    assert.equal(filled.reasons[id], 'nonempty');
    const disabled = run(markup, { prepare: document => { document.getElementById(id).disabled = true; } });
    assert.deepEqual([disabled.all('y', 'm', 'd'), disabled.reasons[id]], [['', '', ''], 'disabled']);
  }
  const preset = run(dated(selects({ blank: null })));
  assert.deepEqual(preset.all('y', 'm', 'd'), ['1970', '1', '1'], 'A list without a placeholder already has a value');
});

test('split birthday: a part without a matching option or range skips all three', () => {
  for (const [markup, reason] of [
    [dated([`<select id=y>${options(range(1995, 2000))}</select>`, ...selects().slice(1)]), 'no-option'],
    [dated([...selects().slice(0, 2), `<select id=d>${options([1, 2, 2, 3])}</select>`]), 'no-option'],
    [dated([selects()[0], selects()[1].replace('value="1"', 'value="1" disabled'), selects()[2]]), 'no-option'],
    [dated(['<input id=y maxlength=2>', '<input id=m>', '<input id=d>']), 'incompatible'],
    [dated(['<input id=y type=number min=1995>', '<input id=m>', '<input id=d>']), 'incompatible']
  ]) {
    const result = run(markup);
    assert.deepEqual([result.all('y', 'm', 'd'), result.reasons.y, result.reasons.m, result.reasons.d, result.read('family')], [['', '', ''], reason, reason, reason, '山田']);
  }
  for (const birthday of ['1990/02/30', '1990-01-02', '']) untouched(dated(selects()), ['y', 'm', 'd'], { values: { ...VALUES, birthday } });
});

test('split birthday: other dates and ambiguous groups stay untouched', () => {
  const [year, month, day] = selects();
  for (const markup of [
    selects().join(''), dated(selects()).replace('生年月日', '配送希望日'), dated(selects()).replace('生年月日', 'お子様の生年月日'),
    '<p>配送希望日</p>' + selects({}, ['y', 'm', 'd']).map((select, index) => select.replace(/name="\w+"/, `name=${names[index]}`)).join(''),
    '<p>生年月日</p>' + year + month + '<input id=x>' + day,
    '<p>生年月日</p>' + year + '年' + month + '月<label for=d>血液型</label>' + day,
    `<p>生年月日</p><select id=era><option>昭和</option><option>平成</option></select>${year}年${month}月${day}日`,
    '<p>有効期限</p>' + BIRTHDAYS['autocomplete tokens'][0],
    dated(selects()) + dated(selects({}, ['y2', 'm2', 'd2'])),
    dated(selects()) + '<input type=date autocomplete=bday>',
    BIRTHDAYS['autocomplete tokens'][0].replaceAll('=bday', '="billing bday').replaceAll('>', '">')
  ]) untouched(markup, ['y', 'm', 'd']);
});

test('split birthday: a day list rebuilt for the chosen month is still filled', () => {
  const result = run(dated(selects()), { between: document => document.querySelector('#m').addEventListener('change', () => {
    document.querySelector('#d').innerHTML = options(range(1, 28));
  }) });
  assert.deepEqual([result.fill.ok, result.all('y', 'm', 'd')], [true, ['1990', '1', '2']]);
});

test('split values: a change made by an earlier field stops the whole group before its first write', () => {
  for (const [markup, ids] of [[ZIPS['numbered names'], ['a', 'b']], [dated(selects()), ['y', 'm', 'd']]]) {
    const result = run(markup, { between: document => document.querySelector('#family').addEventListener('input', () => {
      document.getElementById(ids.at(-1)).disabled = true;
    }) });
    assert.deepEqual([result.fill.reason, result.all(...ids)], ['stale', ids.map(() => '')]);
  }
});

test('split values: a group that changed its meaning after the scan is not written', () => {
  const zip = run(ZIPS['one label'], { between: document => { document.querySelector('label').textContent = '会員番号'; } });
  assert.deepEqual([zip.fill.reason, zip.all('a', 'b')], ['stale', ['', '']]);
  const date = run(dated(selects()), { between: document => { document.querySelector('dt').textContent = '入社日'; } });
  assert.deepEqual([date.fill.reason, date.all('y', 'm', 'd', 'family')], ['stale', ['', '', '', '']]);
});

test('split birthday: a selected first option that states a choice is kept', () => {
  for (const [value, text] of [['private', '非公開'], ['private', '回答しない'], ['0', '非公開'], ['none', '指定なし']]) {
    const markup = dated(selects()).replace('<option value="">--</option>', `<option value="${value}" selected>${text}</option>`);
    const result = run(markup);
    assert.deepEqual([result.all('y', 'm', 'd'), result.reasons.y], [[value, '', ''], 'nonempty'], text);
  }
  const shared = ['-', '--', '----', '選択してください', '▼選択', 'Select', '未選択'].map(blank => [blank, blank, blank]);
  for (const blanks of [...shared, ['年', '月', '日'], ['Year', 'Month', 'Day'], ['YYYY', 'MM', 'DD'], ['年を選択', '月を選択', '日を選択']]) {
    const lists = selects().map((select, index) => select.replace('value="">--<', `value="0">${blanks[index]}<`));
    assert.deepEqual(run(dated(lists)).all('y', 'm', 'd'), ['1990', '1', '2'], blanks.join());
  }
});

test('split values: another person or place around the group or on a control skips it', () => {
  const tokens = BIRTHDAYS['autocomplete tokens'][0];
  const named = selects({}, names).join('');
  for (const markup of [
    `<div role=group aria-label=お子様の生年月日>${tokens}</div>`,
    `<div role=group aria-label=保護者><fieldset><legend>生年月日</legend>${selects().join('')}</fieldset></div>`,
    `<fieldset><legend>配偶者の情報</legend><p>生年月日</p>${named}</fieldset>`,
    `<div role=group aria-labelledby=h><h3 id=h>Guardian</h3>${tokens}</div>`,
    `<p>Parent's date of birth</p>${named}`,
    tokens.replace('id=d', 'id=d aria-label="子供の日"'),
    tokens.replace('id=m', 'id=m name=kidBirthMonth'),
    `<h3>お子様</h3>${dated(selects())}`,
    `<div role=heading><span>保護者</span>の方</div>${tokens}`,
  ]) untouched(markup, markup.includes('birth_year') ? names : ['y', 'm', 'd']);
  const pair = '<input id=a maxlength=3><input id=b maxlength=4>';
  const labelled = `<label for=a>郵便番号</label>${pair}`;
  for (const markup of [
    '<label for=a>郵便番号</label><input id=a name=shipping_zip1 maxlength=3><input id=b name=shipping_zip2 maxlength=4>',
    labelled.replace('id=b', 'id=b name=deliveryZip2'),
    labelled.replace('id=a', 'id=a autocomplete="work postal-code"'),
    labelled.replace('id=b', 'id=b aria-label="郵便番号 送付先"'),
    `<div role=group aria-label=勤務先>${labelled}</div>`,
    `<fieldset><legend>請求先</legend>${labelled}</fieldset>`,
    `<p>Office</p><input id=a name=zip1><input id=b name=zip2>`,
    '<label for=a>郵便番号</label><input id=a name=shipping_zip1><input id=b name=shipping_zip2>',
    '<div role=group aria-label=勤務先><label for=a>郵便番号</label><input id=a name=zip1><input id=b name=zip2></div>',
    `<h3>お届け先</h3>${labelled}`,
    `<h3>お届け先</h3><label for=a>郵便番号</label><input id=a name=zip1><input id=b name=zip2>`,
    labelled.replace('id=a', 'id=a name=workzip1')
  ]) untouched(markup, ['a', 'b']);
  const late = run(ZIPS['numbered names'], { between: document => { document.getElementById('b').setAttribute('aria-label', '送付先'); } });
  assert.deepEqual([late.fill.reason, late.all('a', 'b')], ['stale', ['', '']]);
});

test('split values: a section about the form itself does not make a group foreign', () => {
  for (const title of ['ご契約者情報', 'ご入会者情報', 'ご予約者様', 'ご希望の会員情報', '資料請求']) {
    for (const wrap of [body => `<fieldset><legend>${title}</legend>${body}</fieldset>`, body => `<h2>${title}</h2>${body}`]) {
      assert.deepEqual(run(wrap(dated(selects()))).all('y', 'm', 'd'), ['1990', '1', '2'], title);
      const address = ZIPS['one label'] + '<input id=c autocomplete=address-level2><input id=t autocomplete=address-line1>';
      assert.deepEqual(run(wrap(address)).all('a', 'b', 'c', 't'), ['123', '4567', '千代田区', '千代田'], title);
    }
  }
  assert.deepEqual(run(`<h2>お客様情報</h2>${ZIPS['numbered names']}`).all('a', 'b'), ['123', '4567']);
});

test('date and number inputs: a value off the step is not written', () => {
  const single = attributes => `<input id=a type=date autocomplete=bday ${attributes}>`;
  for (const attributes of ['min=1990-01-01 step=7', 'step=365']) {
    const result = run(single(attributes), { prepare: document => {
      const probe = document.getElementById('a').cloneNode();
      probe.value = '1990-01-02';
      assert.equal(probe.validity.stepMismatch, true, attributes);
    } });
    assert.deepEqual([result.read('a'), result.reasons.a, result.read('family')], ['', 'incompatible', '山田'], attributes);
  }
  for (const attributes of ['min=1990-01-02 step=7', 'min=1989-12-26 step=7', 'step=any', 'min=1990-01-01 step=ANY', 'step=0', 'step=-7', 'step=x']) {
    assert.equal(run(single(attributes)).read('a'), '1990-01-02', attributes);
  }
  const parts = year => dated([`<input id=y type=number ${year}>`, '<input id=m>', '<input id=d>']);
  for (const [year, birthday] of [['min=1900 step=5', '1991/01/02'], ['step=4', '1990/01/02']]) {
    const result = run(parts(year), { values: { ...VALUES, birthday } });
    assert.deepEqual([result.all('y', 'm', 'd'), result.reasons.y, result.reasons.m, result.reasons.d], [['', '', ''], 'incompatible', 'incompatible', 'incompatible'], year);
  }
  for (const year of ['min=1900 step=5', 'step=any', 'step=0', 'min=1990 step=0.1', 'min=1989.7 step=0.1']) {
    assert.equal(run(parts(year)).read('y'), '1990', year);
  }
  const dateBase = run(single('value=1990-01-01 step=7'), { prepare: document => { document.getElementById('a').value = ''; } });
  assert.deepEqual([dateBase.read('a'), dateBase.reasons.a], ['', 'incompatible']);
  const numBase = run(parts('value=1901 step=5'), { prepare: document => { document.getElementById('y').value = ''; } });
  assert.deepEqual([numBase.all('y', 'm', 'd'), numBase.reasons.y], [['', '', ''], 'incompatible']);
});
