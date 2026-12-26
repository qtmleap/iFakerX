// What else on a page says what a form is for: its buttons, its own name, the page title, search forms and later headings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scanDocument } from '../extension/src/analyzer.ts';
import { signupContext } from '../extension/src/analyzer-signup.ts';
import { ALIAS, EMAIL, FULL_NAME, HME, STANDARD, UNTOUCHED, assertUntouched, detect, fillName, open, refusal, runBundle, withUsername } from './helpers/heading-scope.js';

const REGISTRATION = { title: 'Create account', path: '/register' };
const UNTITLED = { title: 'Acme', path: '/start' };
const CONTACT_PAGE = { title: 'Contact us', path: '/contact' };
const NAME = '<input id=name autocomplete=name>';
const PLAIN = '<input id=password type=password>';
const NEW = '<input id=password type=password autocomplete=new-password>';
const RESET = '<h1>Reset password</h1>';
const TITLE = '<h1>Create an account</h1>';
const YOURS = '<h2>Create account</h2>';
const form = (fields, title = '') => `<form>${title}${fields}<button>Next</button></form>`;
const contact = (title = '') => `<form id=form action="/contact">${title}${EMAIL}<textarea name=message></textarea><button>Continue</button></form>`;
const page = (...parts) => `<main>${parts.join('')}</main>`;

// Neither build may write or ask anything on a refused page, and both must on an accepted one.
async function assertRefused(context, target, layouts) {
  for (const layout of layouts) {
    assert.equal(detect(context, layout(NAME + EMAIL + NEW), target).ok, false, layout(''));
    await assertUntouched(context, layout(EMAIL), target);
  }
}
async function assertAccepted(context, target, layouts) {
  for (const layout of layouts) {
    assert.equal(detect(context, layout(EMAIL + PLAIN), target).ok, true, layout(''));
    assert.equal((await runBundle(context, HME, layout(EMAIL), 'auto', target)).email, ALIAS, layout(''));
    assert.equal((await runBundle(context, STANDARD, withUsername(layout(EMAIL)), 'confirm', target)).confirmations.length, 1, layout(''));
  }
}

const SEARCHES = ['<form action="/search"><input name=q></form>', '<form role=search><input name=term></form>', '<form><input type=search></form>', '<search><form><input name=term></form></search>',
  '<form><input name=term placeholder="Search products"></form>', '<form><input name=term aria-label="サイト内検索"><button>検索</button></form>'];

test('a search form leaves the page title about the only other form', async context => {
  for (const title of ['Step 2: Reset password', 'パスワード再設定', 'Reset password']) {
    await assertRefused(context, { title, path: '/start' }, SEARCHES.slice(0, title === 'Reset password' ? undefined : 1).map(search => fields => search + page(form(fields))));
  }
  await assertAccepted(context, REGISTRATION, SEARCHES.map(search => fields => search + page(form(fields))));
  assert.equal(detect(context, SEARCHES[0] + SEARCHES[1], REGISTRATION).ok, false, 'nothing but search forms');
});

test('a form that only repeats an address takes no heading from the form behind it', async context => {
  const resend = ['readonly', 'disabled'].map(lock => `<form><input type=email ${lock} value="a@example.org"><button>Resend</button></form>`);
  resend.push('<form><fieldset disabled><input type=email></fieldset><button>Resend</button></form>');
  await assertRefused(context, REGISTRATION, resend.map(other => fields => page(`<div>${RESET}</div>`, other, `<div>${form(fields)}</div>`)));
  for (const other of resend) {
    assert.equal(refusal(context, page('<div><h1>Emergency contact</h1></div>', other, `<div>${form(NAME + EMAIL + NEW)}</div>`), REGISTRATION), 'nothing-to-fill', other);
  }
  assert.equal(detect(context, page(`<div>${RESET}</div>`, '<form><input type=email><button>Send</button></form>', `<div>${form(EMAIL + NEW)}</div>`), REGISTRATION).ok, true);
});

