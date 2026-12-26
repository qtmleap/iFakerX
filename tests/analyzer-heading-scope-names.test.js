// Accessible names of forms and the groups around them, what nobody sees or can choose, and accounts of a child in a title.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scanDocument } from '../extension/analyzer.js';
import { shortenConstants } from '../extension/build.js';
import { EMAIL, REGISTRATION, TITLE, UNTITLED, assertPages, form, open, page } from './helpers/heading-scope.js';

const OWN = '<h2>Create an account</h2>';
const checkbox = '<label><input type=checkbox value=1> Same</label>';
const named = (...targets) => fields => page(TITLE, form(fields, '', `aria-labelledby="${targets.map((target, index) => `t${index}`).join(' ')}"`), targets.map((target, index) => target.replace(' ', ` id=t${index} `)).join(''));

test('the label of a graphic in the heading that names a form is read', async context => {
  await assertPages(context, 'foreign', ['<h2 ><svg role="img" aria-label="Register your child"></svg></h2>', '<h2 ><svg aria-label="お子様について"></svg></h2>', '<h2 ><span role="img" aria-label="Register your child"></span></h2>'].map(target => named(target)));
  await assertPages(context, 'refused', [named('<h2 ><svg role="img" aria-label="Reset password"></svg></h2>')]);
  await assertPages(context, 'filled', [named('<h2 ><svg role="img" aria-label="Create an account"></svg></h2>')]);
});

test('several elements that name a form make up one name', async context => {
  await assertPages(context, 'refused', [named('<h2 aria-label="Reset"></h2>', '<h2 aria-label="password"></h2>'), named('<h2 aria-label="Reset"></h2>', '<span >password</span>')]);
  await assertPages(context, 'foreign', [named('<h2 aria-label="Register"></h2>', '<h2 aria-label="your child"></h2>')]);
});

test('an element that is no heading names a form by its label or image too', async context => {
  await assertPages(context, 'refused', ['<div aria-label="Reset password"></div>', '<div ><img alt="Reset password"></div>', '<span ><svg aria-label="Reset password"></svg></span>'].map(target => named(target)));
  await assertPages(context, 'filled', ['<div aria-label="Create an account"></div>'].map(target => named(target)));
});

test('a named group or region around a single form says whose data it asks for', async context => {
  const around = (attributes, others = '') => fields => page(TITLE, `<div ${attributes}>${form(fields)}${others}</div><h2 id=t>Register your child</h2>`);
  await assertPages(context, 'foreign', ['role=group aria-labelledby=t', 'role=region aria-labelledby=t'].map(attributes => around(attributes)));
  const labelled = (attributes, others = '') => fields => page(TITLE, `<div ${attributes}><div>${form(fields, OWN)}</div>${others}</div>`);
  const search = '<form role=search><input type=search name=q></form>', other = '<form><input name=nickname></form>';
  await assertPages(context, 'foreign', [['role=group aria-label="Register your child"'], ['role=region aria-label="お子様の情報"'], ['role=group aria-label="Register your child"', search]].map(args => labelled(...args)));
  await assertPages(context, 'filled', [['role=group aria-label="Create an account"'], ['aria-label="Register your child"'], ['role=group aria-label="Register your child"', other]].map(args => labelled(...args)));
});

test('a benefit that nobody sees makes shipping no benefit', async context => {
  const beside = other => fields => page(TITLE, `<div>${other}<h2>Shipping</h2></div>`, form(fields));
  await assertPages(context, 'foreign', ['<details><summary>More</summary><h2>Rewards</h2></details>', '<h2 style="opacity:0">Rewards</h2>', '<div style="opacity:0"><h2>Rewards</h2></div>', '<h2>Discount-code</h2>', '<h2>割引・コード</h2>', '<h2>クーポン コード</h2>'].map(beside));
  await assertPages(context, 'filled', ['<details open><summary>More</summary><h2>Rewards</h2></details>', '<details><summary><h2>Rewards</h2></summary></details>', '<h2 style="opacity:0.5">Rewards</h2>'].map(beside), UNTITLED);
});

test('a choice that is concealed or stands before the heading is none of its own', async context => {
  const select = '<select><option>1</option></select>', radio = '<input type=radio value=1>';
  const chosen = (control, before = '') => fields => page(TITLE, form(fields, `<div>${before}<h2>Shipping</h2>${checkbox}${control}</div>`));
  await assertPages(context, 'foreign', [select, radio].flatMap(control => [chosen(`<details><summary>More</summary>${control}</details>`), chosen(`<div style="opacity:0">${control}</div>`), chosen('', control)]));
  await assertPages(context, 'filled', [chosen(select), chosen(radio), chosen(`<details open><summary>More</summary>${select}</details>`)], UNTITLED);
});

test('the account of a child is asked for unless it is offered or waived', async context => {
  const title = note => fields => page(`<h1>会員登録（お子様のアカウント${note}）</h1>`, form(fields));
  await assertPages(context, 'foreign', ['は必須です', 'は以下に入力してください', 'は必須です。後から変更できます', 'も必須です', 'は必要です', 'はこちらに入力してください'].map(title));
  await assertPages(context, 'filled', ['は不要', 'が不要', 'も作成できます', 'も作れます', 'は任意', 'は必要ありません', 'は入力不要', 'は後から追加可', 'はこちら'].map(title), UNTITLED);
});

test('a title that names the account of a child many times is read quickly', context => {
  for (const end of ['不要', '必須']) {
    const { document } = open(context, page(form(`<input name=name autocomplete=name>${EMAIL}<input type=password autocomplete=new-password>`, `<h1>会員登録（${'お子様のアカウントは'.repeat(5000)}${end}）</h1>`)), REGISTRATION).window;
    const start = performance.now();
    scanDocument(document);
    assert.ok(performance.now() - start < 700, `${performance.now() - start} ms`);
  }
});

test('a decoration beside the name of the site leaves it one', async context => {
  const headed = heading => fields => page(`<section>${heading}${form(fields, OWN)}</section>`);
  await assertPages(context, 'filled', ['<h1><img alt=""><a href="/">子ども服のミキ</a></h1>', '<h1><svg aria-hidden="true"></svg><a href="/">子ども服のミキ</a></h1>'].map(headed), UNTITLED);
  await assertPages(context, 'foreign', ['<h1 aria-label="お子様について"><img alt=""><a href="/help">Help</a></h1>', '<h1><svg></svg><a href="/kids">お子様について</a></h1>', '<h1><img src="kid.png"><a href="/kids">お子様について</a></h1>'].map(headed));
});

test('only what a module names itself is shortened, and only where it is code', () => {
  const source = 'const LONG_NAME = 1;\nfunction compute(value) {';
  assert.equal(shortenConstants("const LONG_NAME=1;log(`${LONG_NAME}`)", source, []), 'const $0=1;log(`${$0}`)');
  for (const literal of ["'${LONG_NAME}'", '/${LONG_NAME}/']) assert.equal(shortenConstants(`const LONG_NAME=1;log(${literal},LONG_NAME)`, source, []), `const LONG_NAME=1;log(${literal},LONG_NAME)`);
  assert.equal(shortenConstants('(({imported})=>{function compute(value){return imported(value)}compute(1)})', source, [], ['imported']), '(({imported:$2})=>{function $1(value){return $2(value)}$1(1)})');
  for (const text of ['function compute(value){}return{compute}', 'function compute(value){}const {compute=1}=value', 'function compute(value){}return{compute(value){}}', 'function compute(value){}value.compute()', 'function compute(value){}return{compute:1}'])
    assert.equal(shortenConstants(text, source, []), text);
});
