// Pages that replace a control while a fill is running, and text boxes whose label contradicts their token.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { fillScanned, scanDocument } from '../extension/src/analyzer.ts';
import { isEmailLabel } from '../extension/src/analyzer-roles.ts';
import { signupContext } from '../extension/src/analyzer-signup.ts';
import { buildHmeScripts } from '../experimental/hme/build.ts';

const VALUES = { family: '山田', given: '太郎', username: 'taro-abc123', birthday: '1990/01/02', postalCode: '1234567', prefecture: '東京都', city: '千代田区', town: '千代田', password: 'Zz9!Zz9!Zz9!Zz9!' };
const PASSWORD = '<input id=password type=password autocomplete=new-password>';
const ZIP = '<input id=a name=zip1><input id=b name=zip2>';
const DATE = '<p>生年月日</p><input id=y>年<input id=m>月<input id=d>日';
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => `<option value=${from + index}>${from + index}</option>`).join('');
const DATE_SELECTS = `<p>生年月日</p><select id=y><option value="">--</option>${range(1980, 2000)}</select>年` +
  `<select id=m><option value="">--</option>${range(1, 12)}</select>月<select id=d><option value="">--</option>${range(1, 31)}</select>日`;
const NAMES = '<input id=f autocomplete=family-name><input id=g autocomplete=given-name>';

// Scans, lets `prepare` attach the page's own scripts, then fills. Lists every control by id.
function run(context, fields, prepare, options) {
  const { window } = new JSDOM(`<!doctype html><form id=signup>${fields}${PASSWORD}</form><form id=elsewhere></form>`, { url: 'http://localhost:8770/signup' });
  context.after(() => window.close());
  const { document } = window;
  const id = name => document.getElementById(name);
  const originals = Object.fromEntries([...document.querySelectorAll('input, select')].map(control => [control.id, control]));
  const scan = scanDocument(document);
  prepare?.(id, document);
  const report = fillScanned(document, VALUES, options);
  const nameOf = item => /#(\w+)/.exec(item.target)?.[1] ?? 'unnamed';
  return { scan, originals, ok: report.ok, filled: report.filled.map(nameOf), skipped: Object.fromEntries(report.skipped.map(item => [nameOf(item), item.reason])),
    values: (...names) => names.map(name => id(name).value) };
}

// A framework renders the control anew. A plain clone would keep the value.
function renderAgain(control) {
  const copy = control.cloneNode(true);
  copy.value = '';
  control.replaceWith(copy);
}

const DETACHING = {
  replaced: renderAgain,
  'moved to another form': (control, document) => { renderAgain(control); control.removeAttribute('id'); document.getElementById('elsewhere').append(control); },
};

for (const [name, detach] of Object.entries(DETACHING)) for (const type of ['input', 'change']) {
  test(`a split value with a member ${name} on ${type} is undone and never reported`, context => {
    for (const [markup, ids] of [[ZIP, ['a', 'b']], [DATE, ['y', 'm', 'd']], [DATE_SELECTS, ['y', 'm', 'd']]]) for (const trigger of ids.slice(1)) {
      for (const victim of ids.slice(0, ids.indexOf(trigger))) {
        let once = false;
        const result = run(context, `<input id=f autocomplete=family-name>${markup}`, (id, document) => id(trigger).addEventListener(type, () => {
          if (!once) { once = true; detach(id(victim), document); }
        }));
        const label = `${ids} ${victim} by ${trigger}`;
        assert.equal(result.ok, false, label);
        assert.equal(once, true, label);
        assert.deepEqual(result.values(...ids), ids.map(() => ''), label);
        assert.deepEqual(result.filled, ['f'], label);
        assert.notEqual(result.originals[victim].value, '', `${label}: the detached control is left alone`);
      }
    }
  });

  test(`a family name ${name} on ${type} of the given name is not reported as filled`, context => {
    const result = run(context, NAMES, (id, document) => id('g').addEventListener(type, () => detach(id('f'), document), { once: true }));
    assert.deepEqual([result.ok, result.filled, result.values('f', 'g')], [false, ['g'], ['', VALUES.given]]);
    assert.ok(Object.values(result.skipped).includes('rejected'));
  });
}