test('a button speaks for its form wherever it stands and whatever names it', async context => {
  const buttons = name => [`<button aria-label="${name}"><svg></svg></button>`, `<button><img alt="${name}"></button>`, `<button aria-label="${name}">Go</button>`,
    `<span id=label hidden>${name}</span><button aria-labelledby=label>→</button>`, `<input type=image alt="${name}">`, `<input type=submit value="${name}">`];
  await assertRefused(context, REGISTRATION, buttons('Reset password').map(button => fields => page(TITLE, `<form>${fields}${button}</form>`)));
  await assertAccepted(context, UNTITLED, buttons('Sign up').map(button => fields => page(TITLE, `<form>${fields}${button}</form>`)));
  await assertRefused(context, REGISTRATION, [fields => page(TITLE, `<form id=f>${fields}</form><button form=f>Reset password</button>`)]);
  await assertAccepted(context, UNTITLED, [fields => page(TITLE, `<form id=f>${fields}</form><button form=f>Sign up</button>`)]);
  assert.equal(detect(context, page(TITLE, `<form>${EMAIL}${NEW}<button form=other>Reset password</button><button>Next</button></form>`, '<form id=other></form>'), REGISTRATION).ok, true, 'a button of another form');
  assert.equal(detect(context, page(TITLE, `<form>${EMAIL}${NEW}<a href="/x" aria-label="Edit profile">→</a><button>Next</button></form>`), REGISTRATION).ok, false, 'a link by its name');
});

test('the name of a form speaks against it', async context => {
  await assertRefused(context, REGISTRATION, [
    fields => page(TITLE, form(fields).replace('<form>', '<form aria-label="Reset password">')),
    fields => page(TITLE, '<p id=purpose>パスワードの再設定</p>', form(fields).replace('<form>', '<form aria-labelledby=purpose>'))]);
  await assertAccepted(context, UNTITLED, [fields => page(TITLE, form(fields).replace('<form>', '<form aria-label="Your details">'))]);
  const { document } = open(context, page(TITLE, form(EMAIL + NEW)), REGISTRATION).window;
  const { formEvidenceKey } = signupContext(document);
  document.querySelector('form').setAttribute('aria-label', 'Your details');
  assert.notEqual(signupContext(document).formEvidenceKey, formEvidenceKey);
});

test('an offer ends at the fields of the form, not at a field before it', async context => {
  const link = '<a href="/join">Sign up</a>';
  await assertRefused(context, CONTACT_PAGE, ['<input type=email>', '<label>Email <input type=email></label>', '<div><input type=email></div>'].map(field => () => page(YOURS, field, link, contact())));
});

test('a link offers a registration by what it shows or by its name', async context => {
  for (const link of ['<a href="/join" aria-label="Go to Sign up page">Sign up</a>', '<a href="/join" aria-label="Sign up">Go</a>', '<button type=button aria-selected=false>Sign up</button>',
    '<button type=button aria-pressed=false>Sign up</button>', '<a href="#">Sign up</a>', '<a href="#/signup">Sign up</a>', '<a href="#missing">Sign up</a>', '<a href="#top">Sign up</a>']) {
    await assertRefused(context, CONTACT_PAGE, [() => page('<p id=top>Top</p>', YOURS, link, contact())]);
  }
  const own = fields => form(fields).replace('<form>', '<form id=form>');
  await assertAccepted(context, UNTITLED, [fields => page(YOURS, '<a href="#form">Sign up</a>', own(fields)), fields => page(YOURS, '<a href="#card">Sign up</a>', `<div id=card>${own(fields)}</div>`),
    fields => page(YOURS, '<a href="#email">Sign up</a>', own(fields)), ...['aria-selected=true', 'aria-pressed=true', 'role=tab'].map(state => fields => page(YOURS, `<button type=button ${state}>Sign up</button>`, own(fields)))]);
});

test('a later heading in the form replaces the registration title before it', async context => {
  for (const title of ['<h2>Contact us</h2>', '<div><h2>お問い合わせ</h2></div>', '<h1>Contact us</h1>']) await assertRefused(context, CONTACT_PAGE, [() => page(contact(YOURS + title))]);
  await assertAccepted(context, UNTITLED, ['<h2>Step 1 of 2</h2>', '<h2>Your details</h2>', '<h2>基本情報</h2>', '<h3>Contact us</h3>'].map(next => fields => page(form(fields, YOURS + next))));
});

test('a page title or a button that registers someone else refuses the form', async context => {
  const others = ['Register your child', 'Register child', 'Enroll your child', 'Registration (Guardian)', 'お子様の登録', '保護者を登録する', '会員登録（保護者）'];
  for (const text of others) {
    await assertRefused(context, { title: text, path: '/register' }, [fields => page(form(fields)), fields => page(TITLE, form(fields))]);
    await assertRefused(context, REGISTRATION, [fields => page(TITLE, `<form>${fields}<button>${text}</button></form>`)]);
  }
  await assertRefused(context, { title: 'Acme School | Register your child', path: '/register' }, [fields => page(TITLE, form(fields))]);
  for (const title of ["Create account - Children's Hospital", 'Register | Parent Portal', 'Register for the Parent Portal', 'Register - Delivery Club', '子ども服のミキ 会員登録', '新規会員登録 | 子ども服のミキ', 'Register (Parent)']) {
    assert.equal(fillName(context, page(TITLE, form(NAME + EMAIL + NEW)), { title, path: '/register' }), FULL_NAME, title);
  }
});

