// Notes that waive a login or a payment, the marks behind them, polite requests, and what a named group around a registration may offer.
import test from 'node:test';
import { REGISTRATION, TITLE, UNTITLED, assertPages, form, page } from './helpers/heading-scope.js';

const titled = text => fields => page(`<h1>${text}</h1>`, form(fields));
const captioned = text => fields => page(TITLE, form(fields, `<h2>${text}</h2>`));
const child = note => titled(`会員登録（お子様のアカウント${note}）`);

test('a login or a payment that a note says is necessary is no waiver', async context => {
  await assertPages(context, 'refused', ['【ログインの必要があります】お客様情報', '【お支払いの必要があります】新規会員登録', '【決済の必要があります】会員登録', '【購入手続きの必要があります】会員登録', '【ログイン必要あります】会員登録', '【ログイン不要ではありません】会員登録'].map(titled));
});

test('a waiver takes back only what it names itself', async context => {
  await assertPages(context, 'refused', ['【お支払い不要・ログイン必須】新規会員登録', '【ログイン不要・お支払い】新規会員登録', '【決済手数料無料・ログイン必須】会員登録', '【ログイン不要 お支払い】会員登録', '【送料無料、お支払い不要、ログイン】会員登録', '【ログイン不要（お支払い）】会員登録',
    '(Payment not required - Login) Create an account', '(Login not required, Checkout) Create an account', '(Login not required. Checkout) Create an account', '(Payment not required -Login) Create an account'].map(titled));
  await assertPages(context, 'filled', ['【お支払い不要】新規会員登録', '【ログイン不要】会員登録', '【決済手数料無料】会員登録', '(Payment not required) Create an account', '【お支払い不要・ログイン不要】会員登録', '【ログイン不要・送料無料】会員登録', '【ログイン不要です】会員登録',
    '【お支払いの必要はありません】会員登録', '【ログインは必要ございません】会員登録', '(Payment not required, login not needed) Create an account', '(Payment not required.) Create an account'].map(titled));
  await assertPages(context, 'filled', ['【お支払い不要】お客様情報'].map(captioned), UNTITLED);
});

test('any mark between a note and a caption leaves the caption what it is', async context => {
  await assertPages(context, 'refused', ['【重要】、ログイン', '【重要】。お支払い', '(Important), Login', '(Note). Checkout', '(Notice)! Reset password', '【重要】！ログイン'].map(titled));
  await assertPages(context, 'filled', ['【重要】、会員登録', '(Important), Create an account', '(Notice)! Create an account'].map(titled));
});

test('a polite request is one behind a caption that speaks of later', async context => {
  await assertPages(context, 'refused', ['Details you can edit later (please reset your password)', 'Used for notifications (please log in)', 'Can be updated later (please change your password)', 'Please, reset your password', 'Please, log in', 'Your details (please, log in)'].map(captioned));
  await assertPages(context, 'filled', ['Please change your password later', 'Please, change your password later', 'Your details (please sign in after registering)'].map(captioned), UNTITLED);
  await assertPages(context, 'filled', ['Create an account (Already have an account? Login)', 'Create an account (please log in if you have one)', 'Create an account (Please sign in if you are already a member)'].map(titled));
});

const around = (tag, attributes, title = '<h1>Sign up</h1>', button = 'Sign up') => fields => page(`<${tag} ${attributes}>${title}<form>${fields}<button>${button}</button></form></${tag}>`);
test('a named group for a payment, a recovery or a change around a registration makes it none', async context => {
  await assertPages(context, 'refused', ['Payment', 'Checkout', 'Reset password', 'Account settings', 'Change your password', 'Choose a new password', 'お支払い', 'パスワードの再設定', '会員情報の変更',
    'Log in or reset password', 'Login / Checkout', 'Log in to pay now', 'ログイン・お支払い', 'Login details (change)', 'Payment or login'].map(label => around('fieldset', `aria-label="${label}"`)));
  await assertPages(context, 'refused', [fields => page(`<fieldset aria-label="Payment"><form><h1>Sign up</h1>${fields}<button>Sign up</button></form></fieldset>`), around('div', 'role=dialog aria-label="Reset password"'), around('section', 'aria-label="Checkout"')], REGISTRATION);
});

