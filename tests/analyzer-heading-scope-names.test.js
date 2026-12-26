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

test('what names a form or its button is read by its accessible names and by its text', async context => {
  await assertPages(context, 'refused', [named('<span role="img" aria-label="Reset">↻</span>', '<span >Password</span>'), named('<h2 aria-label="Reset">Step 1</h2>', '<h2 >password</h2>'),
    named('<h2 aria-label="Step 1">Reset</h2>', '<h2 >password</h2>'), named('<h2 ><img alt="icon">Reset</h2>', '<h2 >password</h2>')]);
  const pressed = (button, name) => fields => page(TITLE, name, `<form>${fields}${button}</form>`);
  await assertPages(context, 'refused', [pressed('<button aria-labelledby=a>Next</button>', '<span id=a><img alt="Reset password"></span>'), pressed('<button id=b aria-labelledby="b a">Reset</button>', '<span id=a>password</span>'),
    pressed('<input type=image aria-label="Go" alt="Reset password">', ''), pressed('', '<h2><img aria-label="Logo" alt="Reset password"></h2>')]);
  await assertPages(context, 'filled', [pressed('<button id=b aria-labelledby="b a">Next</button>', '<span id=a><img alt="Step 2"></span>'), named('<span role="img" aria-label="Create">+</span>', '<span >an account</span>')]);
});

test('every kind of named group around a single form speaks for or against it', async context => {
  const around = (tag, attributes, title = '', others = '') => fields => page(TITLE, `<${tag} ${attributes}>${form(fields, title)}${others}</${tag}>`);
  await assertPages(context, 'refused', [['div', 'role=region aria-label="Reset password"'], ['div', 'role=group aria-label="Login"'], ['div', 'role=dialog aria-label="Reset password"'], ['div', 'role=alertdialog aria-label="Reset password"'],
    ['dialog', 'open aria-label="Reset password"'], ['section', 'aria-label="Login"'], ['fieldset', 'aria-label="Reset password"']].map(args => around(...args)));
  await assertPages(context, 'foreign', [['section', 'aria-label="Register your child"'], ['fieldset', 'aria-label="Register your child"'], ['div', 'role=dialog aria-label="Register your child"']].map(args => around(...args)));
  await assertPages(context, 'filled', [['div', 'role=dialog aria-label="Create an account"'], ['section', 'aria-label="Sign up"'], ['section', 'aria-label="Login"', OWN, '<form><input name=nickname></form>']].map(args => around(...args)));
});

test('a benefit or a choice that is concealed in any way gives shipping no other meaning', async context => {
  const beside = other => fields => page(TITLE, `<div>${other}<h2>Shipping</h2></div>`, form(fields));
  const chosen = style => fields => page(TITLE, form(fields, `<div><h2>Shipping</h2>${checkbox}<div style="${style}"><select><option>1</option></select></div></div>`));
  const styles = ['content-visibility:hidden', 'clip-path:inset(100%)'];
  await assertPages(context, 'foreign', [...styles.flatMap(style => [beside(`<h2 style="${style}">Rewards</h2>`), chosen(style)]), beside('<div style="content-visibility:hidden"><h2>Rewards</h2></div>')]);
  await assertPages(context, 'filled', [beside('<h2 style="content-visibility:auto">Rewards</h2>'), chosen('content-visibility:auto')], UNTITLED);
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

test('what one clause asks of the account of a child no other takes back', async context => {
  const title = note => fields => page(`<h1>会員登録（お子様のアカウント${note}）</h1>`, form(fields));
  await assertPages(context, 'foreign', ['は必要ですが、後から変更できます', 'は必要ですが後から変更できます', 'は可能な限り正確に入力', 'は正確に、後から変更できます', 'は無料ですが必須です', 'は登録後の変更不可'].map(title));
  await assertPages(context, 'filled', ['は必須ではありません', 'は別途登録が必要です', 'は登録後に追加してください', 'はマイページから', 'は対象外', 'は無料', 'は登録が不要', 'は必要がありません', 'は不要ですが、メールアドレスは必須です'].map(title), UNTITLED);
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
  assert.equal(shortenConstants('const LONG_NAME=1;log(`\\${LONG_NAME}`)', source, []), 'const LONG_NAME=1;log(`\\${LONG_NAME}`)');
  for (const literal of ["'${LONG_NAME}'", '/${LONG_NAME}/']) assert.equal(shortenConstants(`const LONG_NAME=1;log(${literal},LONG_NAME)`, source, []), `const LONG_NAME=1;log(${literal},LONG_NAME)`);
  assert.equal(shortenConstants('(({imported})=>{function compute(value){return imported(value)}compute(1)})', source, [], ['imported']), '(({imported:$2})=>{function $1(value){return $2(value)}$1(1)})');
  assert.equal(shortenConstants('function compute(value){}f(...compute(1),value?compute:1)', source, []), 'function $1(value){}f(...$1(1),value?$1:1)');
  for (const text of ['function compute(value){}return{compute}', 'function compute(value){}const {compute=1}=value', 'function compute(value){}return{compute(value){}}', 'function compute(value){}value.compute()', 'function compute(value){}return{compute:1}'])
    assert.equal(shortenConstants(text, source, []), text);
});

test('what a function declares is shortened too, but not what the page or the script around the module calls so', () => {
  const source = 'function compute(value) {\n  const session = value;\n  let window = 1;\n  const twice = 1;\n  const twice = 2;';
  assert.equal(shortenConstants('(({imported})=>{function compute(value){const session=value;return session.open(session)}})(session,compute)', source, [], []),
    '(({imported})=>{function $0(value){const $1=value;return $1.open($1)}})(session,compute)');
  for (const text of ['let window=1;window.open()', 'const twice=1;{const twice=2}', 'const session=1;open({session})', 'const session=1;({session=2}=value)', "const session=1;open('session')"]) assert.equal(shortenConstants(text, source, []), text);
});
