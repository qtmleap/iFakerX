// Signup forms where the anonymous email is the only thing the default settings can fill.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import * as analyzer from '../extension/src/analyzer.ts';
import { buildInlineScript } from '../extension/build.ts';
import { createInlineController } from '../extension/src/inline-controller.ts';
import { defaultSettings, resolvePolicy } from '../extension/src/site-settings.ts';
import { buildHmeScripts } from '../experimental/hme/build.ts';
import { nameReply } from './helpers/name-reply.js';

const profile = { kind: 'permission-scoped-https' };
const standard = new vm.Script(buildInlineScript({ profile }));
const experiment = new vm.Script(buildHmeScripts({ profile }).inline);
const origin = 'https://signup.example.org';
const ALIAS = 'fixture.alias@icloud.com';
const ORDINARY = 'iFakerX: Fill the empty fields of this form with dummy data?';
const DISCLOSED = { en: 'iFakerX: Fill the empty fields of this form with dummy data and your selected anonymous email address?', ja: 'iFakerX：このフォームの空欄にダミーデータと選択済みの匿名メールアドレスを入力しますか？' };
const BINDING = { documentEpoch: 'hme-epoch', revision: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  policyRevision: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', catalogRevision: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' };
const PASSWORD = '<input id=password type=password autocomplete=new-password>';
const page = fields => `<!doctype html><title>Create account</title><form><h1>Create account</h1>${fields}<button>Create account</button></form>`;
const FORMS = {
  'email and password': page(`<input id=email type=email>${PASSWORD}`),
  'email only': '<!doctype html><title>Create account</title><form><h1>Create account</h1><input id=email type=email autocomplete=email><button>Next</button></form>',
};
const DEFAULTS = { trigger: 'load', mode: 'confirm', autoApproved: false, nameStyle: 'any', fillPassword: false, fillTel: false };

const settle = async () => { for (let turn = 0; turn < 40; turn++) await new Promise(resolve => setImmediate(resolve)); };
const event = () => {
  const listeners = new Set();
  return { addListener: listener => listeners.add(listener), removeListener: listener => listeners.delete(listener), emit: (...values) => [...listeners].map(listener => listener(...values)) };
};

