// What badges and notes add to a caption, whose login data a title names, and which headings are a benefit or a logo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildInlineScript } from '../extension/build.ts';
import { signupContext } from '../extension/src/analyzer-signup.ts';
import { ALIAS, EMAIL, FULL_NAME, HME, STANDARD, assertUntouched, detect, fillName, open, refusal, runBundle, withUsername } from './helpers/heading-scope.js';

const REGISTRATION = { title: 'Create account', path: '/register' };
const UNTITLED = { title: 'Acme', path: '/start' };
const NAME = '<input id=name autocomplete=name>';
const PLAIN = '<input id=password type=password>';
const NEW = '<input id=password type=password autocomplete=new-password>';
const TITLE = '<h1>Create an account</h1>';
const form = (fields, title = '', button = 'Next') => `<form>${title}${fields}<button>${button}</button></form>`;
const page = (...parts) => `<main>${parts.join('')}</main>`;
const titled = (title, button) => fields => page(`<h1>${title}</h1>`, form(fields, '', button));

// A form about someone else has nothing to fill, one for another purpose is no registration, and neither build touches either.
async function assertForeign(context, target, layouts, bundled = 1) {
  for (const [index, layout] of layouts.entries()) {
    assert.equal(refusal(context, layout(NAME + EMAIL + NEW), target), 'nothing-to-fill', layout(''));
    if (index < bundled) await assertUntouched(context, layout(EMAIL), target);
  }
}
async function assertRefused(context, target, layouts, bundled = 1) {
  for (const [index, layout] of layouts.entries()) {
    assert.equal(detect(context, layout(NAME + EMAIL + NEW), target).ok, false, layout(''));
    if (index < bundled) await assertUntouched(context, layout(EMAIL), target);
  }
}
// Both builds must write on an accepted page, which also shows that each part of the bundle got the names it needs.
async function assertAccepted(context, target, layouts, bundled = 1) {
  for (const [index, layout] of layouts.entries()) {
    assert.equal(fillName(context, layout(NAME + EMAIL + PLAIN), target), FULL_NAME, layout(''));
    if (index >= bundled) continue;
    assert.equal((await runBundle(context, HME, layout(EMAIL), 'auto', target)).email, ALIAS, layout(''));
    assert.notEqual((await runBundle(context, STANDARD, withUsername(layout(EMAIL)), 'auto', target)).username, '', layout(''));
  }
}

const captioned = text => fields => page(TITLE, form(fields, `<h2>${text}</h2>`));

test('a badge before a caption hides no reset or change', async context => {
  const refused = ['【必須】パスワードの再設定', '(Required) Reset password', '(Required) Account settings', '【必須項目】ログイン情報（変更）', '（必須項目）基本情報（変更）', '（入力必須）ログイン情報（変更）', '(All fields required) Your details (change)',
    '必須 パスワードの再設定', 'Required: Reset password', '(Required) Step 2: Reset password', '(Required) Step 1: Your details (change)', '【パスワード再設定】', 'Sign in required to continue'];
  await assertRefused(context, REGISTRATION, refused.map(captioned), 7);
  await assertAccepted(context, UNTITLED, ['(Required) Your details', '【必須】ログイン情報', '（必須項目）基本情報', '(Optional) Login details'].map(captioned), 2);
});

test('a recovery of the account, or its settings in a note, is no registration', async context => {
  const refused = ['Account recovery', 'アカウント復旧', 'ログイン情報（アカウントの設定）', 'Login details (your account settings)', 'Your details (manage your account)', 'アカウントの復旧', 'ログイン情報（会員情報の設定）', 'Login details (account preferences)', 'Your details (account settings.)'];
  await assertRefused(context, REGISTRATION, refused.map(captioned), 5);
  await assertAccepted(context, UNTITLED, ['Your details (manage these in your dashboard)', 'メールアドレス（アカウント復旧用）', 'ログイン情報（アカウントの設定に使用します）', 'Recovery email (for account recovery)', 'ログイン情報（設定）'].map(captioned), 2);
});