test('undoing one split value also undoes another that the page replaces in reaction', context => {
  const result = run(context, DATE + ZIP, id => {
    id('b').addEventListener('change', () => renderAgain(id('a')), { once: true });
    id('b').addEventListener('input', () => { if (id('b').value === '') renderAgain(id('y')); });
  });
  assert.deepEqual([result.ok, result.filled, result.values('y', 'm', 'd', 'a', 'b')], [false, [], ['', '', '', '', '']]);
});

test('controls that stay in the form are still filled and reported', context => {
  const result = run(context, NAMES + DATE + ZIP, id => id('g').addEventListener('input', () => id('signup').append(id('f').ownerDocument.createElement('p'))));
  assert.deepEqual([result.ok, result.filled, result.values('f', 'g', 'y', 'a', 'b')], [true, ['f', 'g', 'y', 'm', 'd', 'a', 'b'], ['山田', '太郎', '1990', '123', '4567']]);
});

test('a text box labelled as an email never gets a generated username', context => {
  for (const [label, attributes] of [['メールアドレス', ''], ['メールアドレス<span>必須</span>', ''], ['E-mail', ''], ['Email address *', ''], ['電子メール', 'name=username placeholder=ユーザー名']]) {
    const field = `<label for=u>${label}</label><input id=u type=text ${attributes || 'autocomplete=username'}>`;
    const result = run(context, field + NAMES);
    assert.deepEqual(result.scan.fields.map(item => item.role), ['family', 'given', 'newPassword'], label);
    assert.deepEqual(result.scan.skipped.map(({ role, reason, target }) => [role, reason, target.slice(0, 7)]), [['email', 'email', 'input#u']], label);
    assert.deepEqual([result.ok, result.values('u', 'f')], [true, ['', VALUES.family]], label);
  }
  const typed = run(context, `<label for=u>メールアドレス</label><input id=u autocomplete=username value=me>${NAMES}`);
  assert.deepEqual(typed.scan.skipped.map(item => item.reason), ['nonempty']);
});

test('a username label, or one that accepts either, still gets the username', context => {
  for (const label of ['ユーザー名', 'ユーザー名またはメールアドレス', 'メールアドレスまたはユーザー名', 'Username', '']) {
    const result = run(context, `<label for=u>${label}</label><input id=u autocomplete=username>${NAMES}`);
    assert.deepEqual(result.values('u'), [VALUES.username], label);
  }
});

const EMAIL_LABELS = ['メールアドレス', 'メールアドレス※必須', '※メールアドレス', '【必須】メールアドレス', 'メールアドレス（必須）', '［必須］ メールアドレス ＊', '必須 メールアドレス', 'メールアドレス 任意',
  '* Email address', 'Email address *', 'Email address (required)', 'Optional: E-mail', 'Email:', 'メールアドレス(確認)', 'メールアドレス（確認用）※', 'メールアドレス再入力', 'メールアドレス（半角英数字）',
  'メールアドレス（必須・半角英数字）', 'Email confirmation', 'Email address (confirm)', 'Email again', 'Confirm email', 'Re-enter email address'];
const CODE_LABELS = ['Email verification code', 'Email OTP', 'Email confirmation code', 'Email: verification code', 'Email (code)', 'メールアドレス確認コード', 'メールアドレス 認証コード'];
const EITHER_LABELS = ['Email or username', 'Email address or username', 'Email / Username', 'Email* or username', 'メールアドレスまたはユーザー名', 'メールアドレス または ユーザー名', 'メールアドレス（またはユーザー名）'];
const LOOSE_LABELS = ['メール', 'Eメール', 'Ｅメール', 'Emailアドレス', 'E-mailアドレス', 'ご登録メールアドレス', 'ログインID（メールアドレス）', 'Your email', 'Enter your email', 'Work email'];

