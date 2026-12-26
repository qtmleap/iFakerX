import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import * as analyzer from '../extension/src/analyzer.ts';
import { buildInlineScript } from '../extension/build.ts';
import { generateFormPassword, matchesPasswordConstraints } from '../extension/src/password-form.ts';
import { parsePasswordRules } from '../extension/src/password-rules.ts';
import { PHONE_DATA } from '../extension/phone-data.js';
import { createEmailSession } from '../experimental/hme/email-analyzer.ts';
import { fixture, loadClock, mountLoadForm, settle } from './helpers/standard-confirm.js';
import { allowed, basePolicy, features, open, stubSession } from './helpers/page-controller.js';

const { scanDocument, fillScanned, inspectDocument } = analyzer;
const NEW_PASSWORD = '<input id=password type=password autocomplete=new-password>';
const PASSWORD_ONLY = `<form>${NEW_PASSWORD}<button>登録</button></form>`;
const PREFECTURES = '<option value="13">東京都</option><option value="27">大阪府</option>';
const VALUES = { family: '山田', given: '太郎', fullName: '山田 太郎', familyKana: 'ヤマダ', givenKana: 'タロウ', fullKana: 'ヤマダ タロウ',
  username: 'taro-example', postalCode: '1000001', prefecture: '東京都', city: '千代田区', town: '千代田' };

function page(context, body, { url = 'http://127.0.0.1:8769/signup', head = '' } = {}) {
  const dom = new JSDOM(`<!doctype html><head>${head}</head><body>${body}</body>`, { url });
  context.after(() => dom.window.close());
  return dom.window.document;
}
const form = fields => `<form>${fields}${NEW_PASSWORD}</form>`;
const valueOf = (document, selector) => document.querySelector(selector).value;
function fill(document, values = VALUES, options = {}) {
  const scan = scanDocument(document);
  assert.equal(scan.ok, true, scan.reason);
  return { scan, result: fillScanned(document, values, options) };
}
async function phoneClock(context, offset = 12 * 3_600_000) {
  const original = Date.now;
  context.after(() => { Date.now = original; });
  Date.now = () => Date.parse(`${JSON.parse(PHONE_DATA.payload).asOf}T00:00:00+09:00`) + offset;
}
const until = async (condition) => { for (let turn = 0; turn < 200 && !condition(); turn++) await new Promise(resolve => setImmediate(resolve)); };

test('a password-only form asks only when the site option fills passwords', async () => {
  for (const trigger of ['focus', 'load']) for (const fillPassword of [false, true]) {
    const run = fixture({ markup: PASSWORD_ONLY, policy: { trigger, fillPassword } });
    await run.controller.start();
    if (trigger === 'focus') await run.touch('#password');
    await settle();
    const expected = fillPassword ? 1 : 0;
    assert.deepEqual([run.counts.generate, run.counts.confirm, run.counts.fill], [expected, expected, expected], `${trigger} ${fillPassword}`);
    assert.equal(run.document.querySelector('#password').value !== '', fillPassword);
  }
});

test('fields that every candidate value misses are not asked about', async () => {
  for (const [maxlength, expected] of [[1, 0], [20, 1]]) {
    const run = fixture({ markup: `<form><input id=family autocomplete=family-name maxlength=${maxlength}>${NEW_PASSWORD}</form>` });
    await run.controller.start(); await run.touch();
    assert.equal(run.counts.confirm, expected); assert.equal(run.counts.fill, expected);
  }
});

test('an address form is not asked about when no address could be loaded', async () => {
  for (const [address, expected] of [[() => Promise.reject(new Error('unavailable')), 0], [undefined, 1]]) {
    const run = fixture({ markup: `<form><input id=postal autocomplete=postal-code>${NEW_PASSWORD}</form>`, address });
    await run.controller.start(); await run.touch('#postal');
    assert.equal(run.counts.confirm, expected);
    assert.equal(valueOf(run.document, '#postal') !== '', expected === 1);
  }
});

test('a telephone-only form asks only with the option on and usable number data', async context => {
  const markup = form('<input id=tel autocomplete=tel>');
  for (const [fillTel, offset, expected] of [[false, 1000, 0], [true, 1000, 1], [true, 400 * 86_400_000, 0]]) {
    await phoneClock(context, offset);
    const run = fixture({ markup, policy: { fillTel } });
    await run.controller.start(); await run.touch('#tel');
    if (fillTel) await until(() => run.counts.confirm || run.counts.policy > 2);
    await settle();
    assert.equal(run.counts.confirm, expected, `${fillTel} ${offset}`);
    assert.equal(/^070\d{8}$/.test(valueOf(run.document, '#tel')), expected === 1);
  }
});