async function open(context, script, markup, { policy = {}, eligible = true, hold = false, approved = true, email = '', language = 'en', onConfirm, below = [] } = {}) {
  const dom = new JSDOM(markup, { url: origin + '/register', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom, { document } = window;
  const confirmations = [], asked = [], held = [];
  const box = { x: 0, y: 0, top: 0, left: 0, right: 120, bottom: 24, width: 120, height: 24 };
  window.HTMLElement.prototype.getClientRects = () => [box];
  window.HTMLElement.prototype.getBoundingClientRect = function () { return below.includes(this.id) ? { ...box, y: 5000, top: 5000, bottom: 5024 } : box; };
  document.querySelector('#email').value = email;
  window.browser = { i18n: { getUILanguage: () => language }, runtime: { id: 'unit', getURL: name => `safari-web-extension://unit/${name}`, onMessage: event(), connect: ({ name }) => {
    const port = { onMessage: event(), onDisconnect: event(), disconnect() {} };
    port.postMessage = message => {
      const base = { type: 'response', requestId: message.requestId };
      if (name === 'ifakerx-page-v4') {
        const reply = { ...base, protocol: 4, ok: true, origin, policy: { origin, enabled: true, excluded: false, ...DEFAULTS, ...policy },
          revision: 'policy-revision', documentEpoch: 'core-epoch', ...(message.type === 'name' ? nameReply(message) : {}) };
        queueMicrotask(() => port.onMessage.emit(reply));
        return;
      }
      asked.push(message.type);
      const reply = eligible ? { ...base, protocol: 1, ok: true, ...BINDING, ...(message.type === 'selected-fill' ? { alias: ALIAS } : {}) } :
        { ...base, protocol: 1, ok: false, reason: 'hme-disabled' };
      if (hold && message.type === 'eligibility') held.push(() => port.onMessage.emit(reply));
      else queueMicrotask(() => port.onMessage.emit(reply));
    };
    return port;
  } } };
  window.confirm = message => { confirmations.push(message); onConfirm?.(document); return approved; };
  context.after(() => { window.dispatchEvent(new window.Event('pagehide')); window.close(); });
  script.runInContext(dom.getInternalVMContext());
  await settle();
  return { window, document, confirmations, asked, held, value: id => document.getElementById(id)?.value ?? '',
    act: async (action, args = {}) => {
      const [reply] = await Promise.all(window.browser.runtime.onMessage.emit({ protocol: 4, type: 'page-action', action, args, documentEpoch: 'core-epoch' },
        { id: 'unit', url: 'safari-web-extension://unit/popup.html' }));
      await settle();
      return reply;
    } };
}

test('the policy used here is the one a new installation has', () => {
  const policy = resolvePolicy(defaultSettings(), origin, profile);
  assert.deepEqual(Object.fromEntries(Object.keys(DEFAULTS).map(key => [key, policy[key]])), DEFAULTS);
});

for (const [name, markup] of Object.entries(FORMS)) {
  test(`${name}: asks with the disclosure and fills only the selected address`, async context => {
    for (const language of ['en', 'ja']) {
      const run = await open(context, experiment, markup, { language });
      assert.deepEqual(run.confirmations, [DISCLOSED[language]]);
      assert.deepEqual([run.value('email'), run.value('password')], [ALIAS, '']);
      assert.deepEqual(run.asked, ['eligibility', 'selected-fill']);
    }
  });

  test(`${name}: nothing is asked or requested without a usable address, an empty field, or the add-on`, async context => {
    for (const [label, script, options] of [['standard flavor', standard, {}], ['disabled', experiment, { eligible: false }],
      ['prefilled', experiment, { email: 'existing@example.org' }], ['manual trigger', experiment, { policy: { trigger: 'manual' } }]]) {
      const run = await open(context, script, markup, options);
      assert.deepEqual(run.confirmations, [], label);
      assert.equal(run.value('email'), options.email ?? '', label);
      assert.equal(run.asked.includes('selected-fill'), false, label);
    }
  });

  test(`${name}: declining never requests the address`, async context => {
    const run = await open(context, experiment, markup, { approved: false });
    assert.deepEqual([run.confirmations, run.asked, run.value('email')], [[DISCLOSED.en], ['eligibility'], '']);
  });

  test(`${name}: slow eligibility holds the question, and typing meanwhile cancels it`, async context => {
    for (const typed of [false, true]) {
      const run = await open(context, experiment, markup, { hold: true });
      assert.deepEqual([run.confirmations, run.held.length], [[], 1]);
      if (typed) run.document.querySelector('#email').dispatchEvent(new run.window.Event('input', { bubbles: true }));
      for (const deliver of run.held) deliver();
      await settle();
      assert.deepEqual([run.confirmations, run.value('email')], typed ? [[], ''] : [[DISCLOSED.en], ALIAS]);
    }
  });

  test(`${name}: a form changed while the question is open is not filled`, async context => {
    for (const change of [document => { document.querySelector('#email').value = 'typed@example.org'; },
      document => { document.querySelector('#email').replaceWith(document.querySelector('#email').cloneNode()); },
      document => { document.querySelector('h1').textContent = 'Log in'; }]) {
      const run = await open(context, experiment, markup, { onConfirm: change });
      assert.equal(run.confirmations.length, 1);
      assert.notEqual(run.value('email'), ALIAS);
      assert.equal(run.asked.includes('selected-fill'), false);
    }
  });

  test(`${name}: approved automatic mode fills without a question`, async context => {
    const run = await open(context, experiment, markup, { policy: { mode: 'auto', autoApproved: true } });
    assert.deepEqual([run.confirmations, run.value('email'), run.value('password')], [[], ALIAS, '']);
  });

  test(`${name}: the popup names the email it leaves alone and never fills it`, async context => {
    const run = await open(context, experiment, markup, { policy: { trigger: 'manual' } });
    await run.act('generate');
    const scan = await run.act('scan');
    assert.deepEqual(Array.from(scan.skipped, ({ role, reason, target }) => [role, reason, target]), [['email', 'email', 'input#email']]);
    for (const [change, reasons] of [[email => { email.value = 'typed@example.org'; }, ['nonempty']], [email => { email.readOnly = true; }, ['readonly']], [email => { email.hidden = true; }, []]]) {
      const other = await open(context, experiment, markup.replace('<form>', '<form><input id=name autocomplete=name>'), { policy: { trigger: 'manual' } });
      change(other.document.querySelector('#email'));
      assert.deepEqual(Array.from((await other.act('scan')).skipped, ({ reason }) => reason), reasons);
    }
    await run.act('fill', { fillPassword: true });
    assert.equal(run.value('email'), '');
    assert.equal(run.asked.includes('selected-fill'), false);
  });
}

test('a standard field that cannot take any value falls back to the address alone', async context => {
  const markup = page(`<input id=email type=email><input id=user autocomplete=username maxlength=2>${PASSWORD}`);
  const run = await open(context, experiment, markup);
  assert.deepEqual([run.confirmations, run.value('email'), run.value('user')], [[DISCLOSED.en], ALIAS, '']);
  assert.deepEqual((await open(context, experiment, markup, { eligible: false })).confirmations, []);
  assert.deepEqual((await open(context, standard, markup)).confirmations, []);
});

test('a name field added later is still offered when the address is not available', async context => {
  const run = await open(context, experiment, FORMS['email and password'], { eligible: false });
  assert.deepEqual(run.confirmations, []);
  run.document.querySelector('#email').insertAdjacentHTML('afterend', '<input id=name autocomplete=name>');
  await new Promise(resolve => setTimeout(resolve, 700));
  await settle();
  assert.deepEqual(run.confirmations, [ORDINARY]);
  assert.deepEqual([run.value('name') !== '', run.value('email')], [true, '']);
});

test('with the focus trigger, touching the extra control asks once, and the ordinary question alone never does', async context => {
  for (const [label, resolved, expected] of [['disclosed', 'extra question', 1], ['not disclosed', undefined, 0]]) {
    const dom = new JSDOM(FORMS['email only'], { url: 'http://127.0.0.1:8769/register', pretendToBeVisual: true });
    context.after(() => dom.window.close());
    const { document } = dom.window, email = document.querySelector('#email');
    email.getBoundingClientRect = () => ({ left: 0, top: 0, right: 120, bottom: 24, width: 120, height: 24 });
    const messages = [];
    let filled = 0;
    const controller = createInlineController({ document, analyzer, language: 'en', isTrusted: () => true,
      generateCandidate: async () => ({}), readPolicy: async () => ({ ...DEFAULTS, trigger: 'focus', origin: 'http://127.0.0.1:8769', enabled: true }),
      confirmFill: message => { messages.push(message); return true; }, resolveConfirmMessage: () => resolved,
      prepareExtraFill: async () => ({ form: email.form, controls: [email], isCurrent: () => true, fill: () => { filled++; } }) });
    context.after(() => controller.destroy());
    await controller.start();
    assert.deepEqual(messages, []);
    for (let touch = 0; touch < 2; touch++) {
      email.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true }));
      email.focus();
      await settle();
      email.blur();
    }
    assert.deepEqual([messages, filled], [expected ? [resolved] : [], expected], label);
  }
});