test('a relative that ends a registration title owns the fields', async context => {
  for (const title of ['Registration (Guardian)', 'Registration - Guardian', 'Registration (Child)', 'Sign up (Guardian)', 'Sign up - Parent', 'Sign up (Parent/Guardian)', 'Registration - Parent', 'Sign up - Parents', 'Registration (Guardians)', 'Registration - Parent or Guardian',
    '会員登録（保護者）', '会員登録（お子様）', '会員登録（親権者）', '新規登録（保護者）', '新規登録（保護者様）', '会員登録 - 保護者']) {
    const layout = fields => page(`<h1>${title}</h1>`, form(fields));
    assert.equal(refusal(context, layout(NAME + EMAIL + NEW), REGISTRATION), 'nothing-to-fill', title);
    await assertUntouched(context, layout(EMAIL), REGISTRATION);
    assert.deepEqual(await runBundle(context, STANDARD, layout(NAME + EMAIL + NEW), 'confirm', REGISTRATION, true), UNTOUCHED, title);
  }
  for (const title of ['Registration (Guardian consent required)', 'Create an account (parental consent required)', '新規登録（保護者の同意が必要）', '新規登録（保護者情報不要）', 'Register (Parent)', 'Register - Parent']) {
    assert.equal(fillName(context, page(`<h1>${title}</h1>`, form(NAME + EMAIL + NEW)), REGISTRATION), FULL_NAME, title);
  }
});

test('a section inside the titled section of the form still speaks', async context => {
  for (const tag of ['section', 'article']) {
    const nested = title => fields => page(`<section>${TITLE}<${tag}><h2>${title}</h2></${tag}>${form(fields)}</section>`);
    await assertRefused(context, REGISTRATION, [nested('Reset password')]);
    assert.equal(refusal(context, nested('Emergency contact')(NAME + EMAIL + NEW), REGISTRATION), 'nothing-to-fill', tag);
    await assertUntouched(context, nested('Emergency contact')(EMAIL), REGISTRATION);
  }
  await assertAccepted(context, UNTITLED, [fields => page(`<section>${RESET}</section>`, `<section>${TITLE}<section>${form(fields)}</section></section>`)]);
});

test('common wordings of a reset or a change of the account are known', context => {
  for (const title of ['Forgotten your password?', 'Update password', 'Update your password', 'Change your account password', 'Reset your Acme password', 'Create new password', 'Create a new password',
    'パスワード再発行', 'パスワードの再登録', 'パスワードを変更', 'パスワードをリセット', '新しいパスワードの設定', '新しいパスワードを入力', '新しいパスワードの登録', 'ユーザ情報の変更', 'ユーザ登録情報の変更', 'ユーザー情報の変更']) {
    assert.equal(detect(context, page(`<h1>${title}</h1>`, form(EMAIL + NEW)), REGISTRATION).ok, false, title);
  }
  for (const title of ['Create your password', 'Choose a password', 'パスワードの設定']) assert.equal(detect(context, page(TITLE, form(EMAIL + NEW, `<h3>${title}</h3>`)), REGISTRATION).ok, true, title);
  for (const link of ['パスワードをお忘れの方', 'パスワードを忘れた方はこちら']) {
    assert.equal(detect(context, page(TITLE, `<form>${EMAIL}${NEW}<a href="/forgot">${link}</a><button>登録する</button></form>`), REGISTRATION).ok, true, link);
  }
  for (const title of ['会員登録完了', '会員登録の退会', '会員登録の完了']) assert.equal(detect(context, page(`<h1>${title}</h1>`, form(EMAIL + PLAIN)), UNTITLED).ok, false, title);
});

test('a menu by its role makes a header with other pages that of the site', context => {
  for (const menu of ['<nav><a href="/">Home</a></nav>', '<div role=navigation><a href="/">Home</a></div>']) {
    const markup = page(`<header><h1>Log in</h1><h2>Welcome</h2>${menu}</header>`, form(EMAIL + PLAIN, '<h2>Sign up</h2>'));
    assert.equal(detect(context, markup, UNTITLED).ok, true, menu);
  }
});