test('only a label that asks for nothing but an email address counts as one', () => {
  for (const label of EMAIL_LABELS) assert.equal(isEmailLabel(label), true, label);
  for (const label of [...CODE_LABELS, ...EITHER_LABELS, ...LOOSE_LABELS, '', 'Email preferences']) assert.equal(isEmailLabel(label), false, label);
});

test('signup detection reads email labels the same way', context => {
  const detects = attributes => {
    const { window } = new JSDOM(`<!doctype html><form><h1>Create account</h1><input id=u ${attributes}><input type=password><button>Create account</button></form>`, { url: 'http://localhost:8770/join' });
    context.after(() => window.close());
    return signupContext(window.document).ok;
  };
  for (const label of EMAIL_LABELS) for (const name of ['aria-label', 'placeholder']) assert.equal(detects(`${name}="${label}"`), true, `${name} ${label}`);
  for (const label of [...CODE_LABELS, ...EITHER_LABELS]) for (const name of ['aria-label', 'placeholder']) assert.equal(detects(`${name}="${label}"`), false, `${name} ${label}`);
});

// A note after the address's own name says what it is used for.
const PURPOSE_LABELS = ['メールアドレス（ユーザーID）', 'メールアドレス（認証用）', '【必須】メールアドレス（ユーザーID）'];

test('a username control that mentions an email, even loosely, never gets a generated username', context => {
  const labelled = [...EMAIL_LABELS, ...LOOSE_LABELS, ...PURPOSE_LABELS].map(label => `<label for=u>${label}</label><input id=u type=text autocomplete=username>`);
  for (const field of [...labelled, '<input id=u type=text autocomplete=username placeholder="メールアドレス">', '<label for=u>ログインID</label><input id=u placeholder="Your email">']) {
    const result = run(context, field + NAMES);
    assert.deepEqual(result.scan.fields.map(item => item.role), ['family', 'given', 'newPassword'], field);
    assert.deepEqual(result.scan.skipped.map(({ role, reason }) => [role, reason]), [['email', 'email']], field);
    assert.deepEqual([result.ok, result.values('u', 'f')], [true, ['', VALUES.family]], field);
  }
});

test('a control that also takes a username, or asks for a code, is not taken for an email', context => {
  for (const label of [...EITHER_LABELS, ...CODE_LABELS, 'メールアドレスまたはユーザー ID', 'Email or user ID', 'Email (or username)', 'メールアドレス 認証番号']) {
    const result = run(context, `<label for=u>${label}</label><input id=u autocomplete=username>${NAMES}`);
    assert.deepEqual([result.values('u'), result.scan.skipped], [[VALUES.username], []], label);
  }
  const mixed = run(context, `<label for=u>ユーザー名</label><input id=u autocomplete=username placeholder="メールアドレスでも可">${NAMES}`);
  assert.deepEqual(mixed.values('u'), [VALUES.username]);
  const given = run(context, '<label for=u>ご登録メールアドレス</label><input id=u autocomplete=given-name>');
  assert.deepEqual(given.values('u'), [VALUES.given]);
});

// The password of the fixture is the second one here, so it is the confirmation.
const PAIR = '<input id=f autocomplete=family-name><input id=first type=password autocomplete=new-password>';
const clear = control => { control.value = ''; };
const PAIR_CHANGES = {
  'the confirmation is replaced when the password changes': ['first', 'password', renderAgain],
  'the password is cleared when the confirmation changes': ['password', 'first', clear],
  'the password is replaced when the confirmation changes': ['password', 'first', renderAgain],
  'the confirmation is cleared on its own change': ['password', 'password', clear],
  'the confirmation is replaced on its own change': ['password', 'password', renderAgain],
};

