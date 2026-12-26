// What the words of a title, a note or a label ask for: a waiver beside another purpose, the account of a child, and a password that exists already.
import test from 'node:test';
import assert from 'node:assert/strict';
import { isIdleNote } from '../extension/src/analyzer-headings.ts';
import { signupContext } from '../extension/src/analyzer-signup.ts';
import { EMAIL, REGISTRATION, TITLE, UNTITLED, assertPages, detect, form, open, page } from './helpers/heading-scope.js';

const titled = text => fields => page(form(fields, `<h1>${text}</h1>`));
const captioned = text => fields => page(TITLE, form(fields, `<h2>${text}</h2>`));
const child = note => titled(`会員登録（お子様のアカウント${note}）`);

test('what is free or not needed beside a login or a payment waives neither', async context => {
  await assertPages(context, 'refused', ['【ログイン必須・利用無料】お客様情報', '[Checkout – no fees] Your details', '[Checkout - Free] Create an account', '(Checkout, no fees) Create an account',
    '【お支払い・手数料無料】会員登録', '【お支払い（手数料無料）】会員登録', '【購入手続き・会員登録なし】会員登録', '【お支払い・ログインなし】会員登録', '【ログイン・手数料無料】会員登録'].map(titled));
  await assertPages(context, 'refused', ['【ログイン必須 利用無料】会員登録', '【ログイン必須で登録不要】会員登録', '(Checkout - card not required) Create an account', '【お支払いに必要な情報】会員登録'].map(titled));
});

test('a waiver of the login or the payment itself is one', async context => {
  await assertPages(context, 'filled', ['【お支払い不要】新規会員登録', '【ログイン不要】会員登録', '【決済手数料無料】会員登録', '(Payment not required) Create an account', '【ログインは必要ありません】会員登録', '(Log-in is not needed) Create an account'].map(titled));
  await assertPages(context, 'filled', ['【お支払い不要】お客様情報'].map(captioned), UNTITLED);
});

test('a bracket behind any mark is read like the first', async context => {
  await assertPages(context, 'refused', ['【重要】、【ログイン】新規会員登録', '(Important), (Login) Create an account', '【重要】。【ログイン】新規会員登録', '(Important). (Login) Create an account'].map(titled));
  await assertPages(context, 'filled', ['【重要】、【ログイン不要】新規会員登録', '(Important), (Free) Create an account'].map(titled));
});

test('an account of a child that must be made, or may only be changed, is asked for', async context => {
  await assertPages(context, 'foreign', ['は無料ですが、登録は必須です', 'は必須でございます', 'は必須であります', 'は登録後に変更できます', 'は後から変更できます'].map(child));
  await assertPages(context, 'foreign', ['は無料です。登録が必要です', 'は無料ですが、アカウントの作成は必須です', 'は登録後に内容を変更できます', 'はマイページから変更できます', 'は後から変更することができます'].map(child));
});

test('an account of a child that is offered or waived in any clause is not', async context => {
  await assertPages(context, 'filled', ['は不要', 'は必須ではありません', 'は別途登録が必要です', 'は登録後に追加してください', 'は、後から追加できます', 'はマイページから', 'は対象外', 'は無料', 'も作成できます'].map(child), UNTITLED);
  await assertPages(context, 'filled', ['は必須ではございません', 'は後から追加・変更できます', 'は不要ですが、メールアドレスの登録は必須です', 'は別途、登録が必要です'].map(child), UNTITLED);
});

test('a polite request for a reset is one, and an advice for later is none', async context => {
  await assertPages(context, 'refused', ['Please reset your password', '(Required) Please reset your password', 'Please change your password (you can change it later)', 'Login details (please reset your password)', 'Please log in'].map(captioned));
  await assertPages(context, 'filled', ['Please change your password later', 'Login details (please update your password later)', 'Please enter your details'].map(captioned), UNTITLED);
  assert.equal(isIdleNote('please change your password later'), true);
});

test('a login goes by its other names', async context => {
  await assertPages(context, 'refused', ['サインイン', 'アカウントにログイン', 'アカウントにサインイン', 'アカウントへのログイン'].map(captioned));
  await assertPages(context, 'refused', ['【サインイン】会員登録', 'サインイン'].map(titled));
  await assertPages(context, 'filled', ['サインイン情報', 'サインイン用パスワード'].map(captioned), UNTITLED);
  await assertPages(context, 'filled', ['【サインイン不要】会員登録'].map(titled));
});

test('a password that exists already by any of its names makes a form that changes it', async context => {
  const old = label => fields => page(TITLE, form(`${fields}<label>${label}<input type=password></label>`));
  await assertPages(context, 'refused', ['Old password', 'Your current password', '旧パスワード', '現在ご利用中のパスワード', '現在のパスワード', 'Existing password', '今お使いのパスワード', 'これまでのパスワード'].map(old));
  const own = label => `<label>Email<input id=email type=email autocomplete=email></label><label>${label}<input type=password autocomplete=new-password></label>`;
  for (const label of ['Password', '今後ご利用になるパスワード']) assert.equal(detect(context, page(TITLE, form(own(label))), REGISTRATION).ok, true, label);
});

test('long notes and titles are still read quickly', context => {
  for (const text of [`【ログイン${'必須・'.repeat(5000)}無料】`, `(${'payment '.repeat(5000)}) Create an account`, '【重要】、'.repeat(4000), `会員登録（お子様のアカウント${'は無料、登録'.repeat(4000)}）`, `please ${'please '.repeat(4000)}`]) {
    const { document } = open(context, captioned(text)(`${EMAIL}<input type=password autocomplete=new-password>`), REGISTRATION).window;
    const start = performance.now();
    signupContext(document);
    assert.ok(performance.now() - start < 10_000, `${performance.now() - start} ms ${text.slice(0, 40)}`);
  }
});