// A mixed form offers an ordinary field and the anonymous email together.
const NAME = '<input id=name autocomplete=name>';
const MIXED = [['password', PASSWORD, { fillPassword: true }], ['name', NAME, {}]];
// The page script only trusts real input, which jsdom cannot produce.
const built = buildHmeScripts({ profile }).inline; // The minifier renames the event, not its property.
const trusting = built.replace(/(?<![\w$])[\w$]+\?\.isTrusted\s*===\s*(?:!0|true)/g, 'true');
const touchable = new vm.Script(trusting);

async function touch(run, id) {
  const target = run.document.getElementById(id);
  target.dispatchEvent(new run.window.Event('pointerdown', { bubbles: true }));
  target.focus();
  await settle();
}

test('touching the email of a form with an ordinary field asks once and fills both', async context => {
  assert.ok(trusting !== built && !/\?\.isTrusted/.test(trusting));
  for (const [id, field, extra] of MIXED) for (const first of ['email', id]) {
    const run = await open(context, touchable, page(`<input id=email type=email>${field}<input id=other>`), { policy: { trigger: 'focus', ...extra } });
    await touch(run, 'other');
    assert.deepEqual(run.confirmations, [], 'an unrelated field asks nothing');
    await touch(run, first);
    assert.deepEqual([run.confirmations, run.value('email'), run.value(id) !== ''], [[DISCLOSED.en], ALIAS, true], `${id} by ${first}`);
  }
});

test('touching the email of a mixed form asks nothing without a usable address or an empty email', async context => {
  for (const [id, field, extra] of MIXED) for (const options of [{ eligible: false }, { email: 'typed@example.org' }]) {
    const run = await open(context, touchable, page(`<input id=email type=email>${field}`), { ...options, policy: { trigger: 'focus', ...extra } });
    await touch(run, 'email');
    assert.deepEqual([run.confirmations, run.value(id)], [[], '']);
    await touch(run, id);
    assert.deepEqual([run.confirmations, run.value(id) !== '', run.value('email')], [[ORDINARY], true, options.email ?? '']);
  }
});

