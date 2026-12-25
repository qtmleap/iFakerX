// Which headings around a form name it, which only speak against it, and which belong to something beside it.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { fillScanned, scanDocument } from '../extension/analyzer.js';
import { signupContext } from '../extension/analyzer-signup.js';
import { buildInlineScript, joinLines } from '../extension/build.js';
import { buildHmeScripts } from '../experimental/hme/build.mjs';
import { nameReply } from './helpers/name-reply.js';

const PROFILE = { kind: 'permission-scoped-https' };
const ORIGIN = 'https://signup.example.org';
const ALIAS = 'fixture.alias@icloud.com';
const FULL_NAME = '山田 太郎';
const VALUES = { fullName: FULL_NAME, family: '山田', given: '太郎', username: 'taro-abc123', password: 'Zz9!Zz9!Zz9!Zz9!' };
const HME = new vm.Script(buildHmeScripts({ profile: PROFILE }).inline);
const STANDARD = new vm.Script(buildInlineScript({ profile: PROFILE }));
const REGISTRATION = { title: 'Create account', path: '/register' };
const UNTITLED = { title: 'Acme', path: '/start' };
const CONTACT_PAGE = { title: 'Contact us', path: '/contact' };

const NAME = '<input id=name autocomplete=name>';
const EMAIL = '<label>Email<input id=email type=email autocomplete=email></label>';
const PLAIN = '<input id=password type=password>';
const NEW = '<input id=password type=password autocomplete=new-password>';
const form = (fields, title = '') => `<form>${title}${fields}<button>Next</button></form>`;
const contact = (title = '') => `<form action="/contact">${title}${EMAIL}<textarea name=message></textarea><button>Continue</button></form>`;

function open(context, markup, { title, path }, options = {}) {
  const dom = new JSDOM(`<!doctype html><title>${title}</title>${markup}`, { url: `${options.origin ?? 'http://localhost:8770'}${path}`, ...options });
  context.after(() => dom.window.close());
  return dom;
}
const detect = (context, markup, page) => signupContext(open(context, markup, page).window.document);
function fillName(context, markup, page) {
  const { document } = open(context, markup, page).window;
  assert.equal(scanDocument(document).ok, true, markup);
  fillScanned(document, VALUES);
  return document.getElementById('name').value;
}

