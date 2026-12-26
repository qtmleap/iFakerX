// What stands before, beside or around a caption and must not mask what it says: hidden parts, other notes, a login, and hidden text in graphics.
import test from 'node:test';
import assert from 'node:assert/strict';
import { callTexts, shownTexts } from '../extension/src/analyzer-dom.ts';
import { signupContext } from '../extension/src/analyzer-signup.ts';
import { ALIAS, EMAIL, HME, REGISTRATION, STANDARD, TITLE, UNTITLED, assertPages, assertUntouched, detect, form, open, page, runBundle, withUsername } from './helpers/heading-scope.js';

const PLAIN = '<label>Password<input id=password type=password></label>';
const NEW = '<input id=password type=password autocomplete=new-password>';
const HIDDEN = ['style="display:none"', 'style="opacity:0"', 'hidden'];
const headed = text => fields => page(`<h1>${text}</h1>`, form(fields));
const captioned = text => fields => page(TITLE, form(fields, `<h2>${text}</h2>`));

test('a hidden part before a heading masks no owner', async context => {
  const headings = ['<h1><span HOW>Step </span>Register your child</h1>', '<h1><span HOW>Step </span>Child registration</h1>', '<h2><span HOW>Create an account</span> Child</h2>', '<h2><span HOW>Create an account free</span> Shipping address</h2>'];
  await assertPages(context, 'foreign', headings.flatMap(heading => HIDDEN.map(how => fields => page(heading.replace('HOW', how), form(fields)))));
  await assertPages(context, 'filled', [fields => page('<h1><span hidden>Step 1 </span>Create an account</h1>', form(fields))], UNTITLED);
});

test('a hidden part before a legend or the header of a row or a list masks no owner', async context => {
  const captions = [(caption, fields) => `<fieldset><legend>${caption}</legend>${fields}</fieldset>`, (caption, fields) => `<table><tr><th>${caption}</th><td>${fields}</td></tr></table>`, (caption, fields) => `<dl><dt>${caption}</dt><dd>${fields}</dd></dl>`];
  await assertPages(context, 'foreign', captions.flatMap(wrap => HIDDEN.map(how => fields => page(TITLE, form(wrap(`<span ${how}>Section 2 </span>Guardian`, fields))))));
  await assertPages(context, 'filled', captions.map(wrap => fields => page(TITLE, form(wrap('<span hidden>Section 2 </span>Your details', fields)))), UNTITLED);
});

test('a part of a note asks for a recovery, a payment or a login whatever another part says', async context => {
  await assertPages(context, 'refused', ['【重要・パスワード再設定】パスワード入力', '(Important, Reset password) Create an account', '【決済必須・登録後に変更可】本人確認', '【お支払い必須・いつでも変更可能】会員登録', '【ログイン必須・登録後に変更可能】会員登録',
    '(Payment required, can edit later) Create an account', '(Important &amp; payment required) Create an account', '【重要&amp;お支払い必須】会員登録'].map(headed));
  await assertPages(context, 'filled', ['Create account (log in to update your details)', '【お支払い不要・ログイン不要】会員登録', '【お支払い不要&amp;ログイン不要】会員登録', '【お支払い不要・登録後に変更可】会員登録', '【重要・登録後に変更可】会員登録', '(Payment not required, can edit later) Create an account'].map(headed));
});

test('what an advice for later is about is no request of its own', async context => {
  await assertPages(context, 'filled', ['会員情報（パスワードの変更は、マイページから）', '会員情報（変更・削除はいつでも可能）', '会員情報（必須、後から変更可）', 'Your details (Edit, update or delete later)', 'Your details (to change this, contact us)',
    'Your details (You can update your email, or change your password, later)'].map(captioned), UNTITLED);
  await assertPages(context, 'refused', ['会員情報（メールアドレス変更・いつでも可能）'].map(captioned));
});

test('a login that waives a registration is no waiver of the login', async context => {
  await assertPages(context, 'refused', ['【ログインすると登録不要】会員登録', '【ログインすれば登録不要】会員登録', '【ログインで登録不要】会員登録', '(Login, then registration not required) Create an account', '(Login but registration not required) Create an account'].map(headed));
});

test('an account of a child that has to be made is asked for in plain words too', async context => {
  await assertPages(context, 'foreign', ['利用でき', '使用出来', '参加でき', '使え'].map(end => headed(`新規登録（お子様のアカウントは無料ですが、登録しなければ${end}ない）`)));
  await assertPages(context, 'filled', ['新規登録（お子様のアカウントも作成できます）'].map(headed), UNTITLED);
});

const around = (name, title = '<h1>Sign up</h1>', button = 'Sign up') => fields => page(`<div role=dialog aria-label="${name}">${title}<form>${fields}<button>${button}</button></form></div>`);

test('a payment or a withdrawal in the name around a registration refuses it in any order', async context => {
  await assertPages(context, 'refused', ['Sign up or log in for faster checkout', '会員登録・ログインしてお支払い', 'Express checkout – log in or sign up', 'Create account and check out', '会員登録してお支払いへ', 'ログイン・会員登録・退会', '会員登録・アカウント情報の設定', '会員登録・会員情報の設定'].map(name => around(name)));
  await assertPages(context, 'filled', ['Sign up / Log in', 'Log in or sign up', 'ログイン・会員登録', '会員登録（お支払い不要）', 'Sign up – no payment required', '会員登録・パスワード設定', 'ログイン情報の設定'].map(name => around(name)), UNTITLED);
});