test('load keeps waiting past a form with nothing to fill and asks once for the usable one', async () => {
  const run = fixture({ markup: PASSWORD_ONLY, observe: true, policy: { trigger: 'load' } });
  const clock = loadClock(run);
  await run.controller.start();
  assert.equal(run.counts.confirm, 0);
  mountLoadForm(run);
  await clock.advance(500);
  assert.equal(run.counts.confirm, 1);
  assert.equal(run.counts.fill, 1);
  assert.equal(clock.pending, 0);
});

test('counting fillable fields writes nothing, keeps the pending scan and is bundled', context => {
  const document = page(context, form('<input id=family autocomplete=family-name>'));
  assert.equal(scanDocument(document).ok, true);
  const { entries } = inspectDocument(document);
  assert.equal(analyzer.countFillable(entries, VALUES), 1);
  assert.equal(analyzer.countFillable(entries, { ...VALUES, password: 'Abcdef234567' }, { fillPassword: true }), 2);
  assert.equal(analyzer.countFillable(entries, {}), 0);
  assert.equal(valueOf(document, '#family'), '');
  assert.equal(fillScanned(document, VALUES).ok, true);
  const script = buildInlineScript();
  assert.match(script, /(?<![\w$.])countFillable:/);
  assert.match(script, /\.countFillable\(/);
});

test('choices inside a wrapping or referenced label do not hide the prefecture', context => {
  const select = first => `<select id=pref>${first}${PREFECTURES}</select>`;
  for (const [markup, first] of [
    [value => `<label>都道府県${value}</label>`, '<option value="0">選択してください</option>'],
    [value => `<label>都道府県 <span>※必須</span>${value}</label>`, '<option value="">--</option>'],
    [value => `<div id=group>都道府県${value.replace('<select', '<select aria-labelledby=group')}</div>`, '<option>都道府県</option>'],
  ]) {
    const document = page(context, form(markup(select(first))));
    const { scan, result } = fill(document);
    assert.deepEqual(scan.fields.filter(field => field.role === 'prefecture').map(field => field.label.replace(/\s.*/s, '')), ['都道府県'], first);
    assert.equal(result.ok, true);
    assert.equal(valueOf(document, '#pref'), '13');
  }
});

test('the controller fills a prefecture wrapped in its own label', async () => {
  const run = fixture({ markup: `<form><input id=family autocomplete=family-name>
    <label>都道府県<select id=pref><option value="0">選択してください</option>${PREFECTURES}</select></label>${NEW_PASSWORD}</form>` });
  await run.controller.start(); await run.touch();
  assert.equal(run.counts.confirm, 1);
  assert.equal(valueOf(run.document, '#pref'), '13');
});

test('only a leading placeholder option counts as an empty prefecture', context => {
  const cases = [
    ['<option value="0">選択してください</option>', true], ['<option value="0">Choose</option>', true], ['<option>---</option>', true],
    ['<option>都道府県</option>', true], ['<option value="-1">▼都道府県を選択してください</option>', true], ['<option value=x>【お選びください】</option>', true],
    ['<option value="0">北海道</option>', false], ['<option>京都府</option>', false], ['<option value="1">Other</option>', false],
    ['<option value="9">青森県</option><option value="0" selected>選択してください</option>', false],
  ];
  for (const [options, empty] of cases) {
    const document = page(context, form(`<select id=pref autocomplete=address-level1>${options}${PREFECTURES}</select>`));
    const before = valueOf(document, '#pref');
    const { scan, result } = fill(document);
    assert.equal(result.ok, true);
    assert.equal(valueOf(document, '#pref'), empty ? '13' : before, options);
    assert.equal(scan.skipped.some(item => item.reason === 'nonempty'), !empty, options);
  }
});

const roleOf = (context, label, control = '<input id=field>') => {
  const document = page(context, form(`<input autocomplete=nickname><label for=field>${label}</label>${control}`));
  return inspectDocument(document).entries.find(entry => entry.el.id === 'field');
};

test('annotated Japanese labels resolve to the same role as the plain label', context => {
  for (const [role, labels] of Object.entries({
    family: ['姓 (全角)', '姓（漢字）', '姓（全角漢字）', '姓 ※必須', '姓【必須】（全角で入力）', '姓（全角・必須）'],
    given: ['名 (全角)', '名（漢字）'],
    fullName: ['氏名（全角）', 'お名前（全角）※必須'],
    familyKana: ['フリガナ（セイ）', 'セイ（全角カナ）', '姓（全角カタカナ）', '姓（全角ひらがな）', 'ふりがな（せい）'],
    givenKana: ['フリガナ（メイ）', 'メイ（全角カナ）', '名（全角カナ）'],
    fullKana: ['フリガナ（全角カナ）', '氏名（全角カタカナ）'],
    postal: ['郵便番号（半角数字）', '郵便番号（ハイフンなし）'],
    tel: ['携帯電話番号', '携帯電話番号（半角数字・ハイフンなし）', '電話番号（半角）※必須'],
    username: ['ユーザー名（半角英数字）'],
  })) for (const label of labels) assert.equal(roleOf(context, label)?.role, role, label);
  assert.equal(roleOf(context, '姓（全角ひらがな）').kana, 'hira');
  assert.equal(roleOf(context, 'フリガナ（全角で入力）').kana, 'kata');
});

test('annotations that change the meaning or the needed width stay unrecognized', context => {
  for (const label of ['姓（半角）', '姓（半角カナ）', 'フリガナ（半角ｶﾅ）', '氏名（半角英字）', '氏名（全角英字）', '電話番号（全角）', '郵便番号（ハイフンあり）',
    '姓（配偶者）', '氏名（カード名義）', '携帯電話番号（確認用）', '名（全角）を検索']) assert.equal(roleOf(context, label), undefined, label);
});

test('ご住所 is reported as unsupported and left alone', context => {
  const document = page(context, form('<label for=family>姓 (全角)</label><input id=family><label for=address>ご住所（全角）</label><input id=address>'));
  const { scan } = fill(document);
  assert.deepEqual(scan.skipped.map(item => [item.target, item.reason]), [['input#address', 'unsupported']]);
  assert.deepEqual([valueOf(document, '#family'), valueOf(document, '#address')], ['山田', '']);
});

test('annotated labels do not open login, payment or search forms', context => {
  for (const body of [
    `<form><h1>ログイン</h1><label for=u>ユーザー名（半角）</label><input id=u><input type=password autocomplete=current-password><button>ログイン</button></form>`,
    form('<label for=u>ユーザー名（半角）</label><input id=u><label for=c>現在のパスワード（半角英数字）</label><input id=c type=password>'),
    `<form><h1>お支払い</h1><label for=n>氏名（全角）</label><input id=n><input autocomplete=cc-number><button>支払う</button></form>`,
    `<form><h1>検索</h1><label for=n>氏名（全角）</label><input id=n><button>検索</button></form>`,
  ]) assert.equal(scanDocument(page(context, body)).ok, false, body);
});

const CONCEALED = ['style="opacity:0"', 'class=ghost', 'style="position:absolute;left:-9999px"', 'style="position:fixed;top:-5000px"',
  'style="position:absolute;clip:rect(0, 0, 0, 0)"', 'aria-hidden=true style="width:0;height:0"', 'tabindex=-1 style="height:1px"'];
const VISIBLE = ['', 'style="opacity:0.5"', 'aria-hidden=true', 'tabindex=-1', 'style="left:-9999px"', 'style="position:relative;left:-20px"', 'style="width:0"'];
const GHOST = '<style>.ghost{opacity:0}</style>';

test('concealed bot traps are skipped while the visible twin is filled', context => {
  const visible = '<input id=family autocomplete=family-name>';
  const check = (trap, concealed) => {
    const document = page(context, form(visible + trap), { head: GHOST });
    const { scan } = fill(document);
    assert.equal(valueOf(document, '#trap'), concealed ? '' : 'taro-example', trap);
    assert.equal(valueOf(document, '#family'), '山田');
    assert.deepEqual(scan.skipped.map(item => item.reason), concealed ? ['hidden'] : []);
  };
  for (const attributes of CONCEALED) check(`<input id=trap autocomplete=username ${attributes}>`, true);
  for (const attributes of VISIBLE) check(`<input id=trap autocomplete=username ${attributes}>`, false);
  check('<div style="position:absolute;left:-5000px"><input id=trap autocomplete=username></div>', true);
  check('<div aria-hidden=true style="height:0;overflow:hidden"><input id=trap autocomplete=username></div>', true);
});

test('a slider track shifted by its style keeps the slide that is on screen', context => {
  for (const [left, expected] of [[20, '山田'], [-1200, undefined]]) {
    const document = page(context, form('<div style="position:relative;left:-1200px"><input id=family autocomplete=family-name></div><input autocomplete=username>'));
    document.querySelector('#family').getBoundingClientRect = () => ({ left, top: 10, right: left + 200, bottom: 40, width: 200, height: 30 });
    fill(document);
    assert.equal(valueOf(document, '#family') || undefined, expected);
  }
});

test('concealed evidence still marks a form as payment or login', context => {
  for (const extra of ['<input autocomplete=cc-number style="opacity:0">', '<h1 style="opacity:0">ログイン</h1>', '<input type=password autocomplete=current-password style="opacity:0">']) {
    assert.equal(scanDocument(page(context, form(`<input autocomplete=username>${extra}`))).ok, false, extra);
  }
});

test('the hidden email session fills the visible address and never a concealed trap', context => {
  const run = (fields) => {
    const document = page(context, `<form><h1>Create account</h1>${fields}<input autocomplete=name>${NEW_PASSWORD}<button>Create account</button></form>`, { head: GHOST });
    document.defaultView.HTMLElement.prototype.getClientRects = () => [{ width: 120, height: 24 }];
    const session = createEmailSession({ document, inspectRegistration: inspectDocument });
    const token = session.scan();
    return { document, ok: token.ok && session.fill('sample@icloud.com', token).ok };
  };
  for (const attributes of CONCEALED) {
    assert.equal(run(`<input id=trap type=email ${attributes}>`).ok, false, attributes);
    const { document, ok } = run(`<input id=trap type=email name=mail2 ${attributes}><input id=email type=email>`);
    assert.equal(ok, true, attributes);
    assert.deepEqual([valueOf(document, '#email'), valueOf(document, '#trap')], ['sample@icloud.com', ''], attributes);
    assert.equal(run(`<input id=email type=email><input name=email_confirm type=email ${attributes}>`).ok, false, attributes);
  }
  assert.equal(run('<input id=email type=email><input id=trap type=email>').ok, false);
});

test('a control named action cannot hide the form target', context => {
  const open = (action, head = '') => {
    const document = page(context, `<form ${action}><input name=action autocomplete=username>${NEW_PASSWORD}</form>`, { head });
    // Browsers return the control for form.action here; jsdom does not implement named access on forms.
    Object.defineProperty(document.forms[0], 'action', { value: document.querySelector('[name=action]') });
    return scanDocument(document).ok;
  };
  for (const action of ['action="/login"', 'action="/checkout/"', 'action="http://127.0.0.1:8769/password/reset"']) assert.equal(open(action), false, action);
  for (const action of ['', 'action=""', 'action="/register"']) assert.equal(open(action), true, action);
  assert.equal(open('action="go"', '<base href="/login/">'), false);
});

const POLICY = { length: 12, digits: true, lowercase: true, uppercase: true, symbols: true };

test('required password classes hold with at most one consecutive character', () => {
  const zeros = { getRandomValues: buffer => buffer.fill(0) };
  for (const rules of ['required: upper; required: lower; required: digit; required: special; minlength: 8; maxlength: 8',
    'required: [ab]; required: [ba]; required: [a]; allowed: [ab]; minlength: 8', 'required: [2]; allowed: [23]; minlength: 32']) {
    const constraints = parsePasswordRules(`${rules}; max-consecutive: 1`);
    for (const source of [zeros, ...Array(100).fill(undefined)]) {
      const password = generateFormPassword(source, POLICY, constraints);
      assert.equal(typeof password, 'string', rules);
      assert.equal(matchesPasswordConstraints(password, constraints), true);
      assert.doesNotMatch(password, /(.)\1/);
    }
  }
});

test('overlapping required classes share a character when the maximum length is short', () => {
  // Wide classes picked first would take one character each and leave no room for the narrow ones.
  const narrow = [...'abcdefg'].map(character => `required: [${character}]`);
  const constraints = parsePasswordRules(['required: lower', 'required: [a-g]', 'required: [abcdefgh]', ...narrow, 'required: digit', 'maxlength: 8', 'max-consecutive: 1'].join('; '));
  for (let sample = 0; sample < 200; sample++) {
    const password = generateFormPassword(undefined, { ...POLICY, uppercase: false, symbols: false }, constraints);
    assert.equal(password?.length, 8);
    assert.equal(matchesPasswordConstraints(password, constraints), true);
  }
});

test('the manual fill writes the birthday it generated', async context => {
  const html = '<form><input id=family autocomplete=family-name><label for=birthday>生年月日</label><input id=birthday placeholder="YYYY/MM/DD">' + NEW_PASSWORD + '</form>';
  const page = await open(context, { html, session: stubSession(allowed(basePolicy())),
    loadFeatures: () => features({ generateCandidate: () => ({ family: '検証', birthday: '1990/01/31' }) }) });
  for (const action of ['generate', 'scan', 'fill']) assert.equal((await page.run(action)).ok, true, action);
  assert.deepEqual([valueOf(page.document, '#family'), valueOf(page.document, '#birthday')], ['検証', '1990/01/31']);
});
