// What keeps a heading about someone else from claiming the fields: a benefit beside it, a choice below it, or being the logo of the site.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scanDocument } from '../extension/analyzer.js';
import { shortenConstants } from '../extension/build.js';
import { EMAIL, REGISTRATION, TITLE, UNTITLED, assertPages, form, open, page } from './helpers/heading-scope.js';

const OWN = '<h2>Create an account</h2>';
const section = (...parts) => page(`<section>${parts.join('')}</section>`);
const checkbox = '<label><input type=checkbox value=1> Same</label>';

test('only a visible benefit beside shipping or billing makes that one too', async context => {
  const beside = (other, word) => fields => page(`<div>${other}<h2>${word}</h2></div>`, form(fields));
  await assertPages(context, 'foreign', [['<h2>Order summary</h2>', 'Shipping'], ['<h2>Contact</h2>', 'Shipping'], ['<h2>Account</h2>', 'Billing'], ['<h2>Your cart</h2>', 'Delivery &amp; Billing'], ['<h2 hidden>Rewards</h2>', 'Shipping'],
    ['<h2 style="display:none">Rewards</h2>', 'Shipping'], ['<h2>Discount code</h2>', 'Shipping']].map(([other, word]) => beside(other, word)));
  await assertPages(context, 'filled', ['Rewards', 'Member benefits', '会員特典'].map(benefit => fields => page(TITLE, `<div><h2>${benefit}</h2><h2>Shipping</h2></div>`, form(fields))), UNTITLED);
});

test('many headings beside each other are read in proportion to their number', context => {
  const { window } = open(context, page(`<div>${'<h2>Shipping</h2>'.repeat(400)}</div>`, form(`<input name=name autocomplete=name>${EMAIL}<input type=password autocomplete=new-password>`, OWN)), REGISTRATION);
  let asked = 0;
  const { contains } = window.Node.prototype;
  window.Node.prototype.contains = function (other) { asked += 1; return contains.call(this, other); };
  scanDocument(window.document);
  assert.ok(asked > 0 && asked < 400 * 100, `${asked} looks`);
});

test('a choice that nobody can make gives shipping no part of its own', async context => {
  const chosen = control => fields => page(TITLE, form(fields, `<div><h2>Shipping</h2>${checkbox}${control}</div>`));
  await assertPages(context, 'foreign', ['<select hidden><option>1</option></select>', '<select disabled><option>1</option></select>', '<input type=radio value=1 hidden>'].map(chosen));
  await assertPages(context, 'filled', ['<select><option>1</option></select>'].map(chosen), UNTITLED);
  await assertPages(context, 'foreign', ['Your details', 'Login information', '会員情報'].map(part => fields => page(form(fields, `<h2>Register your child</h2>${checkbox}<h2>${part}</h2>`))));
});

test('a link to help beside or without a graphic makes no logo', async context => {
  await assertPages(context, 'foreign', ['<h1><img alt="お子様について"><a href="/help">ヘルプ</a></h1>', '<h1 aria-label="お子様について"><svg></svg><a href="/help">Help</a></h1>',
    '<h1 aria-label="お子様について"><span class="ico"></span><a href="/help" aria-label="Help"></a></h1>'].map(heading => fields => section(heading, form(fields))));
  await assertPages(context, 'filled', [fields => section('<h1 aria-label="子ども服のミキ"><a href="/" aria-label="Home"><svg></svg></a></h1>', form(fields, OWN))], UNTITLED);
});

test('only a title that lasts and offers nothing elsewhere makes the heading before it a logo', async context => {
  const about = ['<h1 aria-label="お子様について"></h1>', '<h1><img alt="お子様について"></h1>'];
  const others = [`<aside>${OWN}</aside>`, `<div>${OWN}<a href="/other">Sign up</a></div>`, `${OWN}<h2>Additional details</h2>`];
  await assertPages(context, 'foreign', about.flatMap(heading => others.map(other => fields => section(heading, other, form(fields)))));
  await assertPages(context, 'filled', about.map(heading => fields => section(heading, OWN, form(fields))), UNTITLED);
});

test('an image or a label of the heading that names a form or a group in it says whose data it asks for', async context => {
  const names = ['<h1 id=t><img alt="Register your child"></h1>', '<h1 id=t aria-label="お子様について"></h1>'];
  await assertPages(context, 'foreign', names.flatMap(name => [fields => page(TITLE, form(fields, '', 'aria-labelledby=t'), name), fields => page(TITLE, form(`<div aria-labelledby=t>${fields}</div>`), name)]));
});

test('credentials and names of a child in a registration title are theirs', async context => {
  const others = ['Create account - Child credentials', 'Create account - Child given name', '新規登録 - お子様のログインパスワード', 'Create account - Child DOB', 'Create account - Child PIN', 'Create account - Child nickname', '新規登録 - お子様のニックネーム'];
  await assertPages(context, 'foreign', [...others, "Create account - Children's hospital credentials"].map(title => fields => page(`<h1>${title}</h1>`, form(fields))));
  for (const title of others) await assertPages(context, 'refused', [fields => page(TITLE, form(fields))], { title, path: '/register' });
  await assertPages(context, 'filled', ["Create account - Children's Hospital", '会員登録（お子様のアカウントが不要）', '新規登録（お子様のログインパスワードは不要）'].map(title => fields => page(`<h1>${title}</h1>`, form(fields))), UNTITLED);
});

test('a constant that gives a property its name keeps its own', () => {
  const source = 'const LONG_NAME = 1;\nconst OTHER_NAME = 2;';
  assert.equal(shortenConstants('const LONG_NAME=1;const OTHER_NAME=2;return {LONG_NAME,value:OTHER_NAME+1};', source, []), 'const LONG_NAME=1;const $1=2;return {LONG_NAME,value:$1+1};');
});
