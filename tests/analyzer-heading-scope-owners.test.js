// Whose data a form asks for and what it is for, said by possessives, part captions, groups around it, accessible names and title parts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scanDocument } from '../extension/src/analyzer.ts';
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
const group = (legend, content, attributes = '') => `<fieldset><legend ${attributes}>${legend}</legend>${content}</fieldset>`;
// The fields of a form that stand behind it, each naming it.
const owned = fields => fields.replaceAll('<input', '<input form=f');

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

const POSSESSIVES = ["Registration - Child's full name", "Registration - Child's date of birth", "Registration - Child's login details", "Create account - Child's birthday", "Registration - Children's full names",
  "Registration - Child's account", 'Registration - Child’s profile', "Registration - Guardian's full name", "Registration - Child's account - Macy's Kids", "Register your child's account", "Register your child's details"];
test('a possessive names whose data a registration asks for, in a heading, a page title and a button', async context => {
  await assertForeign(context, REGISTRATION, POSSESSIVES.map(text => titled(text)), 2);
  for (const text of POSSESSIVES) {
    assert.notEqual(refusal(context, titled(text)(NAME + EMAIL + PLAIN), UNTITLED), 'ok', text);
    assert.equal(detect(context, page(TITLE, form(EMAIL + NEW)), { title: text, path: '/register' }).ok, false, text);
    assert.equal(detect(context, titled('Create an account', text)(EMAIL + NEW), REGISTRATION).ok, false, text);
  }
  for (const text of POSSESSIVES.slice(-2)) assert.equal(detect(context, titled(text)(EMAIL + PLAIN), UNTITLED).ok, false, `${text} titles no registration`);
  await assertRefused(context, { title: POSSESSIVES[0], path: '/register' }, [fields => page(TITLE, form(fields))]);
});

test('the possessive of a place or a shop is nobody\'s', async context => {
  const own = ["Create account - Children's Hospital", "Registration - Children's Museum", 'Sign up for the Children’s Theatre', "Sign up for Children's Hospital", "Register - Macy's", "Create account - Macy's Rewards"];
  await assertAccepted(context, UNTITLED, own.map(text => titled(text)));
  for (const text of own) assert.equal(fillName(context, titled('Create an account', text)(NAME + EMAIL + PLAIN), { title: text, path: '/register' }), FULL_NAME, text);
  await assertForeign(context, REGISTRATION, [titled("Registration - Children's place of birth")], 0);
});

const PARTIES = [["Register your child's account", 'Your details'], ['お子様のアカウント作成', '基本情報'], ['Acme School - Register your child', 'Your details'], ['お子様の登録', 'ログイン情報'], ['Emergency contact', 'Account information']];
test('a caption of a part does not end a heading of its rank about someone else', async context => {
  await assertForeign(context, REGISTRATION, PARTIES.map(([title, part]) => fields => page(`<h2>${title}</h2>`, form(fields, `<h2>${part}</h2>`))), 2);
  // It does once that heading had fields of its own, which are then the only ones left out.
  const layout = fields => page(TITLE, form(`<h2>Emergency contact</h2><input id=other autocomplete=tel><h2>Your details</h2>${fields}`));
  await assertAccepted(context, REGISTRATION, [layout]);
  const { document } = open(context, layout(NAME + EMAIL + NEW), REGISTRATION).window;
  assert.deepEqual(scanDocument(document).skipped.map(({ target, reason }) => [target, reason]), [['input#other', 'unsupported']]);
});

test('an inert heading neither ends nor starts what is about someone else', async context => {
  await assertForeign(context, REGISTRATION, ['<h1 inert>Create account</h1>', '<div inert><h1>Create account</h1></div>'].map(idle => fields => page('<h1>Register your child</h1>', idle, form(fields))));
  await assertForeign(context, REGISTRATION, [fields => page('<h1>Register your child</h1>', form(fields, '<h1 inert>Create account</h1>'))]);
  await assertAccepted(context, UNTITLED, [fields => page(TITLE, '<h2 inert>Emergency contact</h2>', form(fields))]);
});

