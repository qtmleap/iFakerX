// Buttons that check out or place an order, titles that commit to a payment, and what only sounds like either.
import test from 'node:test';
import assert from 'node:assert/strict';
import { signupContext } from '../extension/src/analyzer-signup.ts';
import { EMAIL, HME, REGISTRATION, STANDARD, TITLE, assertPages, form, open, page, runBundle } from './helpers/heading-scope.js';

const titled = text => fields => page(`<h1>${text}</h1>`, form(fields));
const pressed = text => fields => page(TITLE, `<form>${fields}<button>${text}</button></form>`);
const linked = text => fields => page(TITLE, form(`${fields}<a href=/x>${text}</a>`));

test('a button that checks out by some means registers nothing', async context => {
  await assertPages(context, 'refused', ['Check out with PayPal', 'Continue to checkout with PayPal', 'Proceed to payment with PayPal', 'Proceed to secure checkout with PayPal', 'Checkout securely via Stripe'].map(pressed));
});

test('neither does one that places an order or completes a purchase', async context => {
  await assertPages(context, 'refused', ['Place order', 'Place your order', 'Complete purchase', 'Create account and place order', 'Buy now', '注文を確定する', 'ご注文を確定する', 'この内容で注文する', '登録して購入する', '今すぐ購入', 'ご購入手続きへ'].map(pressed));
});

test('one that registers by the account of a payment service does, and so does one beside a link that tells of a payment', async context => {
  await assertPages(context, 'filled', ['Sign up with Apple Pay', 'Sign up with PayPal', 'Sign up without payment', '会員登録（購入手続き不要）'].map(pressed));
  await assertPages(context, 'filled', ['Terms, privacy and payment policy', '利用規約・決済規約', 'Check out our plans'].map(linked));
});

test('a title that commits to a payment is refused', async context => {
  await assertPages(context, 'refused', ['ご購入手続き', 'Create account (payment due now)', 'Create an account (payment is due today)', '会員登録（お支払いが発生します）', '会員登録（登録時に決済が発生いたします）'].map(titled));
  await assertPages(context, 'refused', ['Create an account to pay now', 'Create an account to pay $10', 'Create an account to pay ￥1,000', 'Create an account to complete payment'].map(titled));
});

test('one that denies a payment, tells of its means or makes it easier is not', async context => {
  await assertPages(context, 'filled', ['会員登録（決済は発生しません）', '会員登録（お支払い不要）', '新規会員登録（購入手続きがスムーズになります）', '会員登録（お支払い方法：クレジットカード）', 'Create an account (no payment due now)'].map(titled));
  await assertPages(context, 'filled', ['Create an account to pay faster', 'Create an account to complete your profile', 'Create an account to make checkout faster', 'Create an account to track orders, update your profile and pay faster'].map(titled));
});

// Time on the processor, which other work on the machine does not add to.
async function assertQuick(run, text) {
  const start = process.cpuUsage();
  await run();
  const { user } = process.cpuUsage(start);
  assert.ok(user < 5_000_000, `${user / 1000} ms ${text.slice(0, 40)}`);
}
test('a payment that is said over and over is read in linear time', async context => {
  const FIELDS = `<input id=username autocomplete=username>${EMAIL}<input type=password autocomplete=new-password>`;
  for (const said of [`お支払い${'を入力'.repeat(26)}X`, `決済${'を入力'.repeat(25)}X`, `お支払い${'を入力'.repeat(10_000)}X`, `${'決済を'.repeat(10_000)}X`]) {
    const markup = titled(`会員登録（${said}）`)(FIELDS), { document } = open(context, markup, REGISTRATION).window;
    await assertQuick(() => assert.equal(signupContext(document).ok, true), said);
    for (const script of [STANDARD, HME]) await assertQuick(async () => assert.notEqual((await runBundle(context, script, markup, 'auto', REGISTRATION)).username, ''), said);
  }
});

test('repeated phone words on split inputs are read in linear time', async context => {
  const base = `<input id=username autocomplete=username>${EMAIL}<input type=password autocomplete=new-password>`;
  for (const said of [`${'携帯電話番号'.repeat(30)}X`, `${'mobilephone'.repeat(30)}X`, `${'携帯電話番号'.repeat(5_000)}X`]) {
    const markup = page(TITLE, form(`${base}<label for=t1>${said}</label><input id=t1 maxlength=3><input id=t2 maxlength=4><input id=t3 maxlength=4>`));
    for (const script of [STANDARD, HME]) await assertQuick(async () => assert.notEqual((await runBundle(context, script, markup, 'auto', REGISTRATION)).username, ''), said);
  }
});
