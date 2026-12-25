// Which headings around a form name it, which only speak against it, and which belong to something beside it.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { fillScanned, scanDocument } from '../extension/analyzer.js';
import { formHeadings, headingRank } from '../extension/analyzer-roles.js';
import { signupContext } from '../extension/analyzer-signup.js';
import { buildInlineScript } from '../extension/build.js';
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
  return { username: window.document.getElementById('username')?.value ?? '', email: window.document.getElementById('email').value, filled: asked.includes('selected-fill'), confirmations };
}

const UNTOUCHED = { username: '', email: '', filled: false, confirmations: [] };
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

test('a foreign heading kept with its title block covers the form', async context => {
  for (const [label, headings] of Object.entries(FOREIGN)) {
    assert.equal(fillName(context, wrapped(headings)(NAME + EMAIL + NEW), REGISTRATION), '', label);
    for (const mode of ['confirm', 'auto']) {
      assert.deepEqual(await runBundle(context, HME, wrapped(headings)(EMAIL), mode, REGISTRATION), UNTOUCHED, `${label} ${mode}`);
    }
  }
});

test('an invalid level falls back to the rank of the tag', context => {
  const { document } = open(context, '<h3></h3><h3 aria-level=abc></h3><h3 aria-level=0></h3><h3 aria-level=-1></h3><h3 aria-level=1.5></h3><h3 aria-level=""></h3>' +
    '<h3 aria-level=5></h3><p role=heading></p><p role=heading aria-level=abc></p><p role=heading aria-level=4></p>', UNTITLED).window;
  assert.deepEqual([...document.querySelectorAll('h3, p')].map(headingRank), [3, 3, 3, 3, 3, 3, 5, 2, 2, 4]);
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

test('a registration title around the form supports a plain password', async context => {
  for (const [label, page] of Object.entries(ACCEPTED)) {
    assert.equal(detect(context, page(EMAIL + PLAIN), UNTITLED).ok, true, label);
    assert.deepEqual((({ email, filled }) => [email, filled])(await runBundle(context, HME, page(EMAIL), 'auto', UNTITLED)), [ALIAS, true], label);
    assert.equal((await runBundle(context, STANDARD, withUsername(page(EMAIL)), 'confirm', UNTITLED)).confirmations.length, 1, label);
    assert.notEqual((await runBundle(context, STANDARD, withUsername(page(EMAIL)), 'auto', UNTITLED)).username, '', label);
  }
});

const OFFER = '<h2>Create an account</h2>';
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

test('an offer to register beside a contact form is no title of it', async context => {
  for (const [label, markup] of Object.entries(PROMOTED)) {
    assert.deepEqual(detect(context, markup, CONTACT_PAGE), { ok: false, reason: 'no-signup-form' }, label);
    await assertUntouched(context, markup, CONTACT_PAGE);
  }
});

test('a section about shipping beside the registration does not own its fields', context => {
  const shipping = '<h2>Shipping information</h2>';
  for (const beside of [`<section class=info>${shipping}</section>`, `<article>${shipping}</article>`, `<div role=complementary>${shipping}</div>`]) {
    const markup = `<main>${beside}<section class=signup><h3>Create an account</h3>${form(NAME + EMAIL + NEW)}</section></main>`;
    assert.equal(fillName(context, markup, UNTITLED), FULL_NAME, beside);
  }
});

test('blocks with several top headings are only read on request, and each block is judged once', context => {
  const { window } = open(context, `<main><h1>Create an account</h1><div id=panel>${'<h3>Benefit</h3>'.repeat(12)}</div>${form(EMAIL)}</main>`, UNTITLED);
  const target = window.document.querySelector('form');
  const panel = window.document.getElementById('panel');
  const query = panel.querySelectorAll.bind(panel);
  let queries = 0;
  panel.querySelectorAll = selector => { queries += 1; return query(selector); };
  assert.deepEqual([formHeadings(target).length, queries], [1, 1]);
  assert.deepEqual([formHeadings(target, true).length, queries], [13, 1]);
});