test('the legend of a group around the form says whose data it asks for', async context => {
  await assertForeign(context, REGISTRATION, ['Register your child', 'お子様の情報', 'Shipping address', 'Emergency contact', '<img alt="Guardian">'].map(legend => fields => page(TITLE, group(legend, form(fields)))), 2);
  await assertForeign(context, REGISTRATION, [fields => page(TITLE, group('Emergency contact', `<form><input type=search></form><fieldset>${form(fields)}</fieldset>`)),
    fields => page(TITLE, `<form id=f>${fields}</form>`, group('Register your child', '<button form=f>Next</button>'))]);
  await assertAccepted(context, UNTITLED, [fields => page(TITLE, group('Your details', form(fields))), fields => page(TITLE, group('Emergency contact', form(fields), 'hidden')), fields => page(TITLE, group('Emergency contact', form(fields), 'inert')),
    fields => page(group('Shipping address', `<form><input type=email><button>Send</button></form><div>${TITLE}${form(fields)}</div>`))]);
});

test('a group of controls elsewhere speaks for those alone', async context => {
  const layout = fields => page(TITLE, `<form id=f>${fields}<button>Next</button></form>`, group('Emergency contact', '<input id=other form=f autocomplete=tel>'));
  await assertAccepted(context, UNTITLED, [layout]);
  const { document } = open(context, layout(NAME + EMAIL + NEW), REGISTRATION).window;
  assert.deepEqual(scanDocument(document).skipped.map(({ target, reason }) => [target, reason]), [['input#other', 'unsupported']]);
});

test('the group around an image button elsewhere speaks against its form', async context => {
  const layout = (legend, attributes) => fields => page(TITLE, `<form id=f>${fields}</form>`, group(legend, '<input form=f type=image alt=Next>', attributes));
  await assertRefused(context, REGISTRATION, [layout('Reset password'), layout('パスワードの再設定'), layout('<img alt="Reset password">')]);
  await assertAccepted(context, UNTITLED, [layout('Your details'), layout('Reset password', 'hidden')]);
  const root = `<form id=f>${EMAIL}${NEW}</form><fieldset><legend>Reset password</legend><input form=f type=image alt=Next></fieldset>`;
  assert.equal(detect(context, root, REGISTRATION).ok, false, 'a group directly in the body');
});

test('a heading before the fields behind an empty form speaks against it', async context => {
  const behind = (heading, inside = '') => fields => page(`<form id=f>${inside}</form>`, heading, owned(fields.replace(/<\/?label>|Email/g, '')), '<button form=f>Next</button>');
  const email = '<input id=email type=email autocomplete=email>';
  for (const heading of ['<h1>Reset password</h1>', '<div><h2>パスワード再設定</h2></div>']) for (const inside of ['', '<input type=hidden name=token>', '<button>Next</button>']) {
    assert.equal(detect(context, behind(heading, inside)(email + NEW), REGISTRATION).ok, false, heading + inside);
  }
  assert.equal(detect(context, behind('<h1>Your details</h1>')(email + NEW), REGISTRATION).ok, true);
  assert.equal(detect(context, behind('<h1>Create account</h1>')(email + PLAIN), UNTITLED).ok, false, 'it only speaks against the form');
  assert.equal(detect(context, page(TITLE, behind('<h1>Your details</h1>')(email + PLAIN)), UNTITLED).ok, true, 'and replaces no title before it');
  const complete = page(TITLE, `<form id=f>${EMAIL}${NEW}<button>Next</button></form>`, '<h1>Reset password</h1><input form=f name=other>');
  assert.equal(detect(context, complete, REGISTRATION).ok, true, 'a heading behind the fields of the form');
  for (const [name, script] of [['standard', STANDARD], ['hme', HME]]) for (const mode of ['confirm', 'auto']) {
    const fields = name === 'standard' ? `<input id=username autocomplete=username>${email}` : email;
    const run = (heading, target) => runBundle(context, script, behind(heading)(fields), mode, target);
    const refused = await run('<h1>Reset password</h1>', REGISTRATION), accepted = await run('<h1>Your details</h1>', REGISTRATION);
    assert.deepEqual([refused.username, refused.email, refused.filled, refused.confirmations], ['', '', false, []], `${name} ${mode}`);
    assert.ok(accepted.username || accepted.email === ALIAS, `${name} ${mode}`);
  }
});

