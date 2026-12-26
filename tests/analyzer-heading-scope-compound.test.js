// A registration that something else is asked for with: a payment, a recovery, a deletion or a login, and what only sounds like one.
import test from 'node:test';
import { REGISTRATION, TITLE, UNTITLED, assertPages, form, page } from './helpers/heading-scope.js';

const titled = text => fields => page(`<h1>${text}</h1>`, form(fields));
const captioned = text => fields => page(TITLE, form(fields, `<h2>${text}</h2>`));
const pressed = text => fields => page(TITLE, `<form>${fields}<button>${text}</button></form>`);
const linked = text => fields => page(TITLE, `<form>${fields}<a href=/x>${text}</a><button>Next</button></form>`);
const labelled = text => fields => page(`<section aria-labelledby=t><h1 id=t>${text}</h1><form>${fields}<button>Sign up</button></form></section>`);
const around = text => fields => page(`<div role=dialog aria-label="${text}"><h1>Sign up</h1><form>${fields}<button>Sign up</button></form></div>`);

const COMPOUND = ['Create an account to shop and pay now', 'Sign up for Acme and reset your password', 'Sign up and pay now', 'Sign up or reset your password', 'Create account and checkout', '会員登録・ログイン・パスワードリセット', '会員登録・アカウント削除',
  'Create an account and checkout', 'Create account and proceed to checkout', 'Sign up or change your password', '会員登録してお支払いへ', 'Create an account – payment required', '会員登録・決済必須'];
const LOGINS = ['会員登録・ログイン必須', 'Sign up / Login required', 'Sign up – Login is required'];

test('a title that registers and asks for something else is refused', async context => {
  await assertPages(context, 'refused', [...COMPOUND, ...LOGINS].map(titled));
});

test('so is one that names the block around its form', async context => {
  await assertPages(context, 'refused', [...COMPOUND, ...LOGINS].map(labelled));
  await assertPages(context, 'refused', LOGINS.map(around));
});

test('a title that names its block may have an icon or a logo, and tell what an account is for', async context => {
  await assertPages(context, 'filled', ['Create an account <span aria-hidden="true">→</span> to save your preferences', '<img alt="Acme"> Sign up for Acme Security', 'Create an account (you can change your settings later)',
    'Create an account to manage your profile and settings', '会員登録・プロフィール設定'].map(labelled), UNTITLED);
});

test('what an account is for is not asked for with it', async context => {
  await assertPages(context, 'filled', ['Create an account to view or update your profile', 'Create an account for faster ordering and checkout', 'Create an account to track orders, update your profile and pay faster', 'Sign up with your email', 'Create an account for faster checkout',
    '会員登録・ログイン', '会員登録・プロフィール設定', '会員登録すると、会員情報の変更やお支払いが簡単に'].map(titled), UNTITLED);
});

test('a note behind a title may name the payment it demands in any words', async context => {
  await assertPages(context, 'refused', ['Create an account (card payment required)', 'Create an account (express checkout)', 'Create an account (immediate payment required)', 'Sign up (pay $10)', 'Sign up (check out)',
    '会員登録（カード決済必須）', '会員登録（クレジットカード決済必須）', '会員登録（クレジット決済）', '会員登録（事前決済必須）', '【カード決済必須】会員登録'].map(titled));
});

test('a button may name the payment it takes in any words', async context => {
  await assertPages(context, 'refused', ['Sign up and complete payment', 'Sign up and complete checkout', 'Sign up and make payment', '会員登録してカード決済へ', '会員登録してクレジットカードでお支払い', '会員登録・カード決済へ進む'].map(pressed));
});

test('a payment that is told of, waived or made easier is not demanded', async context => {
  await assertPages(context, 'filled', ['新規会員登録（購入手続きがスムーズになります）', '会員登録（お支払い方法：クレジットカード）', '会員登録（購入手続きには会員登録が必要です）', 'Create an account (account required for checkout)', 'Create an account (faster checkout)',
    'Create an account (no upfront payment required)', 'Create an account (no credit card or payment required)', "Create an account (payment isn't required)", 'Create an account (payment methods: Visa, Mastercard)', 'Sign up (save 10% at checkout)'].map(titled));
  await assertPages(context, 'filled', ['Sign up for PayPal', 'Sign up with Apple Pay', 'Sign up – no upfront payment required'].map(pressed));
});

test('what a login needs is no login that everybody needs', async context => {
  await assertPages(context, 'filled', ['会員登録（ログインにはメールアドレスが必要です）', '会員登録（ログイン時に必要です）', '会員登録（ログインの際に必要です）', '会員登録（ログインするにはメールアドレスが必要です）'].map(titled));
  await assertPages(context, 'filled', ['ログイン情報（ログインにはメールアドレスが必要です）', 'Account information (login email is required)', 'Account information (login password required)'].map(captioned));
  await assertPages(context, 'refused', ['会員登録（ログインが必要です）', 'Create an account (login required)'].map(titled));
});

test('a link to the terms of a payment demands none', async context => {
  await assertPages(context, 'filled', ['Terms, privacy and payment policy', '利用規約・決済規約', '特定商取引法・お支払い方法', 'Shipping and payment'].map(linked), REGISTRATION);
});