test('a page load with only the email on screen asks once, and declining writes nothing', async context => {
  for (const [id, field, extra] of MIXED) {
    const markup = page(`<input id=email type=email>${field}`);
    const run = await open(context, experiment, markup, { policy: extra, below: [id] });
    assert.deepEqual([run.confirmations, run.value('email'), run.value(id) !== ''], [[DISCLOSED.en], ALIAS, true], id);
    const declined = await open(context, experiment, markup, { policy: extra, below: [id], approved: false });
    assert.deepEqual([declined.confirmations, declined.value('email'), declined.value(id)], [[DISCLOSED.en], '', ''], id);
    for (const options of [{ below: [id], eligible: false }, { below: [id, 'email'] }]) {
      const silent = await open(context, experiment, markup, { policy: extra, ...options });
      assert.deepEqual([silent.confirmations, silent.value('email'), silent.value(id)], [[], '', ''], JSON.stringify(options));
    }
  }
});

const TOKENED = ['メールアドレス', 'メールアドレス<span>必須</span>', '【必須】メールアドレス', 'メールアドレス※必須', '※メールアドレス', '* Email address', 'Email address *', 'E-mail', 'Email address']
  .map(label => `<label for=email>${label}</label><input id=email type=text autocomplete=username>`);

test('a text box labelled as an email gets the address, not a username, whatever its token says', async context => {
  for (const field of TOKENED) {
    for (const [id, other, extra] of [['password', PASSWORD, {}], ...MIXED]) {
      const run = await open(context, experiment, page(field + other), { policy: extra });
      assert.deepEqual([run.confirmations, run.value('email')], [[DISCLOSED.en], ALIAS], `${field} ${id}`);
    }
    const focused = await open(context, touchable, page(field + NAME), { policy: { trigger: 'focus' } });
    await touch(focused, 'email');
    assert.deepEqual([focused.confirmations, focused.value('email')], [[DISCLOSED.en], ALIAS], field);
  }
});

test('the popup lists such a text box once, as an email it leaves alone', async context => {
  for (const script of [experiment, standard]) for (const field of TOKENED) {
    const run = await open(context, script, page(field + NAME), { policy: { trigger: 'manual' } });
    await run.act('generate');
    const scan = await run.act('scan');
    assert.deepEqual([Array.from(scan.fields, item => item.role), Array.from(scan.skipped, ({ role, reason, target }) => [role, reason, target])],
      [['fullName'], [['email', 'email', 'input#email']]], field);
    await run.act('fill', {});
    assert.deepEqual([run.value('email'), run.value('name') !== ''], ['', true], field);
  }
  const pair = await open(context, experiment, page(`${TOKENED[0]}<input id=again type=email>${NAME}`), { policy: { trigger: 'manual' } });
  assert.deepEqual(Array.from((await pair.act('scan')).skipped, ({ role, target }) => [role, target]), [['email', 'input#email'], ['email', 'input#again']]);
});

const labelled = (id, label, attributes = '') => `<label for=${id}>${label}</label><input id=${id} type=text ${attributes}>`;

test('a confirmation label gets the same address as the email above it', async context => {
  for (const label of ['メールアドレス(確認)', 'メールアドレス（確認用）※', 'Email confirmation', 'Email again', 'Re-enter email']) for (const token of ['', 'autocomplete=username']) {
    // Nothing but the labels says that this is a signup form with an email.
    const run = await open(context, experiment, page(`${labelled('email', 'メールアドレス※必須')}${labelled('again', label, token)}<input id=password type=password>`));
    assert.deepEqual([run.confirmations, run.value('email'), run.value('again')], [[DISCLOSED.en], ALIAS, ALIAS], `${label} ${token}`);
  }
});

test('the address is never offered for a code, a username or a loosely named field', async context => {
  const texts = ['Email verification code', 'Email OTP', 'メールアドレス確認コード', 'Email or username', 'Email / Username', 'メールアドレス または ユーザー名', 'Your email', 'ログインID（メールアドレス）'];
  for (const field of [...texts.flatMap(text => ['', 'autocomplete=username'].map(token => labelled('email', text, token))), '<input id=email type=text autocomplete=username placeholder="メールアドレス">']) {
    const run = await open(context, experiment, page(field + NAME + PASSWORD));
    assert.deepEqual([run.confirmations, run.value('name') !== '', run.asked.includes('selected-fill')], [[ORDINARY], true, false], field);
    assert.notEqual(run.value('email'), ALIAS, field);
  }
});