test('a heading speaks by its accessible names too', async context => {
  const named = text => [`<h1><img alt="${text}"></h1>`, `<h1 aria-label="${text}"><svg></svg></h1>`, `<span id=label hidden>${text}</span><h1 aria-labelledby=label>→</h1>`];
  const above = heading => fields => page(heading, form(fields));
  await assertRefused(context, REGISTRATION, [...named('Reset password'), ...named('パスワード再設定')].map(above), 3);
  await assertForeign(context, REGISTRATION, [...named('Register your child'), ...named('お子様のアカウント作成')].map(above), 2);
  await assertRefused(context, REGISTRATION, [fields => page('<header><h1><img alt="Reset password"></h1><h2>Welcome</h2><a href="/help">Help</a></header>', form(fields, '<h2>Create an account</h2>'))]);
  await assertAccepted(context, UNTITLED, ['<h2><img alt="Acme"></h2>', '<h2 aria-label="Your details">→</h2>'].map(heading => fields => page(TITLE, form(fields, heading))), 2);
});

test('spaces between Japanese words hide no owner', async context => {
  const parts = '<span id=a>お子様の</span><span id=b>アカウント作成</span>';
  await assertRefused(context, REGISTRATION, [fields => page(TITLE, parts, form(fields).replace('<button>Next', '<button aria-labelledby="a b">→'))]);
  await assertRefused(context, { title: 'お子様の アカウント作成', path: '/register' }, [fields => page(TITLE, form(fields))]);
  await assertRefused(context, { title: 'Acme | お子様の　会員 登録', path: '/register' }, [fields => page(TITLE, form(fields))], 0);
  await assertForeign(context, REGISTRATION, [titled('お子様の アカウント 作成'), titled('<span>お子様の</span>\n<span>登録</span>')]);
  assert.equal(fillName(context, page(TITLE, form(NAME + EMAIL + NEW)), { title: '子ども服の ミキ 会員登録', path: '/register' }), FULL_NAME);
});

test('what a colon adds to login data in a page title stays with it', async context => {
  const refused = ['Acme | Sign in info: recover', 'Acme | ログイン情報：変更', 'Acme | ログイン用パスワード：再設定', 'Acme - Login details: change', 'Acme: Login details: change', 'Sign in info: recover', 'Acme: Reset password', 'Acme：パスワード再設定'];
  await assertRefused(context, { title: refused[0], path: '/start' }, [fields => page(form(fields))]);
  for (const title of refused) assert.equal(detect(context, page(form(EMAIL + NEW)), { title, path: '/start' }).ok, false, title);
  for (const title of ['Acme | Login details: email and password', 'Acme | ログイン情報：入力', 'Acme: Create account', 'Create account: Acme']) {
    assert.equal(detect(context, page(TITLE, form(EMAIL + NEW)), { title, path: '/start' }).ok, true, title);
  }
});

test('further wordings of a recovery or a change are known, and a note about later is none', async context => {
  const changes = ['ログインパスワードの再作成', 'ログインIDの再通知', 'ログインIDの再取得', 'パスワードの再通知', 'ログインID（メールアドレス）の変更', '登録情報を変更', '会員情報を変更する', 'メールアドレス・パスワードの変更', 'Change your login details',
    'Update your sign-in information', 'Edit your login info', 'Forgot your login ID?'];
  await assertRefused(context, REGISTRATION, changes.map(text => titled(text)), 1);
  for (const text of changes) assert.equal(detect(context, titled('Create an account', text)(EMAIL + NEW), REGISTRATION).ok, false, text);
  const notes = ['ログイン情報（後から変更できます）', 'Login details (you can change these later)', 'ログイン情報 ※後から変更できます', 'ログイン情報【後で変更可】', 'アカウントを作成', 'Update me by email', 'Choose your login ID'];
  await assertAccepted(context, UNTITLED, notes.map(note => fields => page(TITLE, form(fields, `<h2>${note}</h2>`))), 2);
});

test('a selected switch is no offer in any case of its state', async context => {
  const beside = state => fields => page('<h2>Create your account</h2>', `<button type=button ${state}>Sign up</button>`, form(fields));
  await assertAccepted(context, UNTITLED, ['aria-selected=TRUE', 'aria-pressed=True'].map(beside), 2);
  assert.equal(detect(context, beside('aria-pressed=FALSE')(EMAIL + PLAIN), UNTITLED).ok, false);
});