test('a named group for a login around a registration leaves it one', async context => {
  await assertPages(context, 'filled', ['Log in or sign up', 'Login', 'Sign in or create an account', 'ログイン・会員登録', 'ログインまたは新規登録', 'Log in to Acme or sign up', 'Sign up / Log in', 'Sign-in'].map(label => around('div', `role=dialog aria-label="${label}"`, '<h2>Sign up</h2>')), UNTITLED);
  await assertPages(context, 'filled', [around('section', 'aria-label="ログイン・会員登録"', '<h2>新規登録</h2>', '登録する')], UNTITLED);
});

test('an account of a child that has to be made, or whose data may be changed, is asked for', async context => {
  await assertPages(context, 'foreign', ['は無料ですが、登録する必要があります', 'は無料ですが、登録の必要があります', 'は無料ですが、登録が必要', 'は無料ですが、登録しなければなりません', 'は無料ですが、作成しなければいけません', 'は無料です。登録する必要がございます',
    'は登録後にアカウント情報の変更ができます', 'はマイページからプロフィール情報の変更ができます', 'も登録する必要があります', 'は無料で登録する必要があります'].map(child));
});

test('an account of a child that is waived or made elsewhere is not asked for', async context => {
  await assertPages(context, 'filled', ['は不要', 'は必須ではありません', 'は別途登録が必要です', 'は別途登録する必要があります', 'は登録後に追加してください', 'は、後から追加できます', 'は対象外', 'は無料', 'も作成できます',
    'は登録する必要はありません', 'は必要がありません', 'は無料ですが、登録の必要はありません', 'は不要ですが、メール認証が必要', 'も作成できますが、メールアドレスが必要', 'は任意ですが、メール認証をする必要があります', 'は不要ですが、メールアドレスを登録する必要があります'].map(child), UNTITLED);
});

test('a named group for a login that leads to something else around a registration makes it none', async context => {
  await assertPages(context, 'refused', ['ログインとお支払い', 'ログイン後にお支払い', 'ログイン後に購入手続き', 'ログインしてレジへ進む', 'ログイン後に退会', 'ログインと新しいパスワード', 'Log in for faster checkout', 'Log in before checkout', 'Log in — Express Checkout', 'Log in to complete payment',
    'Sign in to make a payment', 'Log in to complete checkout', 'Sign in to view account settings', 'Login or choose a new password', 'Sign in to pay', 'Log in then reset password', 'Log in to close your account'].map(label => around('div', `role=dialog aria-label="${label}"`)));
  await assertPages(context, 'filled', ['ログインと会員登録', 'ログイン・会員登録', 'Log in with Google or sign up', 'Log in to your account or sign up'].map(label => around('div', `role=dialog aria-label="${label}"`)), UNTITLED);
});

test('each part of a note before a caption is a request of its own', async context => {
  await assertPages(context, 'refused', ['【重要・お支払い必須】会員登録', '【送料無料・ログイン必須】会員登録', '【会員限定・ログイン必須】会員登録', '(Important, Payment required) Create an account', '(Free shipping - Login required) Create an account'].map(titled));
  await assertPages(context, 'filled', ['【重要・無料】会員登録', '【会員限定・送料無料】会員登録', '(Important, free) Create an account', '(Already have an account? Log in) Create an account'].map(titled));
});

test('a waiver behind something that is necessary, or comes first, takes back only itself', async context => {
  await assertPages(context, 'refused', ['(Payment required and login not required) Create an account', '(Login required and payment not required) Create an account', '(Checkout required and login not needed) Create an account',
    '【ログインしてお支払い不要】会員登録', '【お支払い後にログイン不要】会員登録', '【お支払い後ログイン不要】会員登録', '【ログインの上でお支払い不要】会員登録'].map(titled));
  await assertPages(context, 'filled', ['(Payment and login not required) Create an account', '(Payment not required and login not needed) Create an account', '【お支払い不要・ログイン不要】会員登録', '【お支払い不要】新規会員登録', '【ログインしていただく必要はありません】会員登録', '【お支払いは今後も不要】会員登録'].map(titled));
});

test('an account of a child that is necessary is asked for, whatever mark ends the clause', async context => {
  await assertPages(context, 'foreign', ['は無料ですが、登録が必要。', 'は無料ですが、登録が必要！', 'は無料ですが、登録が必要？', 'は無料ですが、登録が必要、同意してください', 'は無料ですが、登録が必要.', 'は登録しないと利用できません', 'は無料ですが、登録しないと利用できません', 'は登録しなければ利用できません'].map(child));
  await assertPages(context, 'filled', ['は別途登録が必要。', 'は登録の必要はありません。', 'は不要！', 'は登録しなくても利用できます', 'は無料ですが、登録は不要。'].map(child), UNTITLED);
});