const ANNOTATED = ['メールアドレス（ログインID）', 'メールアドレス ※ログイン時に使用します', 'メールアドレス（PC・携帯）', 'メールアドレス 例）taro@example.com',
  'Email address (used to sign in)', 'Email (work)'];
const DECLARED = ['type=email', 'type=text autocomplete=email'];
const declared = (label, attributes) => `<label for=email>${label}</label><input id=email ${attributes}>`;

test('a declared email control may carry notes after its heading', async context => {
  for (const label of ANNOTATED) for (const attributes of DECLARED) {
    const run = await open(context, experiment, page(declared(label, attributes) + PASSWORD));
    assert.deepEqual([run.confirmations, run.value('email')], [[DISCLOSED.en], ALIAS], `${label} ${attributes}`);
  }
});

test('a declared email control asking for a code or offering a username is left alone', async context => {
  for (const label of ['Email verification code', 'Email OTP', 'Email or username', 'メールアドレス または ユーザー名',
    'Email or login ID', 'メールアドレス または ログインID', 'メールアドレス（ワンタイムパスワード）']) for (const attributes of DECLARED) {
    const run = await open(context, experiment, page(declared(label, attributes) + NAME + PASSWORD));
    assert.deepEqual([run.confirmations, run.value('email'), run.asked.includes('selected-fill')], [[ORDINARY], '', false], `${label} ${attributes}`);
  }
});

const FOREIGN = ['Email (guardian)', 'Email address (parent or guardian)', 'Email (child)', 'Email (Parent/Guardian)', 'Email - Spouse',
  'Email (emergency contact) *', "Parent's email", 'Emergency contact email', 'Email (legal guardian)', 'Email address of parent or guardian',
  'Email address (Parent or Legal Guardian)', 'Email (for guardian)', 'Email of guardian', 'Email: guardian', 'メールアドレス（緊急連絡先）', 'メールアドレス（親権者）',
  'メールアドレス（緊急時の連絡先）', 'メールアドレス（緊急時連絡先）', 'メールアドレス（緊急時のご連絡先）',
  'メールアドレス（緊急の連絡先）', 'メールアドレス（緊急のご連絡先）'];

test('a declared email of a relative or another party is left alone, next to the registrant\'s too', async context => {
  for (const label of FOREIGN) for (const attributes of DECLARED) {
    const other = `<label for=other>${label}</label><input id=other ${attributes}>`;
    const alone = await open(context, experiment, page(declared(label, attributes) + NAME + PASSWORD));
    assert.deepEqual([alone.confirmations, alone.value('email'), alone.asked.includes('selected-fill')], [[ORDINARY], '', false], `${label} ${attributes}`);
    const both = await open(context, experiment, page(declared('Email', attributes) + other + PASSWORD));
    assert.deepEqual([both.confirmations, both.value('email'), both.value('other')], [[DISCLOSED.en], ALIAS, ''], `${label} ${attributes}`);
  }
});

test('an emergency-time contact address is left alone in automatic mode too', async context => {
  for (const label of ['緊急時の連絡先', '緊急時連絡先', '緊急時のご連絡先', '緊急の連絡先', '緊急のご連絡先']) {
    const run = await open(context, experiment, page(declared(`メールアドレス（${label}）`, DECLARED[0]) + NAME + PASSWORD), { policy: { mode: 'auto', autoApproved: true } });
    assert.deepEqual([run.value('email'), run.asked.includes('selected-fill')], ['', false], label);
  }
});

test('a note about an emergency or a relative in passing does not make the address foreign', async context => {
  for (const label of ['Email (used in an emergency)', 'Email (for emergency notifications)', 'Email (we never share it with your parents)']) {
    const run = await open(context, experiment, page(declared(label, DECLARED[0]) + PASSWORD));
    assert.deepEqual([run.confirmations, run.value('email')], [[DISCLOSED.en], ALIAS], label);
  }
});

test('a guardian fieldset is never given the address', async context => {
  const group = (id, name) => `<fieldset><legend>Parent or Guardian</legend><label>Email<input type=email ${name} id=${id}></label></fieldset>`;
  for (const policy of [{}, { mode: 'auto', autoApproved: true }]) for (const name of ['name=parent_email', '']) {
    const alone = await open(context, experiment, page(group('email', name) + NAME + PASSWORD), { policy });
    assert.deepEqual([alone.value('email'), alone.asked.includes('selected-fill')], ['', false]);
    const both = await open(context, experiment, page(declared('Email', DECLARED[0]) + group('other', name) + PASSWORD), { policy });
    assert.deepEqual([both.value('email'), both.value('other')], [ALIAS, '']);
  }
});