for (const [name, [trigger, victim, change]] of Object.entries(PAIR_CHANGES)) for (const type of ['input', 'change']) {
  test(`neither password stays filled when ${name} (${type})`, context => {
    let once = false;
    const events = [];
    const result = run(context, PAIR, (id, document) => {
      document.addEventListener('input', event => events.push([event.target.id, event.target.value]));
      id(trigger).addEventListener(type, () => { if (!once) { once = true; change(id(victim)); } });
    }, { fillPassword: true });
    assert.deepEqual([once, result.ok, result.filled, result.values('f', 'first', 'password')], [true, false, ['f'], [VALUES.family, '', '']]);
    assert.equal(result.skipped.first, 'incomplete');
    const survivor = victim === 'first' ? 'password' : 'first';
    assert.deepEqual(events.at(-1), [survivor, ''], 'the page hears about the undone half');
    if (change === renderAgain && trigger === 'password') assert.equal(result.originals[victim].value, VALUES.password, 'the detached control is left alone');
  });
}

test('undoing a password pair keeps what the page wrote, and an undisturbed pair is filled', context => {
  const typed = run(context, PAIR, id => id('password').addEventListener('change', () => { id('first').value = 'typed'; }), { fillPassword: true });
  assert.deepEqual([typed.ok, typed.filled, typed.values('first', 'password')], [false, ['f'], ['typed', '']]);
  const whole = run(context, PAIR, undefined, { fillPassword: true });
  assert.deepEqual([whole.ok, whole.filled, whole.values('first', 'password')], [true, ['f', 'first', 'password'], [VALUES.password, VALUES.password]]);
});

const ADDRESS = '<select id=p autocomplete=address-level1><option value="">-</option><option>東京都</option></select><input id=c autocomplete=address-level2><input id=t autocomplete=address-line1>';

test('fields that a later field clears are reported as rejected, not as filled', context => {
  for (const type of ['input', 'change']) {
    const address = run(context, ADDRESS, id => id('p').addEventListener(type, () => { clear(id('c')); clear(id('t')); }));
    assert.deepEqual([address.ok, address.filled, address.skipped, address.values('p', 'c', 't')],
      [false, ['p'], { c: 'rejected', t: 'rejected' }, [VALUES.prefecture, '', '']], type);
    const names = run(context, NAMES, id => id('g').addEventListener(type, () => clear(id('f'))));
    assert.deepEqual([names.ok, names.filled, names.skipped, names.values('f', 'g')], [false, ['g'], { f: 'rejected' }, ['', VALUES.given]], type);
  }
});

// Captions that state whose data is asked for, even inside a registration step.
const OWNED_TITLES = ['Step 2: Registration - Shipping and Billing Addresses', '会員登録（保護者の連絡先）', "Step 2: Registration - Your child's contact details",
  "Registration - Spouse's Email", 'Create account - Billing', '緊急の連絡先', '緊急のご連絡先'];
// Registration captions that offer or waive something without asking for another party's data.
const PASSING_TITLES = ['Sign up for free shipping', 'Sign up for free shipping on your first order', 'Create an account for free shipping',
  'Create your account to save billing information', 'Sign up - no billing information required', '会員登録（請求情報は不要）', '会員登録（配送情報の入力は不要）',
  '会員登録（配送住所・電話番号は不要）'];

test('a caption stating ownership covers its fields, and one only offering or waiving something does not', context => {
  const name = title => run(context, `<fieldset><legend>${title}</legend><input id=f autocomplete=family-name></fieldset>`).values('f');
  for (const title of OWNED_TITLES) assert.deepEqual(name(title), [''], title);
  for (const title of PASSING_TITLES) assert.deepEqual(name(title), [VALUES.family], title);
  // Outside a registration caption the same words still name the data asked for.
  for (const title of ['Save shipping address', '配送情報', 'Registration - Shipping and Billing', 'Sign up - Shipping & Billing',
    'Registration - Billing Postcode', 'Registration - Shipping Country', 'Sign up / Billing', 'Create account: Shipping']) assert.deepEqual(name(title), [''], title);
  for (const label of ['緊急の連絡先', '緊急のご連絡先']) {
    assert.deepEqual(run(context, `<label for=f>姓（${label}）</label><input id=f autocomplete=family-name>`).values('f'), [''], label);
  }
});

