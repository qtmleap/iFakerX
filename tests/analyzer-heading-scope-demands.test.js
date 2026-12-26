// What a title, the name around a form, a note behind a title or a button demands beside a registration, and what they only mention.
import test from 'node:test';
import { TITLE, UNTITLED, assertPages, form, page } from './helpers/heading-scope.js';

const titled = text => fields => page(`<h1>${text}</h1>`, form(fields));
const captioned = text => fields => page(TITLE, form(fields, `<h2>${text}</h2>`));
const pressed = text => fields => page(TITLE, `<form>${fields}<button>${text}</button></form>`);
const labelled = text => fields => page(`<section aria-labelledby=t><h1 id=t>${text}</h1><form>${fields}<button>Sign up</button></form></section>`);
const around = text => fields => page(`<div role=dialog aria-label="${text}"><h1>Sign up</h1><form>${fields}<button>Sign up</button></form></div>`);

test('a title that names the block around its form says no more there than as a title', async context => {
  await assertPages(context, 'filled', ['Create an account (you can change your settings later)', 'Create an account to save your preferences', 'Sign up for Acme Security', 'Sign up without payment', '会員登録（いつでも退会できます）', '会員登録（決済は発生しません）',
    '会員登録（ニックネームの設定）', 'Create an account (no credit card or payment required)', '会員登録（パスワードは後から再設定できます）', '<b>Sign up</b><i> for Acme Security</i>'].map(labelled), UNTITLED);
  await assertPages(context, 'refused', ['Create an account (payment required)', '会員登録（パスワードの再設定）'].map(labelled));
});

test('what a name around a registration waives, or advises for later, leads nowhere else', async context => {
  await assertPages(context, 'filled', ['Log in or sign up – no payment required', 'ログイン・会員登録（お支払い不要）', 'Create an account (no credit card or payment required)', '会員登録（パスワードは後から再設定できます）', 'Sign up / Log in', 'Log in or sign up',
    'ログイン・会員登録', '会員登録・パスワード設定', 'ログイン情報の設定', '会員登録・ログイン（パスワードを忘れずに）', 'Sign up to get updates'].map(around), UNTITLED);
});

test('a recovery or a change behind a registration in the name around it refuses it', async context => {
  await assertPages(context, 'refused', ['会員登録・ログイン・パスワードリセット', '会員登録・ログイン・パスワードをお忘れの方', 'Sign up or log in to change your password', 'Sign up or log in to update your account', 'Sign up or log in to delete your account',
    'Sign up or change your password', 'Sign up or delete your account', 'Sign up or edit your profile'].map(around));
});

test('so does one in any other order, and a login or a payment that is demanded there', async context => {
  await assertPages(context, 'refused', ['Sign up or log in to edit profile', '会員登録・パスワード変更', '会員登録・会員情報の変更', '会員登録・アカウント削除', '会員登録・ログインして会員情報の変更', '会員登録・ログイン情報の変更', 'ログイン・会員登録（お支払い必須）', '会員登録（ログイン必須）'].map(around));
});

test('a note behind a registration title that demands a payment or a login takes it back', async context => {
  await assertPages(context, 'refused', ['会員登録【重要・決済必須】', 'Create an account (payment required)', 'Create an account (Important &amp; payment required)', 'Create an account (checkout)', '会員登録（お支払い必須）', '会員登録（決済必須）', '会員登録（ログイン必須）',
    'Create an account (login is required)', '【必須&amp;パスワード再設定】パスワード入力'].map(titled));
});

test('one that demands neither, or a login only of those who have an account, does not', async context => {
  await assertPages(context, 'filled', ['Create an account (Already have an account? Login)', 'Create account (log in to update your details)', 'Create an account (no credit card or payment required)', '会員登録（お支払い不要）', '会員登録（決済は発生しません）', 'Create an account (payment is not required)',
    '会員登録（ログインはこちら）', '会員登録（すでに会員の方はログインが必要です）', '会員登録（ログインに必要な情報）', 'Create an account (login required if you already have one)'].map(titled));
});

test('a button that registers and takes a payment registers nothing', async context => {
  await assertPages(context, 'refused', ['Sign up and pay now', 'Sign up &amp; pay now', 'Create account and checkout', 'Register and proceed to checkout', '会員登録してお支払いへ'].map(pressed));
  await assertPages(context, 'refused', [fields => page(TITLE, `<form>${fields}<button type=button>Sign up and pay now</button></form>`)]);
  await assertPages(context, 'filled', ['Sign up', 'Sign up without payment', 'Sign up – no credit card or payment required', '会員登録（お支払い不要）', 'Sign up for PayPal'].map(pressed));
});

test('a login that spares the registration is not waived with it', async context => {
  await assertPages(context, 'refused', ['【ログインしたら登録不要】会員登録', '【ログインなら登録不要】会員登録', '【ログイン時は登録不要】会員登録', '【ログインの場合登録不要】会員登録', '(Login and registration not required) Create an account'].map(titled));
  await assertPages(context, 'filled', ['【お支払い不要・ログイン不要】会員登録', '(Payment and login not required) Create an account'].map(titled));
});

test('to delete or to leave is no topic of an advice for later', async context => {
  await assertPages(context, 'refused', ['会員情報（退会・マイページから変更可）', 'Your details (Delete, can edit later)'].map(captioned));
  await assertPages(context, 'filled', ['会員情報（変更・削除はいつでも可能）', 'Your details (Edit, update or delete later)'].map(captioned), UNTITLED);
});