test('a control behind its form is still covered by the heading over it', context => {
  const markup = page(TITLE, `<form id=f>${NAME}${EMAIL}${NEW}<button>Next</button></form><h1>Emergency contact</h1><input id=other form=f autocomplete=tel>`);
  const { document } = open(context, markup, REGISTRATION).window;
  assert.deepEqual(scanDocument(document).skipped.map(({ target, reason }) => [target, reason]), [['input#other', 'unsupported']]);
});

test('a scan walks up and down the page in proportion to the number of forms', context => {
  const fields = '<input type=email><button>Send</button></form>', own = page(TITLE, form(NAME + EMAIL + NEW));
  for (const other of [`<div><h2>Contact us</h2><form>${fields}</div>`, `<h2>Contact us</h2><form>${fields}`, `<section><h2>Contact us</h2><form><h3>Message</h3>${fields}</section>`]) {
    for (const method of ['contains', 'closest']) {
      const [ten, twenty, forty, eighty] = [10, 20, 40, 80].map(count => {
        const { window } = open(context, own.replace('</main>', `${other.repeat(count)}</main>`), REGISTRATION);
        const { prototype } = method === 'closest' ? window.Element : window.Node, original = prototype[method];
        let calls = 0;
        prototype[method] = function (...args) { calls += 1; return original.apply(this, args); };
        assert.equal(scanDocument(window.document).ok, true);
        return calls;
      });
      assert.deepEqual([forty - twenty, eighty - forty], [2 * (twenty - ten), 4 * (twenty - ten)], `${method} ${other}`);
    }
  }
});

const submits = (fields, extra = '', label = 'Sign up') => page(TITLE, `<form>${fields}${extra}<button>${label}</button></form>`);

test('an image button speaks for the form that owns it, and a button for the address it submits to', async context => {
  await assertRefused(context, REGISTRATION, [
    fields => page(TITLE, `<form id=f>${fields}<button>Next</button></form>`, '<input form=f type=image alt="Reset password">'),
    fields => page(TITLE, `<form id=f>${fields}</form><button form=f formaction="/reset-password">Continue</button>`),
    fields => page(TITLE, `<form>${fields}<input type=image alt=Continue formaction="/login"></form>`)]);
  await assertAccepted(context, UNTITLED, [
    fields => page(TITLE, `<form>${fields}<input type=image form=other alt="Reset password"><button>Next</button></form>`) + '<form id=other></form>',
    fields => page(TITLE, `<form id=f>${fields}</form><input form=f type=image alt="Sign up">`),
    fields => page(TITLE, `<form>${fields}<button formaction="/register">Next</button><button type=button formaction="/login">Help</button><button disabled formaction="/login">Go</button></form>`)]);
  const { document } = open(context, submits(EMAIL + NEW), REGISTRATION).window;
  const { formEvidenceKey } = signupContext(document);
  document.querySelector('button').setAttribute('formaction', '/register/2');
  assert.notEqual(signupContext(document).formEvidenceKey, formEvidenceKey, 'the address is evidence');
});

test('what a form links to or offers besides does not veto it when its submit button registers', async context => {
  const others = ['<button type=button aria-label="Sign in with Google"><svg></svg></button>', '<a href="/google"><img alt="Login with Google"></a>', '<button type=button aria-label="Change password visibility"></button>',
    '<a href="/login">Log in</a>', '<a href="/login">ログインはこちら</a>', '<a href="/forgot">Forgot password?</a>'];
  await assertAccepted(context, UNTITLED, others.map(other => fields => submits(fields, other)));
  for (const other of others) assert.equal(detect(context, submits(EMAIL + NEW, other, 'Next'), REGISTRATION).ok, false, `${other} without a registration`);
  await assertRefused(context, REGISTRATION, [fields => submits(fields, '<button>Log in</button>'), fields => submits(fields, '<input type=image alt="Reset password">')]);
});

test('a name in several parts and the legend of a group are read as a whole', async context => {
  const parts = '<span id=a>Reset</span> <span id=b>password</span>';
  await assertRefused(context, REGISTRATION, [
    fields => page(TITLE, parts, `<form id=f>${fields}</form><button form=f aria-labelledby="a b">→</button>`),
    fields => page(TITLE, parts, form(fields).replace('<form>', '<form aria-labelledby="a b">')),
    fields => page(TITLE, form(`<fieldset><legend>Reset password</legend>${fields}</fieldset>`))]);
  await assertAccepted(context, UNTITLED, ['Login details', 'ログイン情報', 'ログインパスワード', 'Your details'].map(legend => fields => page(TITLE, form(`<fieldset><legend>${legend}</legend>${fields}</fieldset>`))));
  assert.equal(detect(context, page(TITLE, form(`<fieldset hidden><legend>Reset password</legend></fieldset>${EMAIL}${NEW}`)), REGISTRATION).ok, true, 'a hidden legend');
});