const legendValue = (context, title) => run(context, `<fieldset><legend>${title}</legend><input id=f autocomplete=family-name></fieldset>`).values('f')[0];

test('a waiver covers only the Japanese delivery or billing data it follows', context => {
  for (const title of ['会員登録（配送住所は必須、電話番号は不要）', '会員登録（請求情報の入力、カード番号は不要）', '会員登録 配送情報 ※建物名は不要',
    '会員登録（配送住所）', '会員登録（保護者様の連絡先）', '会員登録（お子様のお名前）', '会員登録（保護者のご住所）', '配偶者']) assert.equal(legendValue(context, title), '', title);
  for (const title of ['会員登録（配送情報の入力は不要）', '会員登録（請求情報は不要）', '会員登録（ご家族でお得）']) assert.equal(legendValue(context, title), VALUES.family, title);
});

test('shipping or billing named in passing leaves a registration its own, and one ending it does not', context => {
  for (const title of ['Create an account for faster shipping and exclusive offers', 'Create an account to view order and shipping status',
    'Sign up to manage billing and invoices', 'Create your account - shipping is free', 'Sign up for free shipping', 'Create an account for free shipping',
    'Sign up for free delivery', 'Create your account to save billing information', 'Sign up - no billing information required']) assert.equal(legendValue(context, title), VALUES.family, title);
  for (const title of ['Create account - Billing', 'Create account - Billing *', 'Step 2: Registration - Shipping Address', 'Step 2: Registration - Shipping and Billing Addresses',
    '2. Registration - Billing Address', '2. Sign up - Recipient Details', "Step 2: Registration - Your child's contact details",
    "Registration - Spouse's Email"]) assert.equal(legendValue(context, title), '', title);
});