test('the possessive of someone else is known in any place of a registration title', async context => {
  const others = ["Registration of your child's account", "Registration for Children's accounts", "Create account for Child's profile", "Registration | Child's account", "Registration - Child's account: Macy's Kids",
    "Registration - Child's full name: Macy's Kids", "Registration - Your children's hospital records", "Registration - Children's clinic number", "Register your child at Boston Children's Hospital"];
  await assertForeign(context, REGISTRATION, others.map(text => titled(text)));
  for (const text of others) {
    assert.equal(detect(context, page(TITLE, form(EMAIL + NEW)), { title: text, path: '/register' }).ok, false, text);
    assert.equal(detect(context, titled('Create an account', text)(EMAIL + NEW), REGISTRATION).ok, false, text);
  }
  for (const title of [others[0], others[3], others[4]]) await assertRefused(context, { title, path: '/register' }, [fields => page(TITLE, form(fields))]);
});

test('a place for children owns nothing with a city before it, behind a colon or above the registration', async context => {
  const own = ["Create account - Boston Children's Hospital", "Sign Up - Nationwide Children's Hospital", "Create account - St. Jude Children's Hospital", "Create account: Children's Hospital",
    "Registration for Children's Hospital", "Create account - Children's Hospital of Philadelphia"];
  await assertAccepted(context, UNTITLED, own.map(text => titled(text)));
  for (const text of own) assert.equal(fillName(context, titled('Create an account', text)(NAME + EMAIL + PLAIN), { title: text, path: '/register' }), FULL_NAME, text);
  await assertAccepted(context, UNTITLED, [fields => page("<h1>Children's Hospital</h1>", form(fields, '<h2>Create an account</h2>'))]);
});

test('the logo of a site owns no fields, but a heading by an image may', async context => {
  const logos = ['<h1><a href="/"><img alt="ベビー・子ども服の通販 ミキ"></a></h1>', '<h1><a href="https://example.com/"><img alt="The Children\'s Place"></a></h1>', '<h1><a href="/"><img alt="家族で楽しむ キャンプ用品"></a></h1>',
    '<h1 aria-label="子ども服のミキ"></h1>', '<h1><a href="/">子ども服のミキ</a></h1>', '<a href="/"><h1>子ども服のミキ</h1></a>'];
  await assertAccepted(context, UNTITLED, logos.map(logo => fields => page(logo, form(fields, '<h2>Create an account</h2>'))), 2);
  const stated = ['<h1><img alt="Emergency contact"></h1>', '<h1><img alt="Register your child"></h1>', '<h1><a href="/"><img alt="Shipping address"></a></h1>', '<h1>Recipient <a href="#to">#</a></h1>'];
  await assertForeign(context, REGISTRATION, stated.map(heading => fields => page(heading, form(fields))));
  await assertRefused(context, REGISTRATION, [fields => page('<h1 aria-label="パスワード再設定"></h1>', form(fields))]);
});

test('a caption of a part is known by its accessible names, in pieces and for login or contact data', async context => {
  const parts = ['<h2><img alt="Your details"></h2>', '<h2 aria-label="Your details">→</h2>', '<h2><span>基本</span> <span>情報</span></h2>', '<h2>Login details</h2>', '<h2>Log-in info</h2>', '<h2>Your sign in details</h2>', '<h2>Contact details</h2>',
    '<h2><img alt="Step 1 of 2"></h2>'];
  await assertForeign(context, REGISTRATION, parts.map(part => fields => page('<h2>Register your child</h2>', form(fields, part))), 3);
  await assertAccepted(context, UNTITLED, parts.map(part => fields => page('<h2>Create an account</h2>', form(fields, part))));
  // The name of an image beside words does not make them a step.
  await assertRefused(context, UNTITLED, [fields => page('<h2>Create an account</h2>', form(fields, '<h2><img alt="Step 1">Contact us</h2>').replace(NEW, PLAIN))]);
});