test('a note that asks for a reset or a change does so whatever advice follows', async context => {
  const refused = ['Login details (Reset your password. Always use a strong password.)', 'ログイン情報（登録後のパスワード再設定）', 'Login details (change password below, then sign in later)', 'Login details (Reset your password and always use a strong one)',
    'Login details (Reset your password and sign in later)', 'Login details (Change your password. Always use a strong password.)', 'ログイン情報（パスワードを再設定。後からログイン）', 'ログイン情報（パスワードを変更し、後からログイン）', 'ログイン情報（登録後のパスワードを再設定）'];
  await assertRefused(context, REGISTRATION, refused.map(captioned), 4);
  const idle = ['Your profile (you can always edit this)', 'ログイン情報（後から変更できます）', '登録後はこちらから変更できます', 'ログイン情報（登録後はこちらから変更できます）', 'ログイン情報（登録後、マイページから変更できます）', '会員情報（変更がある場合は、お問い合わせください）', '会員情報（変更は、マイページから）',
    '会員情報（変更、削除はマイページから）', 'ログイン情報（登録後の変更はマイページから）', 'Your details (you can change these later. We never share them.)', 'Your details (Need to change something? Contact us)'];
  await assertAccepted(context, UNTITLED, idle.map(captioned), 4);
});

test('a note on marked fields leaves a caption that of a part, and one on their owner does not', async context => {
  const notes = ['fields marked * are required', '* indicates required field', 'required fields are marked with *', '※印は必須項目です', '入力は必須です', 'Fields marked with an asterisk are required', '* = required', '*印は必須', '全ての項目が必須です', '必須項目には※印'];
  const under = title => notes.flatMap(note => ['Your details', '基本情報'].map(caption => fields => page(`<h2>${title}</h2>`, form(fields, `<h2>${caption} (${note})</h2>`))));
  await assertForeign(context, REGISTRATION, [...under('Register your child'), fields => page('<h2>Register your child</h2>', form(fields, '<h2>基本情報 ※印は必須項目です</h2>'))], 10);
  await assertAccepted(context, UNTITLED, under('Create an account'), 2);
  await assertForeign(context, REGISTRATION, ['Your details (required for guardian)', 'Your details (fields marked * are required for the guardian)'].map(captioned));
  await assertRefused(context, REGISTRATION, [captioned('Your details (fields marked * are required) (change)')]);
});

test('login data of a relative in a registration title is theirs, unless it is waived or offered', async context => {
  const others = ['Create account - Child username', 'Create account - Child password', 'Create account - Child full name', 'Create account - Child date-of-birth', '新規登録 - お子様のアカウント', '新規登録 - お子様のログインID', '新規登録 - お子様のユーザー名', 'Create account - Child login ID', 'Create account - Guardian password'];
  await assertForeign(context, REGISTRATION, others.map(text => titled(text)), 6);
  for (const title of others) assert.equal(detect(context, page(TITLE, form(EMAIL + NEW)), { title, path: '/register' }).ok, false, title);
  const own = ['新規登録（お子様のアカウント情報は不要）', '新規登録（お子様のアカウント作成は不要）', '新規登録（お子様のログインIDは不要）', '新規登録（お子様のアカウントも作成できます）', 'Create account - Parent account'];
  await assertAccepted(context, UNTITLED, own.map(text => titled(text)), 3);
  for (const title of own) assert.equal(fillName(context, page(TITLE, form(NAME + EMAIL + NEW)), { title, path: '/register' }), FULL_NAME, title);
});