test('a long name around a registration is read to its end, and asks for no more looks than a short one', context => {
  // Counted, as a time depends on what else runs. A name that took forever would run into the time limit of the test.
  const looks = name => {
    const { window } = open(context, around(`Log in or sign up ${name}`)(EMAIL + NEW), REGISTRATION), { getComputedStyle } = window;
    let count = 0;
    window.getComputedStyle = element => { count += 1; return getComputedStyle.call(window, element); };
    assert.equal(typeof signupContext(window.document).ok, 'boolean');
    return count;
  };
  for (const name of ['close ', 'お支払い不要・', 'log in or ', 'no payment, ', '登録すると', 'not ', 'ログイン', 'login ']) assert.equal(looks(name.repeat(20000)), looks(name), name);
});

const drawn = (graphic, words = '') => fields => page(TITLE, `<form>${fields}<button>${graphic}${words}</button></form>`);
const named = graphic => fields => page(TITLE, `<span id=t>${graphic}Submit</span>`, `<form>${fields}<button aria-labelledby=t>Submit</button></form>`);

// Without a new-password token only what is shown can make these a registration.
async function assertInferred(context, ok, layouts) {
  for (const layout of layouts) {
    assert.equal(detect(context, layout(EMAIL + PLAIN), UNTITLED).ok, ok, layout(''));
    if (!ok) { await assertUntouched(context, layout(EMAIL), UNTITLED); continue; }
    assert.equal((await runBundle(context, HME, layout(EMAIL), 'auto', UNTITLED)).email, ALIAS, layout(''));
    assert.notEqual((await runBundle(context, STANDARD, withUsername(layout(EMAIL)), 'auto', UNTITLED)).username, '', layout(''));
  }
}

test('text of a graphic that nobody sees registers nothing, but may speak against it', async context => {
  const graphics = HIDDEN.flatMap(how => [`<svg><text ${how}>Sign up</text></svg>`, `<svg><g ${how}><text>Sign up</text></g></svg>`]);
  await assertInferred(context, false, graphics.flatMap(graphic => [drawn(graphic, 'Submit'), named(graphic)]));
  await assertInferred(context, false, [drawn('<svg><g style="display:none"><title>Sign up</title></g></svg>')]);
  await assertInferred(context, true, ['<svg><text>Sign up</text></svg>', '<svg><path d="M0 0"/><g><text>Sign up</text></g></svg>', '<svg aria-label="Sign up"></svg>', '<svg><title>Sign up</title><path d="M0 0"/></svg>',
    '<svg><title style="display:none">Sign up</title></svg>'].map(graphic => drawn(graphic)));
  await assertPages(context, 'refused', [drawn('<svg><text style="display:none">Reset password</text></svg>')]);
});

test('graphics in graphics are read in proportion to their number', context => {
  // Counted, as a time depends on what else runs.
  const work = (start, end, depth) => {
    const { window } = open(context, `<button>${start.repeat(depth)}Sign up${end.repeat(depth)}</button>`, UNTITLED), { prototype } = window.Element;
    let calls = 0;
    for (const name of ['matches', 'getAttribute', 'querySelector']) {
      const original = prototype[name];
      prototype[name] = function (...args) { calls += 1; return original.apply(this, args); };
    }
    const button = window.document.querySelector('button');
    assert.ok(shownTexts(button).includes('sign up') && callTexts(button).includes('sign up'));
    return calls;
  };
  for (const [start, end] of [['<svg>', '</svg>'], ['<span role=img>', '</span>'], ['<svg></svg><span role=img>', '</span>']]) {
    const [once, twice] = [100, 200].map(depth => work(start, end, depth));
    assert.ok(once > 100 && twice <= once * 2.1, `${start} ${once} ${twice}`);
  }
});

test('every part of a graphic is looked at a fixed number of times, and none without text', context => {
  const looksAt = markup => {
    const { window } = open(context, `<button>${markup}</button>`, UNTITLED), { document, getComputedStyle } = window, button = document.querySelector('button');
    let looks = 0;
    window.getComputedStyle = element => { looks += 1; return getComputedStyle.call(window, element); };
    assert.ok(shownTexts(button).some(text => text.includes('sign up')), markup.slice(0, 60));
    const shown = looks;
    callTexts(button);
    assert.equal(looks, shown, 'an accessible name needs no style');
    return shown;
  };
  assert.ok(looksAt(`<svg>${'<path d="M0 0"/>'.repeat(3000)}<text>Sign up</text></svg>`) <= 6);
  assert.ok(looksAt(`<svg>${'<text>Sign up</text>'.repeat(200)}</svg>`) <= 2 * 201);
  for (const [start, end] of [['<span role=img>', '</span>'], ['<svg>', '</svg>'], ['<span>', '</span>']]) assert.ok(looksAt(`${start.repeat(100)}Sign up${end.repeat(100)}`) <= 200, start);
});