const SIGNUP = '<input id=name autocomplete=name><label>Email<input id=email type=email autocomplete=email></label><button>Next</button>';
const AROUND = {
  'named by a heading outside it': [`<main><h1 id=section>会員登録（緊急連絡先）</h1><form aria-labelledby=section>${SIGNUP}</form></main>`, false],
  'with its own foreign name': [`<h1>Create account</h1><form aria-label="Emergency contact">${SIGNUP}</form>`, false],
  'with its own foreign id': [`<h1>Create account</h1><form id=shipping-form>${SIGNUP}</form>`, false],
  'in a section headed as another party': [`<section><h2>Shipping address</h2><form>${SIGNUP}</form></section>`, false],
  'under a heading offering free shipping': [`<main><h1>Sign up for free shipping</h1><form>${SIGNUP}</form></main>`, true],
  'with a control named labels': [`<main><h1>Create account</h1><form>${SIGNUP}<input type=hidden name=labels></form></main>`, true],
  'beside a second form': [`<section><h2>Shipping address</h2><form></form><form>${SIGNUP}</form></section>`, true],
  'below a Japanese site header': [`<div><header><h1>子ども服のミキ</h1></header><main><h2>新規会員登録</h2><form>${SIGNUP}</form></main></div>`, true],
  'below an English site header': [`<div><header><h1>Delivery Club</h1></header><main><h2>Create an account</h2><form>${SIGNUP}</form></main></div>`, true],
  'beside a panel of benefits': [`<main><h1>Create an account</h1><div><h3>Faster checkout</h3><h3>Shipping updates</h3></div><form>${SIGNUP}</form></main>`, true],
  'four wrappers below its heading': [`<main><h1>会員登録（緊急連絡先）</h1><div><div><div><div><form>${SIGNUP}</form></div></div></div></div></main>`, false],
  'three wrappers below a plain heading': [`<main><h1>Emergency contact</h1><div><div><div><form>${SIGNUP}</form></div></div></div></main>`, false],
  'after an undisplayed form': [`<main><h1>会員登録（緊急連絡先）</h1><form style="display:none"><input></form><form>${SIGNUP}</form></main>`, false],
  'after a form with the hidden attribute': [`<main><h1>会員登録（緊急連絡先）</h1><form hidden><input></form><form>${SIGNUP}</form></main>`, false],
  'below a section header': [`<main><section><header><h2>Emergency contact</h2></header><form>${SIGNUP}</form></section></main>`, false],
  'below a main header': [`<main><header><h1>Emergency contact</h1></header><form>${SIGNUP}</form></main>`, false],
  'below a Japanese main header': [`<main><header><h1>会員登録（緊急連絡先）</h1></header><form>${SIGNUP}</form></main>`, false],
  'below a heading in a grid row': [`<main><div class=row><div class=col><h1>Emergency contact</h1></div></div><form>${SIGNUP}</form></main>`, false],
  'below a title with a step': [`<main><div><h1>Emergency contact</h1><h2>Step 2 of 3</h2></div><form>${SIGNUP}</form></main>`, false],
  'below a heading group': [`<main><hgroup><h1>Shipping address</h1><h2>Where we send it</h2></hgroup><form>${SIGNUP}</form></main>`, false],
  'below two title wrappers': [`<main><div class=outer><div class=inner><h1>Emergency contact</h1></div></div><form>${SIGNUP}</form></main>`, false],
  'in a sidebar headed as another party': [`<aside><h2>Shipping address</h2><form>${SIGNUP}</form></aside>`, false],
  'beside a sidebar about shipping': [`<main><h1>Create an account</h1><aside><h2>Shipping address</h2></aside><form>${SIGNUP}</form></main>`, true],
  'after an inert form with its own heading': [`<main><form inert><h2>Shipping address</h2></form><form>${SIGNUP}</form></main>`, true],
};

const FOREIGN_TITLES = [...["Create account - Recipient's primary email address", "Sign up - Recipient's work email", "Create account - Recipient's mailing address"]
  .flatMap(title => [title, title.replace("'", '’')]), '会員登録（配送住所・建物名のみ不要）', '会員登録（配送住所・番地のみ入力不要）', '会員登録（請求情報・カード番号のみ不要）'];
const REGISTRANT_TITLES = ['Sign up for free shipping', 'Create an account for faster shipping and exclusive offers', 'Sign up to manage billing and invoices',
  'Create your account - shipping is free', '会員登録（配送住所・電話番号は不要）', '会員登録（配送情報・請求情報は不要）', '会員登録（配送情報の入力は不要）', '会員登録（請求情報は不要）'];
for (const [titles, own] of [[FOREIGN_TITLES, false], [REGISTRANT_TITLES, true]]) {
  for (const title of titles) AROUND[`under "${title}"`] = [`<main><h1>${title}</h1><form>${SIGNUP}</form></main>`, own];
}

test('a form is covered by its own name and by headings of a container holding it alone', context => {
  for (const [label, [markup, own]] of Object.entries(AROUND)) {
    const { window } = new JSDOM(`<!doctype html>${markup.replace('<button>', `${PASSWORD}<button>`)}`, { url: 'http://localhost:8770/signup' });
    context.after(() => window.close());
    const { ok, reason } = scanDocument(window.document);
    assert.deepEqual([ok, reason], own ? [true, undefined] : [false, 'nothing-to-fill'], label);
    fillScanned(window.document, { ...VALUES, fullName: '山田 太郎' });
    assert.equal(window.document.getElementById('name').value, own ? '山田 太郎' : '', label);
  }
});

const PROFILE = { kind: 'permission-scoped-https' };
const ALIAS = 'fixture.alias@icloud.com';
const HME = new vm.Script(buildHmeScripts({ profile: PROFILE }).inline);