test('shipping, delivery or billing among other benefits owns nothing, but does so alone', async context => {
  const panels = word => [`<div><h2>Rewards</h2><h2>${word}</h2></div>`, `<div><div><h3>Rewards</h3></div><div><h3>${word}</h3></div></div>`, `<div><h2>Benefits</h2><h3>Rewards</h3><h3>${word}</h3></div>`, `<section><h2>Rewards</h2><h2>${word}</h2></section>`];
  await assertAccepted(context, UNTITLED, ['Shipping', 'Delivery', 'Billing', 'Shipping &amp; Delivery'].flatMap(panels).map(panel => fields => page(TITLE, panel, form(fields))), 4);
  const owners = ['<h1 aria-label="Shipping"><svg></svg></h1>', '<h1 aria-label="Billing"></h1>', '<h2>Shipping</h2>', '<div><h2>Billing</h2></div>', '<div><h2>Create account</h2><h2>Shipping</h2></div>', '<div><h2>Step 2</h2><h2>Delivery</h2></div>',
    '<div><h2>Shipping</h2><h2>Billing</h2></div>', '<div><h2>Rewards</h2><h2>Shipping address</h2></div>'];
  await assertForeign(context, REGISTRATION, [...owners.map(owner => fields => page(owner, form(fields))), fields => page(TITLE, form(fields, '<div><h2>Rewards</h2><h2>Shipping</h2></div>'))], 4);
});

test('a heading that names the form or stands beside a link for help is no logo, but one before a registration title is', async context => {
  const about = '<h1 id=t aria-label="お子様について"><svg></svg></h1>', help = '<h1 aria-label="お子様について"><svg></svg><a href="/help" aria-label="Help"><svg></svg></a></h1>', own = '<h2>Create an account</h2>';
  const named = (heading, title = '') => fields => page(heading, form(fields, title).replace('<form>', '<form aria-labelledby=t>'));
  await assertForeign(context, REGISTRATION, [named(about), fields => page(`<section>${help}${form(fields)}</section>`), named(about, own), named('<h1 id=t><a href="/"><img alt="お子様について"></a></h1>'), fields => page(help, form(fields))], 3);
  const logo = '<h1><img alt="ベビー・子ども服のミキ"></h1>', section = (...parts) => page(`<section>${parts.join('')}</section>`);
  await assertAccepted(context, UNTITLED, [fields => section(logo, own, form(fields)), fields => section(logo, form(fields, own))], 2);
  await assertAccepted(context, REGISTRATION, [fields => page(about, form(fields)), fields => section('<h1><a href="/"><img alt="子ども服のミキ"></a></h1>', form(fields)), fields => section('<h1 aria-label="子ども服のミキ"><a href="/" aria-label="Home"><svg></svg></a></h1>', form(fields))].map(layout => fields => layout(fields.replace(PLAIN, NEW))), 0);
  // The title must be one of this form, before its fields and visible, and the heading must not say itself whom it registers.
  await assertForeign(context, REGISTRATION, [fields => section(logo, form(fields)), fields => section(logo, form(fields), own), fields => section(logo, `<form>${own}<input type=search></form>`, form(fields)), fields => section(logo, '<h2 hidden>Create an account</h2>', form(fields)),
    fields => section('<h1><img alt="Register your child"></h1>', own, form(fields))], 2);
});

test('a long note is read quickly and never idle', context => {
  for (const [text, ok] of [[`会員情報（変更${'に使用'.repeat(20000)}`, false], [`会員情報（変更${'登録後の'.repeat(20000)}`, false], [`Login details (reset your password ${'x '.repeat(400)}later)`, false], [`Welcome (${'required fields '.repeat(5000)}x)`, true]]) {
    const { document } = open(context, captioned(text)(EMAIL + NEW), REGISTRATION).window;
    const start = performance.now();
    assert.equal(signupContext(document).ok, ok, text.slice(0, 40));
    assert.ok(performance.now() - start < 700, `${performance.now() - start} ms`);
  }
});

test('the page script names the constants of its modules shortly', () => {
  const declared = ['analyzer-heading-patterns', 'analyzer-ownership'].map(name => fs.readFileSync(new URL(`../extension/src/${name}.ts`, import.meta.url), 'utf8')).join('');
  const script = buildInlineScript();
  for (const name of ['NECESSITY_NOTE', 'REGISTERS_PARTY', 'PARTY_PHRASE']) {
    assert.match(declared, new RegExp(`\\bconst ${name}\\b`));
    assert.doesNotMatch(script, new RegExp(`\\b${name}\\b`), name);
  }
});
