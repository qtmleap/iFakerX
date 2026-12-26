// Captions that ask to manage, recover or change an account, however they are marked, and the badges and brackets before a registration title.
import test from 'node:test';
import assert from 'node:assert/strict';
import { isIdleNote, isRegistrationCaption } from '../extension/src/analyzer-headings.ts';
import { signupContext } from '../extension/src/analyzer-signup.ts';
import { REGISTRATION, TITLE, UNTITLED, assertPages, form, open, page } from './helpers/heading-scope.js';

const captioned = text => fields => page(TITLE, form(fields, `<h2>${text}</h2>`));
const titled = text => fields => page(form(fields, `<h1>${text}</h1>`));

test('managing credentials or a qualified account is a change', async context => {
  await assertPages(context, 'refused', ['Login details (Manage your credentials)', 'Your details (Manage your user account)', 'Your details (Manage member profile)',
    'Login details (Manage your sign-in)', 'Manage your credentials', 'Manage your user account'].map(captioned));
  await assertPages(context, 'filled', ['Your details (to manage your bookings)', 'Your details (to manage your personal bookings)'].map(captioned), UNTITLED);
});

test('a recovery of the account is one with any particle, in the caption or in a note', async context => {
  await assertPages(context, 'refused', ['アカウントを回復', 'アカウントを復元', 'アカウントの復元', 'ログイン情報（アカウントの復元）', 'ログイン情報（アカウントの回復）', 'Restore your account', 'Login details (Restore your account)'].map(captioned));
  await assertPages(context, 'filled', ['ログイン情報（アカウント回復用）', 'ログイン情報（登録後にアカウントを復元できます）'].map(captioned), UNTITLED);
  assert.equal(isIdleNote('アカウントを復元。いつでもログインできます'), false);
});

test('a badge set off by a slash or a bar hides no reset', async context => {
  await assertPages(context, 'refused', ['Required / Reset password', '必須 / パスワードの再設定', '必須・パスワードの再設定', 'Required | Reset password'].map(captioned));
  await assertPages(context, 'filled', ['Required / Your details', '必須 / 基本情報'].map(captioned), UNTITLED);
});

test('every bracket a heading opens with is read, unless it waives what it names', async context => {
  await assertPages(context, 'refused', ['【重要】【ログイン】', '(All fields required) (Login)', '【ログイン】', '【ログイン】お客様情報', '【重要】 - 【ログイン】お客様情報'].map(captioned));
  await assertPages(context, 'filled', ['【お支払い不要】新規会員登録', '【ログイン不要】会員登録', '【決済手数料無料】会員登録', '【期間限定】【お支払い不要】会員登録', '(Payment not required) Create an account',
    'Create an account (Already have an account? Login)'].map(titled));
});

test('a polite announcement of a change asks for it', async context => {
  await assertPages(context, 'refused', ['ログイン情報（パスワードを変更します。いつでもログインできます）', 'ログイン情報（パスワードを変更いたします。いつでもログインできます）'].map(captioned));
  for (const verb of ['します', '致します', 'いたします', 'する', 'してください']) assert.equal(isIdleNote(`パスワードを変更${verb}。いつでもログインできます`), false, verb);
  assert.equal(isIdleNote('パスワードはいつでも変更できます'), true);
});

test('a bullet or a quotation mark before a caption is no part of it', async context => {
  await assertPages(context, 'refused', ['■パスワードの再設定', '●パスワードの再設定', '「パスワードの再設定」', '◆ パスワードの再設定', '■「パスワードの再設定」', '『ログイン』'].map(titled));
  for (const [text, registers] of [['「会員登録」', true], ['「会員登録」について', false]]) assert.equal(isRegistrationCaption(text), registers, text);
  await assertPages(context, 'filled', ['■会員登録', '▼ 新規会員登録', '「会員登録」'].map(titled), UNTITLED);
});

test('many brackets and marks before a caption are read quickly', context => {
  for (const text of ['【重要】'.repeat(4000), '【'.repeat(20000), '/ | ・'.repeat(5000), '「'.repeat(20000), '(a) - '.repeat(4000)]) {
    const { document } = open(context, captioned(text)('<input type=email autocomplete=email><input type=password autocomplete=new-password>'), REGISTRATION).window;
    const start = performance.now();
    assert.equal(signupContext(document).ok, true, text.slice(0, 40));
    assert.ok(performance.now() - start < 10_000, `${performance.now() - start} ms ${text.slice(0, 40)}`);
  }
});

test('credentials, the password and the account are managed or recovered by more words', async context => {
  const captioned = text => fields => page(TITLE, form(fields, `<h2>${text}</h2>`));
  await assertPages(context, 'refused', ['Reset your credentials', 'Change your credentials', 'Forgot credentials', 'パスワードの回復', 'パスワードを復元', 'パスワード復旧', 'Manage your password', 'Manage the account', 'Manage your security settings',
    'Manage your login', 'Restore access to your account', 'Restoring the account', 'Your details (restore access to your account)', 'Your details (manage your security settings)'].map(captioned));
  await assertPages(context, 'filled', ['Manage your bookings', 'パスワード回復用メールアドレス'].map(captioned), UNTITLED);
});