test('a page title names its purpose in any of its parts', async context => {
  const refused = ['Acme | パスワード再設定', 'Acme｜パスワード再設定', 'Acme | Reset password', 'Acme - Reset password', 'Acme – Step 2: Reset password', 'Acme — Log in', 'Acme : Checkout', 'Acme / Edit profile',
    'Set a new password', 'Acme | Save new password', 'Recover password', 'Acme | 登録情報の変更'];
  for (const title of refused) assert.equal(detect(context, page(form(NAME + EMAIL + NEW)), { title, path: '/start' }).ok, false, title);
  for (const title of [refused[0], refused[3], refused[8]]) await assertRefused(context, { title, path: '/start' }, [fields => page(form(fields))]);
  for (const title of ['Create account | Log in', 'Sign up - Acme - Checkout made easy', 'Acme | 新規登録 | ログイン', 'Acme-Reset password']) {
    assert.equal(detect(context, page(TITLE, form(EMAIL + NEW)), { title, path: '/start' }).ok, true, title);
  }
  for (const label of ['Set new password', 'Save new password', 'Recover password']) await assertRefused(context, REGISTRATION, [fields => submits(fields, '', label)]);
  await assertRefused(context, REGISTRATION, [fields => submits(fields, '<button type=button>Sign up</button>', 'Save new password')]);
});

test('a caption for the login data of a registration is no login, but a change of the account is no registration', async context => {
  const captioned = caption => fields => page('<h1>会員登録</h1>', `<form><h2>${caption}</h2>${fields}<button>登録する</button></form>`);
  await assertAccepted(context, UNTITLED, ['ログイン情報', 'ログイン情報の設定', 'ログインID・パスワード'].map(captioned));
  const login = (fields, attributes = '', button = 'ログイン') => page('<h1>ログイン情報の入力</h1>', `<form ${attributes}>${fields}<button>${button}</button></form>`);
  await assertRefused(context, REGISTRATION, [fields => login(fields), fields => login(fields, 'action="/login"', '次へ')]);
  await assertRefused(context, { title: '会員登録', path: '/login' }, [fields => login(fields, '', '次へ')]);
  const changes = ['登録情報の変更', 'ご登録内容の変更', 'お客様情報の変更', '個人情報の編集', 'お客様情報更新', 'プロフィール編集', 'プロフィールの設定', '退会手続き', 'アカウント削除', 'アカウントの削除', 'Delete your account', 'Delete account',
    'ログイン情報の変更', 'ログインIDをお忘れの方', 'ログインパスワードの再設定'];
  for (const title of changes) assert.equal(detect(context, page(`<h1>${title}</h1>`, form(NAME + EMAIL + NEW)), REGISTRATION).ok, false, title);
  for (const title of changes.slice(0, 3)) await assertRefused(context, REGISTRATION, [fields => page(`<h1>${title}</h1>`, form(fields))]);
});

test('a search by its label or a control nobody can use is no other form', async context => {
  const searches = ['<form><label>Search <input name=term></label></form>', '<form><label for=term>検索</label><input id=term></form>', '<form><label>サイト内検索<input name=term></label></form>'];
  await assertRefused(context, { title: 'Reset password', path: '/start' }, searches.map(search => fields => search + page(form(fields))));
  await assertAccepted(context, REGISTRATION, searches.map(search => fields => search + page(form(fields))));
  const idle = ['<form><input inert></form>', '<form><div inert><input></div></form>', searches[0]];
  await assertRefused(context, REGISTRATION, idle.map(other => fields => page(`<div>${RESET}</div>`, other, `<div>${form(fields)}</div>`)));
});

const CHILD = ['Sign up for your child', 'Create an account for your child', 'Register for my spouse', 'Create a child account', 'Create guardian account', 'お子様の会員登録', 'お子様の登録', '会員登録（保護者用）', '新規登録（お子様用）', '新規登録（保護者の方）'];
test('a registration of someone else is one in a heading, a page title and a button', async context => {
  for (const text of CHILD) {
    assert.equal(refusal(context, page(`<h1>${text}</h1>`, form(NAME + EMAIL + NEW)), REGISTRATION), 'nothing-to-fill', text);
    assert.notEqual(refusal(context, page(`<h1>${text}</h1>`, form(NAME + EMAIL + PLAIN)), UNTITLED), 'ok', text);
    assert.equal(detect(context, page(TITLE, form(EMAIL + NEW)), { title: `Acme | ${text}`, path: '/register' }).ok, false, text);
    assert.equal(detect(context, submits(EMAIL + NEW, '', text), REGISTRATION).ok, false, text);
  }
  for (const text of [CHILD[1], CHILD[7]]) {
    await assertUntouched(context, page(`<h1>${text}</h1>`, form(EMAIL)), REGISTRATION);
    await assertRefused(context, REGISTRATION, [fields => submits(fields, '', text)]);
  }
});