// The passwordless page with its extension, reduced to what the email needs.
async function openHme(context, markup, mode, { title = 'Create account', path = '/register' } = {}) {
  const origin = 'https://signup.example.org';
  const dom = new JSDOM(`<!doctype html><title>${title}</title>${markup}`, { url: `${origin}${path}`, runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  const box = { x: 0, y: 0, top: 0, left: 0, right: 120, bottom: 24, width: 120, height: 24 };
  window.HTMLElement.prototype.getClientRects = () => [box];
  window.HTMLElement.prototype.getBoundingClientRect = () => box;
  const event = { addListener() {}, removeListener() {} };
  const asked = [], confirmations = [];
  window.browser = { i18n: { getUILanguage: () => 'en' }, runtime: { id: 'unit', onMessage: event, getURL: name => `safari-web-extension://unit/${name}`, connect: ({ name }) => {
    let deliver;
    return { onDisconnect: event, disconnect() {}, onMessage: { addListener: listener => { deliver = listener; }, removeListener() {} }, postMessage: message => {
      const base = { type: 'response', requestId: message.requestId, ok: true };
      if (name !== 'ifakerx-page-v4') asked.push(message.type);
      const reply = name === 'ifakerx-page-v4' ? { ...base, protocol: 4, origin, revision: 'r', documentEpoch: 'core',
        policy: { origin, enabled: true, excluded: false, trigger: 'load', mode, autoApproved: mode === 'auto', nameStyle: 'any', fillPassword: false, fillTel: false } } :
        { ...base, protocol: 1, documentEpoch: 'hme', revision: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', policyRevision: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          catalogRevision: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', ...(message.type === 'selected-fill' ? { alias: ALIAS } : {}) };
      queueMicrotask(() => deliver(reply));
    } };
  } } };
  window.confirm = message => { confirmations.push(message); return true; };
  context.after(() => { window.dispatchEvent(new window.Event('pagehide')); window.close(); });
  HME.runInContext(dom.getInternalVMContext());
  for (let turn = 0; turn < 40; turn++) await new Promise(resolve => setImmediate(resolve));
  return { email: window.document.getElementById('email').value, asked, confirmations };
}

test('the anonymous address follows the same scope, confirmed or automatic', async context => {
  for (const mode of ['confirm', 'auto']) for (const [label, [markup, own]] of Object.entries(AROUND)) {
    if (label === 'beside a second form') continue;
    const page = await openHme(context, markup.replace('<input id=name autocomplete=name>', ''), mode);
    assert.deepEqual([page.email, page.asked.includes('selected-fill')], own ? [ALIAS, true] : ['', false], `${label} ${mode}`);
    if (!own) assert.deepEqual(page.confirmations, [], `${label} ${mode}`);
  }
});

const CONTACT = '<section><h1>Contact us</h1><form action="/contact"><label>Email<input id=email type="email" autocomplete="email"></label>' +
  '<textarea name="message"></textarea><button>Continue</button></form></section>';
const SIGNUP_ASIDE = '<aside><h2>Create an account</h2><h3>Free shipping</h3><a href="/signup">Register now</a></aside>';

test('a signup promotion beside a contact form does not make it a signup form', async context => {
  const page = { title: 'Contact us', path: '/contact' };
  for (const markup of [`<main>${SIGNUP_ASIDE}${CONTACT}</main>`, `<main>${CONTACT}${SIGNUP_ASIDE}</main>`]) {
    const { window } = new JSDOM(`<!doctype html><title>${page.title}</title>${markup}`, { url: `http://localhost:8770${page.path}` });
    context.after(() => window.close());
    assert.deepEqual(signupContext(window.document), { ok: false, reason: 'no-signup-form' }, markup);
    for (const mode of ['confirm', 'auto']) {
      const hme = await openHme(context, markup, mode, page);
      assert.deepEqual([hme.email, hme.asked.includes('selected-fill'), hme.confirmations], ['', false, []], `${mode} ${markup}`);
    }
  }
});