// Captions that state whose data is asked for, even inside a registration step.
const OWNED_TITLES = ['Step 2: Registration - Shipping and Billing Addresses', '会員登録（保護者の連絡先）', "Step 2: Registration - Your child's contact details",
  "Registration - Spouse's Email", 'Create account - Billing', '緊急の連絡先', '緊急のご連絡先'];
// Registration captions that offer or waive something without asking for another party's data.
const PASSING_TITLES = ['Sign up for free shipping', 'Sign up for free shipping on your first order', 'Create an account for free shipping',
  'Create your account to save billing information', 'Sign up - no billing information required', '会員登録（請求情報は不要）', '会員登録（配送情報の入力は不要）'];

test('a numbered or emergency contact legend is never given the address', async context => {
  for (const title of ['Emergency contact (if registered)', 'Emergency contact (must be registered)', '2. Parent or Guardian', 'Register your emergency contact',
    '緊急連絡先の新規登録', '配送先の新規登録', 'お届け先の新規登録', 'Emergency contact (required for registration)', 'Shipping address registration',
    'Emergency contact registration', 'Emergency contact (to register)', 'Emergency contacts', '(2) Parent or Guardian',
    'Registration - Emergency Contact', '会員登録（緊急連絡先）', '会員登録者の緊急連絡先', 'Sign up - Emergency contact', 'Sign up - Emergency-contact', '会員登録（配送先）',
    'Step 2: Registration - Shipping Address', '2. Registration - Billing Address', '2. Sign up - Recipient Details', '2. 会員登録（配送住所）',
    '会員登録 緊急 連絡先', '緊急時の連絡先', '緊急時連絡先', '緊急時のご連絡先', ...OWNED_TITLES]) {
    for (const policy of [{}, { mode: 'auto', autoApproved: true }]) {
      const run = await open(context, experiment, page(`<fieldset><legend>${title}</legend>${declared('Email', DECLARED[0])}</fieldset>${NAME}${PASSWORD}`), { policy });
      assert.deepEqual([run.value('email'), run.asked.includes('selected-fill')], ['', false], title);
    }
  }
});

test('a signup title naming a parent does not make the address foreign', async context => {
  for (const title of ['Register (Parent)', 'Register - Parent', 'Sign-up (Parent)', 'Create your profile (Parent)']) {
    const run = await open(context, experiment, page(`<h2>${title}</h2>${declared('Email', DECLARED[0])}${PASSWORD}`));
    assert.equal(run.value('email'), ALIAS, title);
  }
});

test('a signup title mentioning family or delivery in passing keeps the address', async context => {
  for (const title of ['会員登録（ご家族でお得）', '1. 会員登録（ご家族でお得）', '2. 会員登録（ご家族でお得）', 'Step 1: Sign up for free delivery', 'Sign up for free delivery', ...PASSING_TITLES]) {
    for (const policy of [{}, { mode: 'auto', autoApproved: true }]) {
      const run = await open(context, experiment, page(`<fieldset><legend>${title}</legend>${declared('Email', DECLARED[0])}</fieldset>${PASSWORD}`), { policy });
      assert.equal(run.value('email'), ALIAS, title);
    }
  }
});

test('a password that will not be filled does not start a fill', async context => {
  const markup = page(NAME + PASSWORD + '<input id=email aria-label=Other>');
  for (const fillPassword of [false, true]) {
    const focused = await open(context, touchable, markup, { policy: { trigger: 'focus', fillPassword } });
    await touch(focused, 'password');
    assert.deepEqual([focused.confirmations, focused.value('password') !== ''], [fillPassword ? [ORDINARY] : [], fillPassword]);
    if (!fillPassword) await touch(focused, 'name');
    assert.deepEqual([focused.confirmations, focused.value('name') !== ''], [[ORDINARY], true]);
    for (const script of [standard, experiment]) {
      const loaded = await open(context, script, markup, { policy: { fillPassword }, below: ['name'] });
      assert.deepEqual([loaded.confirmations, loaded.value('name') !== ''], [fillPassword ? [ORDINARY] : [], fillPassword]);
    }
  }
});