test('the name of a site before a registration of someone else does not hide it', async context => {
  const refused = ['Acme School - Register your child', 'Acme - Child Registration', 'Acme - お子様の登録', 'Acme - 会員登録（保護者）', 'Acme – Sign up - Parent', 'Sign up - Parent', "Create an account for your child's school"];
  for (const title of refused) assert.equal(detect(context, page(TITLE, form(EMAIL + NEW)), { title, path: '/register' }).ok, false, title);
  for (const title of refused.slice(0, 3)) await assertRefused(context, { title, path: '/register' }, [fields => page(TITLE, form(fields))]);
  const own = ['Register (Parent)', 'Acme - Register (Parent)', 'Acme - Register - Parent', "Create account - Children's Hospital", "Sign up for Children's Hospital", 'Sign up for the Parent Portal', 'Sign up for free shipping',
    'Register your email address', 'Create an account (parental consent required)', '新規登録（保護者の同意が必要）', 'お子様の登録は不要'];
  for (const title of own) assert.equal(fillName(context, page(TITLE, form(NAME + EMAIL + NEW)), { title, path: '/register' }), FULL_NAME, title);
  for (const title of ['Sign up for the Parent Portal', 'Register for the Parent Portal', 'Sign up for free shipping', 'Create an account for free']) {
    assert.equal(fillName(context, page(`<h1>${title}</h1>`, form(NAME + EMAIL + PLAIN)), UNTITLED), FULL_NAME, title);
  }
  const { document } = open(context, page(TITLE, form(EMAIL + NEW)), { title: `Acme${' - a'.repeat(20000)}`, path: '/register' }).window;
  const start = performance.now();
  assert.equal(signupContext(document).ok, true);
  assert.ok(performance.now() - start < 2000, 'a long title');
});

test('a password with shipping or billing tokens leaves nothing to ask for and makes no registration', async context => {
  for (const tokens of ['billing new-password', 'shipping new-password', 'section-a Billing New-Password']) {
    const scoped = NEW.replace('new-password', `"${tokens}"`), layout = fields => page(TITLE, form(fields + scoped));
    assert.equal(refusal(context, layout(''), REGISTRATION), 'no-signup-form', tokens);
    assert.equal(refusal(context, layout(EMAIL), REGISTRATION), 'nothing-to-fill', tokens);
    await assertRefused(context, CONTACT_PAGE, [() => page(form(EMAIL + scoped))]);
    // What follows the password of a payer may be its confirmation, so it stays empty, while one before it is the registrant's own.
    for (const [fields, reasons] of [[scoped + NEW, ['unsupported', 'incomplete']], [NEW + scoped, ['unsupported']]]) {
      const { document } = open(context, page(TITLE, form(EMAIL + fields)), REGISTRATION).window;
      assert.deepEqual(scanDocument(document).skipped.map(({ reason }) => reason).filter(reason => reason !== 'email'), reasons, tokens);
    }
    for (const script of [STANDARD, HME]) {
      assert.deepEqual((await runBundle(context, script, layout('<input id=email>'), 'confirm', REGISTRATION, true)).confirmations, [], tokens);
    }
  }
});

test('a caption for login data that is reset, changed or deleted is no part of a registration', async context => {
  const captions = ['ログイン用パスワードの再設定', 'ログイン用パスワードの変更', 'ログインID・パスワードの変更', 'ログインID・パスワードの再設定', 'ログインID・パスワードをお忘れの方', 'ログイン情報の確認・変更', 'ログイン情報の削除',
    'Login ID and password reset', 'Login details change', 'Sign in info: recover'];
  for (const caption of captions) assert.equal(detect(context, page(`<h1>${caption}</h1>`, form(NAME + EMAIL + NEW)), REGISTRATION).ok, false, caption);
  await assertRefused(context, REGISTRATION, [captions[0], captions[5], captions[7]].map(caption => fields => page(`<h1>${caption}</h1>`, form(fields))));
  await assertAccepted(context, UNTITLED, ['ログイン用パスワード', 'ログイン情報の設定', 'Login info'].map(caption => fields => page(TITLE, form(fields, `<h2>${caption}</h2>`))));
});