test('the legend of a group in the form protects its fields by its accessible names, and only those', async context => {
  for (const legend of ['<legend><img alt="Emergency contact"></legend>', '<legend aria-label="Guardian"><svg></svg></legend>']) {
    const layout = fields => page(TITLE, form(`${fields}<fieldset>${legend}<input id=other autocomplete=tel></fieldset>`));
    await assertAccepted(context, UNTITLED, [layout]);
    const { document } = open(context, layout(NAME + EMAIL + NEW), REGISTRATION).window;
    assert.deepEqual(scanDocument(document).skipped.map(({ target, reason }) => [target, reason]), [['input#other', 'unsupported']], legend);
    await assertForeign(context, REGISTRATION, [fields => page(TITLE, form(`<fieldset>${legend}${fields}</fieldset>`))]);
  }
});

test('a section with the fields of an empty form elsewhere speaks for that form', async context => {
  const email = '<input id=email type=email autocomplete=email>', button = '<button form=f>Next</button>';
  const behind = (tag, heading) => fields => `<form id=f></form><${tag}>${heading}${owned(fields)}${button}</${tag}>`;
  for (const tag of ['section', 'article']) {
    assert.equal(detect(context, page(behind(tag, '<h2>Reset password</h2>')(email + NEW)), REGISTRATION).ok, false, tag);
    assert.equal(detect(context, page(`<section>${TITLE}<form id=f></form></section>`, behind(tag, '<h2>Reset password</h2>')(email + NEW).slice(20)), REGISTRATION).ok, false, `${tag} beside a title`);
    assert.equal(refusal(context, page(behind(tag, '<h2>Emergency contact</h2>')(NAME + email + NEW)), REGISTRATION), 'nothing-to-fill', tag);
    assert.equal(fillName(context, page(behind(tag, '<h2>Your details</h2>')(NAME + email + NEW)), REGISTRATION), FULL_NAME, tag);
    await assertUntouched(context, page(behind(tag, '<h2>Reset password</h2>')(`<input id=username autocomplete=username>${email}`)), REGISTRATION);
    const other = `<${tag}><h2>Reset password</h2><form><input type=email><button>Send</button></form></${tag}>`;
    await assertAccepted(context, UNTITLED, [fields => page(other, `<div>${TITLE}${form(fields)}</div>`)]);
  }
});

test('an empty form with its fields behind it takes the headings before it', async context => {
  const reset = '<h1>Reset password</h1><form id=f></form><input form=f type=email><button form=f>Send</button>';
  await assertAccepted(context, UNTITLED, [fields => page(reset, `<div>${TITLE}${form(fields)}</div>`)]);
  await assertRefused(context, REGISTRATION, [fields => page(reset.replace('type=email', 'type=search'), `<div>${TITLE}${form(fields)}</div>`)]);
});

test('a note in brackets that speaks of a recovery or a change counts, unless it is about later', async context => {
  const refused = ['ログイン情報（変更）', 'Login details (reset password)', 'Login details (change)', 'ログイン情報（再設定）', '会員情報（変更）', '登録情報（編集）', 'パスワード（再設定）', 'ログインID（メールアドレス）の変更', 'ログイン情報 ※変更',
    'パスワードをお忘れの方', 'パスワードを忘れた方', 'パスワードを忘れた場合', 'Reset your sign-in password', 'Login details (forgot password? you can reset it here)'];
  await assertRefused(context, REGISTRATION, refused.map(text => titled(text)), 2);
  const notes = ['ログイン情報（後から変更できます）', 'Login details (you can change these later)', 'ログイン情報（必須）', 'ログインID（登録後は変更できません）', 'ログインID（変更不可）', 'Login ID (cannot be changed)', 'パスワード（忘れないようにメモしてください）'];
  await assertAccepted(context, UNTITLED, notes.map(note => fields => page(TITLE, form(fields, `<h2>${note}</h2>`))), 2);
});

test('only a top heading before the form that is a link or an image as a whole is the logo of a site', async context => {
  const owners = ['<h2>Guardian <a href="/faq">Why?</a></h2>', '<h2><img alt="お子様の基本情報"></h2>', '<h2 aria-label="Shipping"><svg></svg></h2>', '<h2>Recipient <a href="/help">?</a></h2>', '<h2>Billing <a href="/help">?</a></h2>',
    '<h2>保護者 <a href="/help">詳細</a></h2>', '<h2><img alt="Child profile"></h2>'];
  await assertForeign(context, REGISTRATION, owners.map(owner => fields => page(TITLE, owner, form(fields))), 3);
  await assertForeign(context, REGISTRATION, owners.map(owner => fields => page(TITLE, form(fields, owner))), 3);
  await assertForeign(context, REGISTRATION, ['<h1>Guardian <a href="/faq">Why?</a></h1>', '<h1>保護者 <a href="/help">詳細</a></h1>'].map(owner => fields => page(owner, form(fields))));
  await assertForeign(context, REGISTRATION, [fields => page(form(fields, '<h1><img alt="Child profile"></h1>'))]);
  await assertAccepted(context, UNTITLED, ['<h1><a href="/">子ども服のミキ</a></h1>', '<h1> <a href="/"> 子ども服の ミキ </a> </h1>'].map(logo => fields => page(logo, form(fields, '<h2>Create an account</h2>'))));
});

