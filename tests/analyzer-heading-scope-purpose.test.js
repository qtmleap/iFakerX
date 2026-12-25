// What else on a page says what a form is for: its buttons, its own name, the page title, search forms and later headings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scanDocument } from '../extension/analyzer.js';
import { signupContext } from '../extension/analyzer-signup.js';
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