test('the name of a site does not refuse a titled form that registers', async context => {
  for (const title of ['Acme | ログイン・新規登録', 'Acme | 決済サービス', 'Acme - ログイン', 'Acme | Log in or sign up', 'Acme - Payment platform']) {
    const target = { title, path: '/start' };
    assert.equal(detect(context, submits(EMAIL + PLAIN), target).ok, true, title);
    for (const markup of [page(TITLE, form(EMAIL + NEW)), page(`<form>${EMAIL}${NEW}<button>Sign up</button></form>`)]) assert.equal(detect(context, markup, target).ok, false, title);
  }
  await assertAccepted(context, { title: 'Acme | 決済サービス', path: '/start' }, [fields => submits(fields)]);
  await assertRefused(context, { title: 'Acme | 決済サービス', path: '/start' }, [fields => page(TITLE, form(fields))]);
});

test('Japanese words of a name in several parts make up one caption', async context => {
  const parts = '<span id=a>パスワード</span><span id=b>再設定</span>', own = '<span id=a>アカウント</span><span id=b>作成</span>';
  await assertRefused(context, REGISTRATION, [fields => page(TITLE, parts, `<form>${fields}<button aria-labelledby="a b">→</button></form>`),
    fields => page(TITLE, parts, form(fields).replace('<form>', '<form aria-labelledby="a b">')), fields => page('<h1>パスワード の 再設定</h1>', form(fields))]);
  await assertAccepted(context, UNTITLED, [fields => page(TITLE, own, form(fields).replace('<form>', '<form aria-labelledby="a b">'))]);
});

test('a search named by another element is no other form, and a colon ends the name of a site', async context => {
  const search = '<form><span id=s>Search</span><input aria-labelledby=s></form>';
  await assertRefused(context, { title: 'Reset password', path: '/start' }, [fields => search + page(form(fields))]);
  await assertRefused(context, REGISTRATION, [fields => page(`<div>${RESET}</div>`, search, `<div>${form(fields)}</div>`)]);
  await assertAccepted(context, REGISTRATION, [fields => search + page(form(fields))]);
  for (const title of ['Acme: Reset password', 'Acme：パスワード再設定']) await assertRefused(context, { title, path: '/start' }, [fields => page(form(fields))]);
  await assertAccepted(context, { title: 'Acme: Create account', path: '/start' }, [fields => page(TITLE, form(fields))]);
});

test('a note of a change on the account or its data refuses, one of a change later, elsewhere or never does not', async context => {
  const refused = ['会員情報（パスワード変更）', 'Account (edit)', 'Account (settings)', '登録情報（メールアドレスの変更）', 'Password (forgot?)', 'ログイン情報（ここで変更できます）', '会員情報（パスワードの再設定）', 'Account details (change)', 'アカウント（退会）',
    'Login details (forgot password? it can be reset here)', 'ログイン情報（パスワードを忘れた場合はこちらで変更できます）', '会員情報（ここで変更できます）', 'ユーザー情報（メールアドレスの変更）', 'Your account (reset password)', 'お手続き（パスワード再設定）', 'お手続き（ログインパスワードの再設定）', 'Help (login password reset)',
    'ログイン情報（変更はこちら）', 'ログイン情報（ログインできませんか？パスワードの再設定）', 'Your account (you can change it below)'];
  const idle = ['ログイン情報（変更はマイページから）', 'Login details (editable in your profile)', '会員情報 ※変更がある場合はお問い合わせください', '会員情報（登録後はマイページから変更できます）', 'ログインID（ここでは変更できません）', 'Login ID (cannot be changed here)',
    'メールアドレス（パスワードを忘れた場合に使用します）', 'Account information (used to recover your account)', 'パスワード（定期的に変更してください）', '会員登録（いつでも退会できます）', 'Create account (log in to update your details)', 'Your details (you can change this after signing up)', 'Your details (you can edit these in settings)', 'ログイン情報（設定）'];
  const captioned = [text => fields => page(TITLE, form(fields, `<h2>${text}</h2>`)), text => fields => page(TITLE, form(`<fieldset><legend>${text}</legend>${fields}</fieldset>`))];
  for (const [texts, ok] of [[refused, false], [idle, true]]) for (const text of texts) for (const layout of captioned) {
    assert.equal(detect(context, layout(text)(EMAIL + NEW), REGISTRATION).ok, ok, text);
  }
  for (const text of refused) assert.equal(detect(context, page(form(EMAIL + NEW)), { title: `Acme | ${text}`, path: '/start' }).ok, false, text);
  await assertRefused(context, REGISTRATION, refused.slice(0, 6).map(captioned[0]));
  await assertAccepted(context, UNTITLED, idle.slice(0, 3).map(captioned[0]));
});

