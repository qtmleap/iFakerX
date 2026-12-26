// Badges, bracketed headings and the clauses of a note that ask for a recovery or a change, or only tell of one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { isIdleNote } from '../extension/src/analyzer-headings.ts';
import { REGISTRATION, TITLE, UNTITLED, assertPages, form, open, page } from './helpers/heading-scope.js';
import { signupContext } from '../extension/src/analyzer-signup.ts';

const captioned = text => fields => page(TITLE, form(fields, `<h2>${text}</h2>`));
const under = text => fields => page('<h2>Register your child</h2>', form(fields, `<h2>${text}</h2>`));
const badge = text => `<span class=badge>${text}</span>`;

test('a badge with any mark behind it hides no reset or change', async context => {
  await assertPages(context, 'refused', ['(Required): Reset password', 'Required - Reset password', '【必須】：パスワードの再設定', '必須項目：パスワードの再設定', '(Mandatory) Reset password', '(All fields required): Reset password',
    `${badge('必須項目')} パスワードの再設定`, `${badge('入力必須')} パスワードの再設定`, `${badge('必須項目')} 基本情報（変更）`, `${badge('入力必須')} ログイン情報（変更）`, `${badge('必須項目')} アカウント設定`].map(captioned));
  await assertPages(context, 'filled', ['必須項目：基本情報', 'Required - Your details', `${badge('入力必須')} ログイン情報`].map(captioned), UNTITLED);
});

test('a heading in brackets is read as one', async context => {
  await assertPages(context, 'refused', ['【ログイン】', '(Reset password)', '(Required) (Login)'].map(captioned));
  await assertPages(context, 'filled', ['【ログイン情報】', '【重要】ログイン情報', '(You can change your password later)'].map(captioned), UNTITLED);
});

test('a payment or a login in brackets before a registration title is one, unless it is waived', async context => {
  const headed = title => fields => page(`<h1>${title}</h1>`, form(fields));
  await assertPages(context, 'refused', ['[Checkout] Create an account', '【お支払い】会員登録', '【決済】会員登録', '【購入手続き】新規会員登録', '【ログイン】新規会員登録', '(Login) Create an account',
    '【お支払い・送料無料】会員登録', '(Checkout - free shipping) Create an account', '【購入手続き（登録不要）】会員登録'].map(headed));
  await assertPages(context, 'filled', ['【お支払い不要】新規会員登録', '【ログイン不要】会員登録', '【決済手数料無料】会員登録', '(Payment not required) Create an account', '【ログイン情報】会員登録', '【お支払い方法の登録不要】会員登録'].map(headed));
  await assertPages(context, 'filled', ['【お支払い不要】お客様情報'].map(captioned), UNTITLED);
});

test('a badge that ends like a sentence hides no reset', async context => {
  await assertPages(context, 'refused', ['Required. Reset password', 'Required, Reset password', '必須。パスワードの再設定', '必須、パスワードの再設定'].map(captioned));
  await assertPages(context, 'filled', ['Required. Your details'].map(captioned), UNTITLED);
});

test('a note asks for a change in the clause that names it, whatever the others say', async context => {
  await assertPages(context, 'refused', ['Login details (Reset your password, you can always change it later)', 'Login details (Manage your account. Always use a strong password.)', 'Login details (Account settings. Always keep your password safe.)',
    'Your details (Edit profile. Always keep it current.)', 'Login details (Password change. Always use a strong password.)', 'ログイン情報（パスワード変更。いつでもログインできます）', 'ログイン情報（アカウントの設定。いつでも変更できます）',
    'ログイン情報（パスワード変更。登録後にログインできます）'].map(captioned));
});

test('a recovery after the registration is one, unless it is only possible then', async context => {
  await assertPages(context, 'refused', ['ログイン情報（登録後にパスワードを再設定）', 'ログイン情報（登録後、パスワードを再設定）', '登録後にパスワードを再設定', '登録後、パスワードを再設定'].map(captioned));
  await assertPages(context, 'filled', ['ログイン情報（登録後にパスワードを再設定できます）', '登録後、パスワードを再設定できます', 'Login details (you can reset your password later)'].map(captioned), UNTITLED);
  for (const note of ['to change your password, you can always contact us', 'パスワードの再設定はマイページから', '後から変更できます']) assert.equal(isIdleNote(note), true, note);
});

test('managing something else is no change, and a recovery of the account goes by more names', async context => {
  await assertPages(context, 'filled', ['Your details (to manage your bookings)'].map(captioned), UNTITLED);
  await assertPages(context, 'refused', ['アカウントの回復', 'アカウント復元', 'Recovering your account', 'Your details (manage your account)'].map(captioned));
});

test('a note that marked fields are mandatory leaves a caption that of a part', async context => {
  const parts = ['Your details (fields marked with * are mandatory)', '基本情報（※は必須項目となります）', '基本情報（※印は必須になります）', '必須項目 基本情報'];
  await assertPages(context, 'foreign', parts.map(under));
  await assertPages(context, 'filled', parts.slice(0, 2).map(captioned), UNTITLED);
});

test('a long caption is read quickly', context => {
  for (const text of [`Welcome (${'必須になります'.repeat(3000)}x)`, `Welcome (${'mandatory'.repeat(2500)}x)`, 'Required - '.repeat(2000), '- * '.repeat(5000)]) {
    const { document } = open(context, captioned(text)('<input type=email autocomplete=email><input type=password autocomplete=new-password>'), REGISTRATION).window;
    const start = performance.now();
    assert.equal(signupContext(document).ok, true, text.slice(0, 40));
    assert.ok(performance.now() - start < 700, `${performance.now() - start} ms`);
  }
});