// Runs a built content script on the page and reports what it wrote and asked.
async function runBundle(context, script, markup, mode, page) {
  const dom = open(context, markup, page, { origin: ORIGIN, runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  const box = { x: 0, y: 0, top: 0, left: 0, right: 120, bottom: 24, width: 120, height: 24 };
  window.HTMLElement.prototype.getClientRects = () => [box];
  window.HTMLElement.prototype.getBoundingClientRect = () => box;
  const event = { addListener() {}, removeListener() {} };
  const asked = [], confirmations = [];
  const connect = ({ name }) => {
    let deliver;
    return { onDisconnect: event, disconnect() {}, onMessage: { addListener: listener => { deliver = listener; }, removeListener() {} }, postMessage: message => {
      const base = { type: 'response', requestId: message.requestId, ok: true };
      const core = name === 'ifakerx-page-v4';
      if (!core) asked.push(message.type);
      const reply = core ? { ...base, protocol: 4, origin: ORIGIN, revision: 'r', documentEpoch: 'core',
        policy: { origin: ORIGIN, enabled: true, excluded: false, trigger: 'load', mode, autoApproved: mode === 'auto', nameStyle: 'any', fillPassword: false, fillTel: false },
        ...(message.type === 'name' ? nameReply(message) : {}) } :
        { ...base, protocol: 1, documentEpoch: 'hme', revision: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', policyRevision: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          catalogRevision: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', ...(message.type === 'selected-fill' ? { alias: ALIAS } : {}) };
      queueMicrotask(() => deliver(reply));
    } };
  };
  window.browser = { i18n: { getUILanguage: () => 'en' }, runtime: { id: 'unit', onMessage: event, getURL: name => `safari-web-extension://unit/${name}`, connect } };
  window.confirm = message => { confirmations.push(message); return true; };
  context.after(() => window.dispatchEvent(new window.Event('pagehide')));
  script.runInContext(dom.getInternalVMContext());
  for (let turn = 0; turn < 40; turn++) await new Promise(resolve => setImmediate(resolve));
  return { name: window.document.getElementById('name')?.value ?? '', username: window.document.getElementById('username')?.value ?? '', email: window.document.getElementById('email').value, filled: asked.includes('selected-fill'), confirmations };
}

const UNTOUCHED = { name: '', username: '', email: '', filled: false, confirmations: [] };
// The standard build never writes an email, so there a username field shows whether it would have asked to fill the form.
const withUsername = markup => markup.replace(EMAIL, `<input id=username autocomplete=username>${EMAIL}`);
async function assertUntouched(context, markup, page) {
  for (const [name, script, fields] of [['standard', STANDARD, withUsername(markup)], ['hme', HME, markup]]) for (const mode of ['confirm', 'auto']) {
    assert.deepEqual(await runBundle(context, script, fields, mode, page), UNTOUCHED, `${name} ${mode} ${markup}`);
  }
}

const wrapped = (...headings) => fields => `<main><div>${headings.join('')}</div>${form(fields)}</main>`;
const VETOED = {
  'a reset under an access title': wrapped('<h1>Account access</h1>', '<h2>Reset password</h2>'),
  'a Japanese change under an access title': wrapped('<h1>アカウント</h1>', '<h2>パスワード変更</h2>'),
  'a reset under a brand': wrapped('<h1>Acme</h1>', '<h2>Reset your password</h2>'),
  'a member change under a page name': wrapped('<h1>マイページ</h1>', '<h2>会員情報の変更</h2>'),
  'two titles of one rank': wrapped('<h2>Settings</h2>', '<h2>Edit profile</h2>'),
  'a checkout beside another title': wrapped('<h2>Your basket</h2>', '<h2>Checkout</h2>'),
  'a reset in a main header': fields => `<main><header><h1>Reset password</h1><h2>Enter your new password below</h2></header>${form(fields)}</main>`,
  'a reset in a section header': fields => `<section><header><h1>Reset password</h1><h2>Step 2 of 2</h2></header>${form(fields)}</section>`,
  'a Japanese reset in a main header': fields => `<main><header><h1>パスワードの再設定</h1><h2>新しいパスワードを入力してください</h2></header>${form(fields)}</main>`,
  'a login header that links to the registration': fields => `<main><header><h1>Log in</h1><h2>Welcome back</h2><a href="/signup">Create an account</a></header>${form(fields)}</main>`,
  'a reset header with a link back': fields => `<main><header><h1>Reset password</h1><h2>Step 2 of 2</h2><a href="/help">Help</a></header>${form(fields)}</main>`,
};

const RESET = '<h1>Reset password</h1>';
const OFFER = '<h2>Create an account</h2>';
const LINK = '<a href="/signup">Register now</a>';
const inMain = before => fields => `<main>${before}${form(fields)}</main>`;
Object.assign(VETOED, {
  'a reset section with a step': inMain(`<section>${RESET}<h2>Step 2</h2></section>`),
  'a reset section with a help link': inMain(`<section>${RESET}<p><a href="/help">Help</a></p></section>`),
  'a reset section before an untitled section': fields => `<main><section>${RESET}</section><section>${form(fields)}</section></main>`,
  'a reset section of a lower rank': inMain('<section><h2>Reset password</h2></section>'),
  'a reset section with a hidden note': inMain(`<section>${RESET}<h2 hidden>Note</h2></section>`),
  'a Japanese reset article': inMain('<article><h2>パスワードの再設定</h2><h3>ステップ2</h3></article>'),
  'a reset section before a section with a hidden registration title': fields =>
    `<main><section>${RESET}</section><section><h2 hidden>Create an account</h2>${form(fields)}</section></main>`,
  'a reset header under a main role': fields => `<div role=main><header>${RESET}</header>${form(fields)}</div>`,
  'a reset header of a card': fields => `<div class=auth-card><header>${RESET}</header>${form(fields)}</div>`,
  'a reset block beside the only container': fields => `<div>${RESET}</div><div>${form(fields)}</div>`,
  'a Japanese reset block beside the only container': fields => `<div><h1>パスワードの再設定</h1></div><div>${form(fields)}</div>`,
  'a reset block beside a bare form': fields => `<div>${RESET}</div>${form(fields)}`,
  'a low heading in the form': fields => `<main>${form(fields, '<h4>Reset password</h4>')}</main>`,
  'a low heading before the form': inMain('<h5>Reset password</h5>'),
  'a low Japanese heading before the form': inMain('<h6>パスワードの再設定</h6>'),
});

const REPEATED = {
  'before a second form': title => fields => `<main>${title}${form(fields)}<form><input type=email><button>Subscribe</button></form></main>`,
  'beside a search form under one root': title => fields =>
    `<div id=__next><header><form action="/search"><input name=q></form></header><div>${title}</div><div>${form(fields)}</div></div>`,
  'in a section with a hidden input': title => inMain(`<section>${title}<input hidden><input type=hidden></section>`),
  'in a section with a hidden form': title => inMain(`<section>${title}<form hidden><input></form></section>`),
  'in a section with buttons': title => inMain(`<section>${title}<input type=button value=Back><button>Help</button></section>`),
  'in the header of a wrapped card': title => fields =>
    `<div class=page><div class=card><header>${title}</header><div class=card-body>${form(fields)}</div></div></div>`,
  'before a section with only an aside about registering': title => fields =>
    `<main><section>${title}</section><section><aside>${OFFER}</aside>${form(fields)}</section></main>`,
  'before a section with a low registration title': title => fields =>
    `<main><section>${title}</section><section><div role=heading aria-level=5>Create an account</div>${form(fields)}</section></main>`,
  'before a section with a newsletter title': title => fields =>
    `<main><section>${title}</section><section><h2>Sign up for our newsletter</h2>${form(fields)}</section></main>`,
  'before a section with a linked registration': title => fields =>
    `<main><section>${title}</section><section><h2><a href="/signup">Create an account</a></h2>${form(fields)}</section></main>`,
  'before a section that offers the registration': title => fields =>
    `<main><section>${title}</section><section><div>${OFFER}${LINK}</div>${form(fields)}</section></main>`,
  'before a section titled after its fields': title => fields =>
    `<main><section>${title}</section><section>${form(fields)}${OFFER}</section></main>`,
};
for (const [label, page] of Object.entries(REPEATED)) {
  VETOED[`a reset ${label}`] = page(RESET);
  VETOED[`a Japanese reset ${label}`] = page('<h1>パスワードの再設定</h1>');
}
for (const title of ['Step 2: Reset password', 'Step 1: Log in', 'Step 2: Payment', '2. Edit profile', '2. 会員情報の変更', 'ステップ2: パスワードの再設定']) {
  VETOED[`"${title}"`] = inMain(`<h1>${title}</h1>`);
}

for (const title of ['会員登録情報の変更', '会員登録内容の変更', '会員情報の更新']) VETOED[`"${title}"`] = inMain(`<h1>${title}</h1>`);
VETOED['a reset action with a step'] = fields => `<main><h1>Create account</h1><form>${fields}<button>Step 2: Reset password</button></form></main>`;

test('any heading before a form that names another purpose vetoes it', async context => {
  for (const [label, page] of Object.entries(VETOED)) {
    for (const password of [PLAIN, NEW]) {
      assert.deepEqual(detect(context, page(NAME + EMAIL + password), REGISTRATION), { ok: false, reason: 'no-signup-form' }, `${label} ${password}`);
    }
    await assertUntouched(context, page(EMAIL), REGISTRATION);
  }
});

const FOREIGN = {
  'below a registration title': '<h1>Create an account</h1><h2>Emergency contact</h2>',
  'below a title with an invalid level': '<h1>Create an account</h1><div role=heading aria-level=abc>Emergency contact</div>',
  'beside a heading with an invalid level': '<h1>Emergency contact</h1><h2 aria-level=abc>Step 2 of 3</h2>',
};

const EMERGENCY = '<h1>Emergency contact</h1>';
const FOREIGN_PAGES = {
  'a section with a step': inMain(`<section>${EMERGENCY}<h2>Step 2</h2></section>`),
  'a section of a lower rank before an untitled section': fields => `<main><section><h2>Guardian</h2></section><section>${form(fields)}</section></main>`,
  'a header of a card': fields => `<div class=card><header>${EMERGENCY}</header>${form(fields)}</div>`,
  'a block beside the only container': fields => `<div>${EMERGENCY}</div><div>${form(fields)}</div>`,
  'a weaker caption beside the only container': fields => `<div><h1>保護者</h1></div><div>${form(fields)}</div>`,
  'a step before a heading of its rank': wrapped('<h2>Step 2 of 2</h2>', '<h2>Emergency contact</h2>'),
  'a step after a heading of its rank': wrapped('<h2>配送先情報</h2>', '<h2>ステップ2</h2>'),
  'a step before a weaker caption': wrapped('<h2>Step 2 of 2</h2>', '<h2>Guardian</h2>'),
  'a brand before a heading of its rank': wrapped('<h2>Acme</h2>', '<h2>Emergency contact</h2>'),
  'a step in the form': fields => `<main>${form(fields, '<h2>配送先情報</h2><h2>ステップ2</h2>')}</main>`,
};
for (const [label, page] of Object.entries(REPEATED)) FOREIGN_PAGES[label] = page(EMERGENCY);
for (const party of ['Guardian', 'Parent or Guardian', '保護者', '親権者']) FOREIGN_PAGES[`"${party}" beside a brand`] = wrapped('<h2>Acme</h2>', `<h2>${party}</h2>`);
for (const title of ['Register guardian', 'Register your child', '保護者情報', '新規登録（保護者情報）', '会員登録（保護者氏名）', '会員登録（保護者連絡先）', '会員登録（親権者情報）']) {
  FOREIGN_PAGES[`"${title}"`] = inMain(`<h1>${title}</h1>`);
}

test('a foreign heading beside the form covers it', async context => {
  for (const [label, page] of Object.entries(FOREIGN_PAGES)) {
    assert.equal(fillName(context, page(NAME + EMAIL + NEW), REGISTRATION), '', label);
    for (const mode of ['confirm', 'auto']) for (const [name, script] of [['standard', STANDARD], ['hme', HME]]) {
      assert.deepEqual(await runBundle(context, script, page(NAME + EMAIL), mode, REGISTRATION), UNTOUCHED, `${name} ${mode} ${label}`);
    }
  }
});

test('a foreign heading kept with its title block covers the form', async context => {
  for (const [label, headings] of Object.entries(FOREIGN)) {
    assert.equal(fillName(context, wrapped(headings)(NAME + EMAIL + NEW), REGISTRATION), '', label);
    for (const mode of ['confirm', 'auto']) {
      assert.deepEqual(await runBundle(context, HME, wrapped(headings)(EMAIL), mode, REGISTRATION), UNTOUCHED, `${label} ${mode}`);
    }
  }
});

const ACCEPTED = {
  'a title below a brand': wrapped('<h1>Acme</h1>', '<h2>Create an account</h2>'),
  'a title with a step in a section header': fields => `<section><header><h1>Create an account</h1><h2>Step 1 of 3</h2></header>${form(fields)}</section>`,
  'a title header with a login link': fields => `<main><header><h1>Create an account</h1><h2>Step 1 of 3</h2><a href="/login">Sign in</a></header>${form(fields)}</main>`,
  'a title beside a step of its rank': wrapped('<h1>Acme</h1>', '<h2>Create an account</h2>', '<h2>Step 1 of 3</h2>'),
  'a title over a lower caption': fields => `<main><div><h1>Create an account</h1></div><section><h2>Your details</h2>${form(fields)}</section></main>`,
  'a title over captions of its rank': fields => `<main><div><h2>Create an account</h2></div>${form(`${fields}<h2>Your address</h2>`, '<h2>Your details</h2>')}</main>`,
  'an outer title over a heading of its rank': fields => `<main><h1>Create an account</h1><section><h1>Your details</h1>${form(fields)}</section></main>`,
  'a menu of other pages': fields => `<main><header><h1>Log In</h1><h2>Reset password</h2></header>${form(fields, '<h2>Sign Up</h2>')}</main>`,
  'a menu of links': fields => `<main><header><h2><a href="/login">Log in</a></h2><h2><a href="/help">Help</a></h2></header><h1>Create an account</h1>${form(fields)}</main>`,
  'a section about something else': fields => `<main><section><h2>Log in</h2></section><section><h1>Create an account</h1>${form(fields)}</section></main>`,
};

Object.assign(ACCEPTED, {
  'a hero section before an untitled section': fields => `<main><section><h1>Create an account</h1></section><section>${form(fields)}</section></main>`,
  'a hero section with a step': inMain('<section><h1>Create an account</h1><h2>Step 1 of 3</h2></section>'),
  'a Japanese hero section with a hidden note': inMain('<section><h1>新規会員登録</h1><h1 hidden>お知らせ</h1></section>'),
  'a header under a main role': fields => `<div role=main><header><h1>Create an account</h1></header>${form(fields)}</div>`,
  'a header of a card': fields => `<div class=card><header><h1>新規登録</h1></header>${form(fields)}</div>`,
  'a title beside a Japanese step of its rank': wrapped('<h1>Acme</h1>', '<h2>新規登録</h2>', '<h2>ステップ1</h2>'),
  'a title before a fraction of its rank': inMain('<h2>Create an account</h2><h2>1/3</h2>'),
  'a title before a page number of its rank': inMain('<div><h2>Create an account</h2></div><div><h2>Page 1</h2></div>'),
  'a title before a caption of its rank': inMain('<h2>Create an account</h2><h2>Your details</h2>'),
  'a title below a level beyond six': wrapped('<div role=heading aria-level=7>Contact us</div>', '<h2>Create an account</h2>'),
  'a title above a menu that offers the registration': inMain('<div><h1>Create an account</h1><nav><a href="/signup">Sign up</a></nav></div>'),
  'a reset section before a titled section': fields =>
    `<main><section>${RESET}</section><section><h2>Create an account</h2>${form(fields)}</section></main>`,
  'a reset section before a nested part of a titled section': fields =>
    `<main><section>${RESET}</section><section><h2>Create an account</h2><section><h3>Your details</h3>${form(fields)}</section></section></main>`,
  'a reset section before a titled form': fields => `<main><section>${RESET}</section>${form(fields, '<h2>Create an account</h2>')}</main>`,
  'a Japanese login section before a titled section': fields =>
    `<main><section><h2>ログイン</h2></section><section><h1>新規登録</h1>${form(fields)}</section></main>`,
  'landmarks of the body': fields => `<header><h1>Log in</h1></header><nav><h2>Log in</h2></nav><aside><h2>Checkout</h2></aside><div role=banner>${RESET}</div>` +
    `<main><h1>Create an account</h1>${form(fields)}</main>`,
});

Object.assign(ACCEPTED, {
  'a hero section with a hidden control and link': inMain('<section><h1>Create an account</h1><input hidden><a hidden href="/help">Help</a></section>'),
  'a header of a wrapped card': fields => `<div class=card><header><h1>Create an account</h1></header><div>${form(fields)}</div></div>`,
  'a wrapped title over a caption in the form': fields => `<main><header>${OFFER}</header>${form(fields, '<h2>Your details</h2>')}</main>`,
  'a wrapped Japanese title over a caption in the form': fields => `<main><header><h2>新規会員登録</h2></header>${form(fields, '<h2>基本情報</h2>')}</main>`,
  'a title above a menu in its header': inMain('<header><h1>Create an account</h1><nav><a href="/signup">Sign up</a></nav></header>'),
  'a title above a sign-in service': inMain('<h1>Create an account</h1><p><a href="/google">Sign up with Google</a></p>'),
  'a title with a step number': inMain('<h1>Step 1: Create an account</h1>'),
});

test('a registration title around the form supports a plain password', async context => {
  for (const [label, page] of Object.entries(ACCEPTED)) {
    assert.equal(detect(context, page(EMAIL + PLAIN), UNTITLED).ok, true, label);
    assert.deepEqual((({ email, filled }) => [email, filled])(await runBundle(context, HME, page(EMAIL), 'auto', UNTITLED)), [ALIAS, true], label);
    assert.equal((await runBundle(context, STANDARD, withUsername(page(EMAIL)), 'confirm', UNTITLED)).confirmations.length, 1, label);
    assert.notEqual((await runBundle(context, STANDARD, withUsername(page(EMAIL)), 'auto', UNTITLED)).username, '', label);
  }
});

const SECTION = `<section><h1>Contact us</h1>${contact()}</section>`;
const PROMOTED = {
  'a complementary block': `<main><div role=complementary>${OFFER}</div>${contact()}</main>`,
  'a section': `<main><section class=promo>${OFFER}</section>${contact()}</main>`,
  'an article': `<main><article>${OFFER}</article>${contact()}</main>`,
  'a navigation role': `<main><div role=navigation>${OFFER}</div>${contact()}</main>`,
  'a complementary block before a titled section': `<main><div role=complementary>${OFFER}</div>${SECTION}</main>`,
  'a section before a titled section': `<main><section class=promo>${OFFER}</section>${SECTION}</main>`,
  'a plain block before a titled section': `<main><div class=promo>${OFFER}</div>${SECTION}</main>`,
  'a plain block below a brand': `<main><div class=promo><h1>Acme</h1>${OFFER}</div><section><h2>Contact us</h2>${contact()}</section></main>`,
  'a plain block before a titled block': `<main><div class=promo>${OFFER}</div><div><h1>Contact us</h1></div>${contact()}</main>`,
  'a plain block before a form with a title': `<main><div class=promo>${OFFER}</div>${contact('<h2>Contact us</h2>')}</main>`,
  'an unwrapped heading': `<main>${OFFER}${SECTION}</main>`,
  'a header that links to the registration': `<main><header>${OFFER}<h3>Free shipping</h3><a href="/signup">Register now</a></header>${contact()}</main>`,
};

Object.assign(PROMOTED, {
  'a banner role in the main part': `<main><div role=banner>${OFFER}</div>${contact()}</main>`,
  'a section with a link': `<main><section>${OFFER}${LINK}</section>${contact()}</main>`,
  'a hero section with a link': `<main><section><h1>Create an account</h1>${LINK}</section>${contact()}</main>`,
  'an article linked from the section around it': `<main><section><article><h1>Create an account</h1></article>${LINK}</section>${contact()}</main>`,
  'a hero section before a titled section': `<main><section><h1>Create an account</h1></section><section><h2>Contact us</h2>${contact()}</section></main>`,
  'a linked block below a brand': `<main><div><h1>Acme</h1>${OFFER}${LINK}</div>${contact()}</main>`,
  'a linked header with one heading': `<main><header>${OFFER}<p>Free shipping</p>${LINK}</header>${contact()}</main>`,
  'a linked block with one heading': `<main><div class=promo>${OFFER}<p>Free shipping</p>${LINK}</div>${contact()}</main>`,
  'a Japanese linked block': `<main><div><h2>新規会員登録</h2><a href="/signup">新規登録</a></div>${contact()}</main>`,
  'a plain block before two headings of its rank': `<main><div class=promo>${OFFER}</div><div class=header><h2>Contact us</h2><h2>We reply in 24h</h2></div>${contact()}</main>`,
  'a heading of the same block': `<main><div><h1>Acme</h1>${OFFER}<h2>Contact us</h2></div>${contact()}</main>`,
  'a heading of the same flat outline': `<main>${OFFER}<p>Join us.</p><h2>Contact us</h2>${contact()}</main>`,
  'a heading over a block of its rank': `<main>${OFFER}<div><h2>Contact us</h2>${contact()}</div></main>`,
  'a heading over a section of its rank': `<main>${OFFER}<section><h2>お問い合わせ</h2>${contact()}</section></main>`,
  'a navigation in the form': `<main>${contact(`<nav>${OFFER}</nav>`)}</main>`,
  'a navigation role in the form': `<main>${contact(`<div role=navigation>${OFFER}</div>`)}</main>`,
  'a footer role in the form': `<main>${contact(`<div role=contentinfo>${OFFER}</div>`)}</main>`,
  'a low heading in the form': `<main>${contact('<h4>Create an account</h4>')}</main>`,
});

Object.assign(PROMOTED, {
  'a hero section with a promise': `<main><section><h1>Create an account</h1><h2>Free shipping</h2></section>${contact()}</main>`,
  'a hero section before a form with a title': `<main><section><h1>Create an account</h1></section>${contact('<h2>Contact us</h2>')}</main>`,
  'a hero section before a titled wrapper': `<main><section><h1>Create an account</h1></section><div><h2>お問い合わせ</h2>${contact()}</div></main>`,
  'a hero section before a nested section': `<main><section><h1>Create an account</h1></section><section><h2>Contact us</h2><section>${contact()}</section></section></main>`,
  'a flat heading before a link': `<main>${OFFER}${LINK}${contact()}</main>`,
  'a flat heading before a paragraph with a link': `<main>${OFFER}<p>${LINK}</p>${contact()}</main>`,
  'a flat Japanese heading before a button': `<main><h2>無料会員登録</h2><button type=button>登録はこちら</button>${contact()}</main>`,
  'a linked block in the form': `<main>${contact(`<div>${OFFER}${LINK}</div>`)}</main>`,
  'an aside in the form': `<main>${contact(`<aside>${OFFER}</aside><h2>Contact us</h2>`)}</main>`,
  'a heading before a form with two of its rank': `<main>${OFFER}<form action="/contact"><h2>Contact us</h2>${EMAIL}<h2>Your message</h2><textarea></textarea><button>Continue</button></form></main>`,
  'a heading before a form with a step above its title': `<main>${OFFER}${contact('<h2>Step 1 of 2</h2><h2>Contact us</h2>')}</main>`,
  'a low level': `<main><div role=heading aria-level=5>Create an account</div>${contact()}</main>`,
});

test('an offer to register beside a contact form is no title of it', async context => {
  for (const [label, markup] of Object.entries(PROMOTED)) {
    assert.deepEqual(detect(context, markup, CONTACT_PAGE), { ok: false, reason: 'no-signup-form' }, label);
    await assertUntouched(context, markup, CONTACT_PAGE);
  }
});

test('the bundle with the anonymous address holds the heading rules once', () => {
  const { inline } = buildHmeScripts({ profile: PROFILE });
  for (const text of ['const MAIN_LANDMARK = ', 'function formHeadings(', 'function hiddenReason(', 'const ROLE_TEXT = ']) assert.equal(inline.split(text).length, 2, text);
  assert.ok(Buffer.byteLength(inline) <= 250_000 && Buffer.byteLength(buildInlineScript({ profile: PROFILE })) <= 150_000);
});

const NO_TITLES = ['会員登録がお済みの方', '会員登録のメリット', 'Registration guide', 'Registration terms', 'Sign up now for our newsletter', 'Register for the webinar', 'Register your product', 'Register guardian'];
test('a text about registering, or a registration of something else, titles no registration and hides no reset', context => {
  const reset = own => `<main><section>${RESET}</section><section><h2>${own}</h2>${form(EMAIL + NEW)}</section></main>`;
  for (const title of NO_TITLES) {
    assert.equal(detect(context, inMain(`<h1>${title}</h1>`)(EMAIL + PLAIN), UNTITLED).ok, false, title);
    assert.equal(detect(context, reset(title), REGISTRATION).ok, false, title);
    assert.equal(detect(context, inMain(`<h1>Create an account</h1><h2>${title}</h2>`)(EMAIL + NEW), REGISTRATION).ok, true, `${title} vetoes nothing`);
  }
  for (const title of ['Register for an account', 'Register for free', 'Sign up for a free trial', 'Register your email address', 'Registration details', 'Sign up to track your purchases', 'Register to access our courses',
    'Sign up to manage your devices', 'Sign up for early access to new products', '会員登録情報の入力']) {
    assert.equal(detect(context, inMain(`<h1>${title}</h1>`)(EMAIL + PLAIN), UNTITLED).ok, true, title);
    assert.equal(detect(context, reset(title), REGISTRATION).ok, true, title);
  }
  assert.equal(fillName(context, inMain('<h1>新規登録（保護者情報不要）</h1>')(NAME + EMAIL + NEW), REGISTRATION), FULL_NAME);
});

test('a step before the page title is no part of it, and 登録する submits a registration', context => {
  const { document } = open(context, `<main>${form(EMAIL + NEW)}</main>`, { title: 'Step 2: Reset password', path: '/start' }).window;
  assert.equal(signupContext(document).ok, false);
  document.title = 'Step 2: Your details';
  const { ok, formEvidenceKey } = signupContext(document);
  assert.deepEqual([ok, JSON.parse(formEvidenceKey).title], [true, 'step 2: your details']);
  assert.equal(detect(context, `<main><h1>会員登録</h1><form>${EMAIL}${PLAIN}<button>登録する</button></form></main>`, UNTITLED).ok, true);
});

test('the password of someone else is left out without stopping the fill', context => {
  const other = '<h2>Guardian</h2><input id=other type=password autocomplete=new-password>';
  for (const [own, expected] of [['', undefined], [NEW, VALUES.password]]) {
    const { document } = open(context, inMain('<h1>Create an account</h1>')(NAME + EMAIL + own + other), REGISTRATION).window;
    assert.deepEqual(scanDocument(document).skipped.map(({ target, reason }) => [target, reason]), [['input#other', 'unsupported']]);
    assert.equal(fillScanned(document, VALUES, { fillPassword: true }).ok, true);
    assert.deepEqual(['name', 'password', 'other'].map(id => document.getElementById(id)?.value), [FULL_NAME, expected, '']);
  }
});

test('a form that is all about someone else gets no password either', context => {
  for (const title of ['Register guardian', 'Emergency contact']) {
    const { document } = open(context, inMain(`<h1>${title}</h1>`)(NAME + EMAIL + NEW), REGISTRATION).window;
    scanDocument(document);
    assert.deepEqual(fillScanned(document, VALUES, { fillPassword: true }), { ok: false, reason: 'stale', filled: [], skipped: [] }, title);
    assert.deepEqual(['name', 'password'].map(id => document.getElementById(id).value), ['', ''], title);
  }
});

// Counts the calls of a method while a whole scan reads the page.
function countDuringScan(context, markup, target, method) {
  const { window } = open(context, markup, REGISTRATION), object = target(window), original = object[method];
  let calls = 0;
  object[method] = function (...args) { calls += 1; return original.apply(this, args); };
  assert.equal(scanDocument(window.document).ok, true);
  return calls;
}
test('a scan reads styles in proportion to the controls and compares positions in proportion to the forms', context => {
  const own = NAME + EMAIL + NEW, fields = count => `<h2>Guardian</h2>${'<input autocomplete=tel>'.repeat(count)}`;
  const [once, twice, thrice] = [20, 40, 60].map(count => countDuringScan(context, inMain('<h1>Create an account</h1>')(own + fields(count)), window => window, 'getComputedStyle'));
  assert.equal(thrice - twice, twice - once);
  assert.ok(twice - once <= 20 * 100, `${twice - once}`);
  const other = '<div><h2>Contact us</h2><form><input type=email><button>Send</button></form></div>';
  const [few, many] = [10, 40].map(count => countDuringScan(context, `<main><h1>Create an account</h1>${form(own)}${other.repeat(count)}</main>`, window => window.Node.prototype, 'compareDocumentPosition'));
  // jsdom sorts what it selects, which takes slightly more than linear time.
  assert.ok(many <= few * 6, `${few} ${many}`);
});

test('a line with a comment is never joined to the next', () => {
  for (const comment of ['foo();//bar', 'foo(); //bar', 'foo(//bar', 'foo // bar,']) for (const next of ['baz();', ')', '}', '&& baz']) assert.equal(joinLines([comment, next]), `${comment}\n${next}`);
  assert.equal(joinLines(['foo(', 'bar,', 'baz', ');', 'qux()']), 'foo(bar,baz);qux()');
});