test('a control that takes no data does not stand before the heading of the fields behind the form', async context => {
  const behind = (inside, heading) => fields => page(`<form id=f>${inside}</form>`, `<section><h2>${heading}</h2>${fields.replace(/<\/?label>|Email/g, '').replaceAll('<input', '<input form=f')}<button form=f>Next</button></section>`);
  const email = '<input id=email type=email autocomplete=email>', username = '<input id=username autocomplete=username>';
  const idle = ['<input readonly value=123>', '<select><option>1</option></select>', '<input type=checkbox>', '<input disabled>', '<input type=search>', '<input type=radio>', '<input inert>'];
  for (const [index, inside] of idle.entries()) {
    assert.equal(detect(context, behind(inside, 'Reset password')(email + NEW), REGISTRATION).ok, false, inside);
    assert.equal(detect(context, behind(inside, 'Your details')(email + NEW), REGISTRATION).ok, true, inside);
    if (index > 1) continue;
    await assertUntouched(context, behind(inside, 'Reset password')(username + email), REGISTRATION);
    assert.equal((await runBundle(context, HME, behind(inside, 'Your details')(email), 'auto', REGISTRATION)).email, ALIAS, inside);
    assert.equal((await runBundle(context, STANDARD, behind(inside, 'Your details')(username + email), 'confirm', REGISTRATION)).confirmations.length, 1, inside);
  }
  // Fields of the form before the heading leave it to what follows.
  assert.equal(detect(context, page(TITLE, `<form id=f>${EMAIL}${NEW}<button>Next</button></form>`, '<h2>Reset password</h2><input form=f name=other>'), REGISTRATION).ok, true);
});

test('a note that offers a recovery or a change on this page refuses, whatever else it speaks of', async context => {
  const refused = ['Login details (password reset and email updates)', 'ログイン情報（今すぐパスワードを変更できます）', 'Login details (password updates and recovery)', 'Login details (forgot password? reset it here for account updates)',
    'Login details (your password can be reset on this page)', 'Login details (change it now)', 'Login details (used to reset your password here)', 'Login details (reset your password here, then change it later)', 'Login details (for updates to your password)',
    '会員情報（このフォームで変更できます）', '会員情報（いつでもここで変更できます）', '会員情報（変更可）', 'ログイン情報（パスワードを変更できます）', 'Your account (you can edit it)', 'Your account (deletion cannot be undone)', 'Login details (delete your account here)',
    '会員情報（連絡先の変更）', '会員情報（お知らせの変更）', '会員情報（マイページの変更）', 'ご登録情報（メールアドレスの変更）', '基本情報 必須（変更）', 'アカウント（設定）', 'アカウント（退会）', 'アカウントの退会', '会員の退会', 'アカウント退会',
    'Your account settings', 'My account preferences', 'Recover your account', 'Recover account', 'Security settings', 'Account (security settings)'];
  const idle = ['Your profile (you can always edit this)', 'ログイン情報（設定）', 'ログイン情報（登録後に変更できます）', 'ログイン情報（登録後はこちらから変更できます）', 'Your details (email updates)', 'Your details (used for account updates)', 'Login details (cannot be modified)',
    'Your details (edit these in your dashboard)', '会員情報（変更の場合はお問い合わせください）', '会員情報（変更がある場合はご連絡ください）', 'Your details (contact support to change these)', 'ご登録情報の入力'];
  const captioned = text => fields => page(TITLE, form(fields, `<h2>${text}</h2>`));
  for (const [texts, ok] of [[refused, false], [idle, true]]) for (const text of texts) assert.equal(detect(context, captioned(text)(EMAIL + NEW), REGISTRATION).ok, ok, text);
  await assertRefused(context, REGISTRATION, [...refused.slice(0, 5), 'ご登録情報（メールアドレスの変更）', '基本情報 必須（変更）', 'アカウント（設定）', 'Recover your account'].map(captioned));
  await assertAccepted(context, UNTITLED, idle.slice(0, 3).map(captioned));
});

test('a long heading of notes is read quickly', context => {
  for (const text of [`会員情報（変更${'がご'.repeat(5000)}`, `会員情報${'（変更'.repeat(5000)}`, `Your details (change)${' *'.repeat(8000)}x`]) {
    const { document } = open(context, page(TITLE, form(EMAIL + NEW, `<h2>${text}</h2>`)), REGISTRATION).window;
    const start = performance.now();
    signupContext(document);
    assert.ok(performance.now() - start < 700, `${performance.now() - start} ms`);
  }
});