test('data that a place for children keeps, or a place of the user\'s children, is about someone else', async context => {
  const others = ["Registration - Your children's hospital medical records", "Registration - Children's clinic phone", 'Registration of your child', "Registration of your child's birthday", "Registration - Children's hospital patient ID",
    "Registration - Children's hospital registration number", "Registration - Children's clinic contact", "Registration - Children's clinic email", "Registration - Children's clinic date of birth", "Registration - My children's hospital",
    "Registration - Child's birthday", "Registration - Child's username", "Registration - Child's password", "Registration - Child's sign-in", "Registration - Child's log-in", "Registration - Child's date-of-birth"];
  await assertForeign(context, REGISTRATION, others.map(text => titled(text)), 3);
  for (const text of others) {
    assert.equal(detect(context, page(TITLE, form(EMAIL + NEW)), { title: text, path: '/register' }).ok, false, text);
    assert.equal(detect(context, titled('Create an account', text)(EMAIL + NEW), REGISTRATION).ok, false, text);
  }
  await assertRefused(context, { title: others[3], path: '/register' }, [fields => page(TITLE, form(fields))]);
  // Behind the data only its possessive tells that the registration is that of someone else.
  for (const text of ["Child's birthday registration", "Your child's username | Sign up", "Child's password - Sign up", "Child's sign-in registration", "Your child's log-in | Sign up"]) {
    assert.equal(detect(context, page(TITLE, form(EMAIL + NEW)), { title: text, path: '/register' }).ok, false, text);
    assert.equal(detect(context, titled('Create an account', text)(EMAIL + NEW), REGISTRATION).ok, false, text);
  }
  const own = ["Create account - Boston Children's Hospital", "Create account - Children's Hospital of Idaho", "Registration - Children's Museum", "Create account - Children's Hospital - Contact"];
  await assertAccepted(context, UNTITLED, own.map(text => titled(text)), 2);
  for (const title of own) assert.equal(fillName(context, page(TITLE, form(NAME + EMAIL + NEW)), { title, path: '/register' }), FULL_NAME, title);
});

test('a note that a part is required, optional or changed later does not end a heading about someone else', async context => {
  const parts = ['Your details (required)', '基本情報（必須）', 'ログイン情報（後から変更できます）', 'Your details *', 'Your details:', '基本情報（任意）', 'Your details (optional)', '基本情報 <span>必須</span>', '基本情報 ※必須', 'ログイン情報（変更不可）'];
  for (const [index, title] of ['Register your child', 'お子様のアカウント作成'].entries()) {
    await assertForeign(context, REGISTRATION, parts.map(part => fields => page(`<h2>${title}</h2>`, form(fields, `<h2>${part}</h2>`))), index ? 1 : 4);
  }
  await assertAccepted(context, UNTITLED, parts.map(part => fields => page('<h2>Create an account</h2>', form(fields, `<h2>${part}</h2>`))), 2);
  // A note of someone in particular makes another caption, which ends the heading before it, and one of a change refuses the form.
  const behind = part => fields => page('<h2>Register your child</h2>', form(fields, `<h2>${part}</h2>`));
  assert.equal(fillName(context, behind('基本情報（申込者）')(NAME + EMAIL + NEW), REGISTRATION), FULL_NAME);
  for (const part of ['ログイン情報（変更）', 'Login details (change)']) assert.equal(refusal(context, behind(part)(NAME + EMAIL + NEW), REGISTRATION), 'no-signup-form', part);
});

test('fields behind a form end a part about someone else as those in it do', async context => {
  const other = '<h2>Emergency contact</h2><input id=other form=f autocomplete=tel>';
  const layouts = [fields => page(TITLE, '<form id=f></form>', other, `<h2>Your details</h2>${owned(fields)}<button form=f>Next</button>`),
    fields => page(TITLE, other, form(fields, '<h2>Your details</h2>').replace('<form>', '<form id=f>'))];
  await assertAccepted(context, REGISTRATION, layouts, 0);
  for (const layout of layouts) {
    const { document } = open(context, layout(NAME + EMAIL + NEW), REGISTRATION).window;
    assert.deepEqual(scanDocument(document).skipped.filter(({ reason }) => reason === 'unsupported').map(({ target }) => target), ['input#other'], layout(''));
    const email = '<input id=email type=email autocomplete=email>';
    assert.equal((await runBundle(context, HME, layout(email), 'auto', REGISTRATION)).email, ALIAS);
    assert.notEqual((await runBundle(context, STANDARD, layout(`<input id=username autocomplete=username>${email}`), 'auto', REGISTRATION)).username, '');
    await assertUntouched(context, layout(`<input id=username autocomplete=username>${email}`).replace('<h2>Your details</h2>', ''), REGISTRATION);
  }
});

test('long runs of spaces and titles of many parts are read quickly', context => {
  const spaces = ' '.repeat(8000), filled = page(TITLE, form(`${EMAIL}${NEW}<label>Note${spaces}x<input></label>`, `<h2>Welcome${spaces}x</h2>`));
  for (const [markup, title] of [[filled, 'Create account'], [page(TITLE, form(EMAIL + NEW)), `Acme${' : a'.repeat(20000)}`]]) {
    const { document } = open(context, markup, { title, path: '/register' }).window;
    const start = performance.now();
    assert.equal(scanDocument(document).ok, true);
    assert.ok(performance.now() - start < 700, `${performance.now() - start} ms`);
  }
});

const under = part => fields => page('<h2>Register your child</h2>', form(fields, `<h2>${part}</h2>`));
test('a necessity before a caption, or a note of nothing else, leaves it a caption of a part', async context => {
  const parts = ['(Required) Your details', '【必須】 基本情報', '[Required] Your details', '（必須） 基本情報', '必須：基本情報', 'Required: Your details', '基本情報（必須項目）', '基本情報（入力必須）', '基本情報（全て必須）', '基本情報（※必須）',
    'Your details (all fields required)', 'Your details (all required)', 'Your details (Required fields)', 'Your details (optional)', '（必須項目）基本情報', 'ご登録情報', 'Your profile (you can always edit this)', 'Your details (for updates)'];
  await assertForeign(context, REGISTRATION, parts.map(under), 2);
  await assertAccepted(context, UNTITLED, parts.map(part => fields => page('<h2>Create an account</h2>', form(fields, `<h2>${part}</h2>`))), 2);
  // Any other note makes another caption, as does a text too long for one.
  for (const part of ['Your details (cannot be undone)', 'Your details (cannot be reused)', '基本情報（申込者は必須）', `Your details${' *'.repeat(8000)}`]) {
    assert.equal(fillName(context, under(part)(NAME + EMAIL + NEW), REGISTRATION), FULL_NAME, part.slice(0, 40));
  }
  await assertForeign(context, REGISTRATION, [fields => page(TITLE, form(fields, '<h2>Your details (required for guardian)</h2>'))]);
  await assertRefused(context, REGISTRATION, ['【必須】ログイン情報（変更）', '基本情報（必須）（変更）'].map(under));
});

test('a control that takes no data gives a heading about someone else no fields of its own', async context => {
  const idle = ['<input disabled>', '<input type=checkbox value=1>', '<input readonly value=1>', '<input type=radio value=1>', '<select><option>1</option></select>', '<input type=search>'];
  await assertForeign(context, REGISTRATION, idle.map(control => fields => page(form(fields, `<h2>Register your child</h2>${control}<h2>Your details</h2>`))), 2);
  await assertForeign(context, REGISTRATION, idle.map(control => fields => page('<h2>Register your child</h2>', control.replace(/^<\w+/, '$& form=f'), under('Your details')(fields).replace('<form>', '<form id=f>').replace(/<h2>Register your child<\/h2>/, ''))), 2);
});

test('data of a relative is theirs in more wordings, and a place for children has more to offer than data', async context => {
  const foreign = ['お子様の基本情報', 'Child profile', '保護者の基本情報', 'お子様のプロフィール', 'お子様の生年月日', '新規登録 - お子様の基本情報', '新規登録 - 保護者のパスワード', 'Child account', 'Create an account - Child profile', 'Create account - Guardian account',
    'Create account - Child date of birth', "Registration - Children's hospital username", "Registration - Children's hospital user name", "Registration - Children's hospital sign-in", "Registration - Children's hospital portal ID",
    "Registration - Children's hospital patient portal ID", "Registration - Children's hospital birthday"];
  await assertForeign(context, REGISTRATION, foreign.map(text => titled(text)), 2);
  for (const title of foreign.filter(text => / - /.test(text))) assert.equal(detect(context, page(TITLE, form(EMAIL + NEW)), { title, path: '/register' }).ok, false, title);
  const own = ["Create account - Children's Hospital Birth Center", "Create account - Children's Museum Date Night", 'Create account - Parent account', '新規登録（お子様の基本情報は不要）', '新規登録（お子様の生年月日不要）'];
  await assertAccepted(context, UNTITLED, own.map(text => titled(text)), 2);
  for (const title of own) assert.equal(fillName(context, page(TITLE, form(NAME + EMAIL + NEW)), { title, path: '/register' }), FULL_NAME, title);
});

test('a top heading without words titles the section with the data of the form, but is a logo outside it', async context => {
  const about = '<h1 aria-label="お子様について"><svg></svg></h1>', logo = '<h1 aria-label="子ども服のミキ"></h1>';
  await assertForeign(context, REGISTRATION, ['<h1 aria-label="Shipping"><svg></svg></h1>', '<h1 aria-label="Billing"></h1>', '<h1 aria-label="Delivery"></h1>'].map(heading => fields => page(heading, form(fields))), 2);
  await assertForeign(context, REGISTRATION, [fields => page(`<section>${about}${form(fields)}</section>`), fields => page(`<article>${about}${form(fields)}</article>`)], 2);
  const behind = fields => page('<form id=f></form>', `<section>${about}${owned(fields)}<button form=f>Next</button></section>`);
  assert.equal(refusal(context, behind(`${NAME}<input id=email type=email autocomplete=email>${NEW}`), REGISTRATION), 'nothing-to-fill');
  await assertUntouched(context, behind('<input id=username autocomplete=username><input id=email type=email autocomplete=email>'), REGISTRATION);
  const titledForm = fields => form(fields, '<h2>Create an account</h2>');
  await assertAccepted(context, UNTITLED, [fields => page(logo, `<section>${titledForm(fields)}</section>`), fields => page(`<section>${logo}</section>`, titledForm(fields)),
    ...['ベビー・子ども服の通販 ミキ', '<img alt="ベビー・子ども服の通販 ミキ">'].map(name => fields => page(`<section><h1><a href="/">${name}</a></h1>${titledForm(fields)}</section>`))], 4);
});

test('a control that takes no data gives a heading that says whose data it is no fields, but any other a part of its own', async context => {
  const beside = (heading, control) => fields => page(TITLE, form(fields, `<div><h2>${heading}</h2>${control}</div>`));
  const checkbox = '<label><input type=checkbox value=1> Same as billing</label>', select = '<select><option>1</option></select>', radio = '<input type=radio value=1>';
  const owners = ['Register your child', 'Shipping address', "Child's details", 'お子様の情報'];
  await assertForeign(context, REGISTRATION, [...owners, 'Shipping', 'Guardian'].map(heading => beside(heading, checkbox)), 4);
  await assertForeign(context, REGISTRATION, owners.flatMap(heading => ['<input disabled>', '<input readonly value=1>', select, radio].map(control => beside(heading, control))), 2);
  const choices = ['Shipping method', 'Delivery', 'Number of children', 'Children', 'お子様の人数'].flatMap(heading => [select, radio].map(control => beside(heading, control)));
  await assertAccepted(context, UNTITLED, [...choices, beside('Shipping method', checkbox)], 2);
  // A part about nobody ends none about someone else before it.
  await assertForeign(context, REGISTRATION, [fields => page(TITLE, form(fields, `<h2>Register your child</h2><div><h2>Terms</h2>${checkbox}</div>`))]);
});
