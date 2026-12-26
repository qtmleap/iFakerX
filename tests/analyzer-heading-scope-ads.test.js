// How the heading rules read single captions, offers and outlines, and what they cost.
import test from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { fillScanned, scanDocument } from '../extension/src/analyzer.ts';
import { formHeadings, headingRank } from '../extension/src/analyzer-roles.ts';
import { signupContext } from '../extension/src/analyzer-signup.ts';
import { SCENARIOS } from './fixtures/registration-corpus.js';
import { ALIAS, HME, STANDARD, assertUntouched, runBundle, withUsername } from './helpers/heading-scope.js';

const FULL_NAME = '山田 太郎';
const VALUES = { fullName: FULL_NAME, family: '山田', given: '太郎', username: 'taro-abc123', password: 'Zz9!Zz9!Zz9!Zz9!' };
const REGISTRATION = { title: 'Create account', path: '/register' };
const UNTITLED = { title: 'Acme', path: '/start' };
const CONTACT_PAGE = { title: 'Contact us', path: '/contact' };
const NAME = '<input id=name autocomplete=name>';
const EMAIL = '<label>Email<input id=email type=email autocomplete=email></label>';
const PLAIN = '<input id=password type=password>';
const NEW = '<input id=password type=password autocomplete=new-password>';
const OFFER = '<h2>Create an account</h2>';
const LINK = '<a href="/signup">Register now</a>';
const form = (fields, title = '') => `<form>${title}${fields}<button>Next</button></form>`;
const contact = (title = '') => `<form action="/contact">${title}${EMAIL}<textarea name=message></textarea><button>Continue</button></form>`;

function open(context, markup, { title, path }) {
  const dom = new JSDOM(`<!doctype html><title>${title}</title>${markup}`, { url: `http://localhost:8770${path}` });
  context.after(() => dom.window.close());
  return dom;
}
const detect = (context, markup, page) => signupContext(open(context, markup, page).window.document);
function fillName(context, markup, page) {
  const { document } = open(context, markup, page).window;
  assert.equal(scanDocument(document).ok, true, markup);
  fillScanned(document, VALUES);
  return document.getElementById('name').value;
}

const TITLES = ['Create an account', 'Create a new account', 'Create a free account', 'Create your account', 'Sign up', 'Register', 'Registration',
  '新規登録', '新規会員登録', '無料会員登録', 'アカウント登録', 'アカウント作成'];
test('every registration title counts for the form, against a section beside it and for the registrant', context => {
  for (const title of TITLES) {
    assert.equal(detect(context, `<main><h1>${title}</h1>${form(EMAIL + PLAIN)}</main>`, UNTITLED).ok, true, title);
    assert.equal(detect(context, `<main><section><h1>Reset password</h1></section><section><h2>${title}</h2>${form(EMAIL + PLAIN)}</section></main>`, UNTITLED).ok, true, title);
    assert.equal(fillName(context, `<main><section><h2>配送情報</h2></section><section><h3>${title}</h3>${form(NAME + EMAIL + NEW)}</section></main>`, UNTITLED), FULL_NAME, title);
  }
  for (const title of ['新規登録（配送情報不要）', 'アカウント作成（配送情報不要）']) {
    assert.equal(fillName(context, `<main><h1>${title}</h1>${form(NAME + EMAIL + NEW)}</main>`, REGISTRATION), FULL_NAME, title);
  }
});

const CALLS = ['Register now', 'Sign up', 'Join now', 'Create an account', 'Create your account', 'Get started', '無料会員登録はこちら', '登録はこちら', '新規会員登録はこちら'];
test('a call to register makes the heading before it an offer, wherever both stand', context => {
  for (const text of CALLS) for (const call of [`<a href="/signup">${text}</a>`, `<span role=link>${text}</span>`, `<button type=button>${text}</button>`]) {
    for (const markup of [`<div>${OFFER}${call}</div>${contact()}`, `${OFFER}${call}${contact()}`, `${OFFER}<p>${call}</p>${contact()}`,
      contact(`<div>${OFFER}${call}</div>`), contact(`${OFFER}${call}`)]) {
      assert.equal(detect(context, `<main>${markup}</main>`, CONTACT_PAGE).ok, false, markup);
    }
  }
  assert.equal(detect(context, `<main>${OFFER}<button>Sign up</button>${contact()}</main>`, CONTACT_PAGE).ok, false, 'a button without a form');
});

test('a sign-in service, a text about the registration, a tab or a menu is no such call', context => {
  const calls = ['Sign up with Google', 'Sign up using Apple', 'Googleで登録', 'Registration terms', '会員登録規約'].flatMap(text =>
    [`<a href="/x">${text}</a>`, `<button type=button>${text}</button>`]);
  for (const call of [...calls, '<a role=tab href="#">Sign up</a>', '<nav><a href="/signup">Sign up</a></nav>']) {
    for (const markup of [`<div>${OFFER}${call}</div>${form(EMAIL + PLAIN)}`, `${OFFER}${call}${form(EMAIL + PLAIN)}`, `<header>${OFFER}${call}</header>${form(EMAIL + PLAIN)}`]) {
      assert.equal(detect(context, `<main>${markup}</main>`, UNTITLED).ok, true, markup);
    }
  }
});

test('a description of an offer beside a brand owns no fields', context => {
  for (const text of ['Shipping updates', 'Free shipping', '送料無料']) {
    const markup = `<main><h1>Create an account</h1><div><h2>Acme</h2><h2>${text}</h2></div>${form(NAME + EMAIL + NEW)}</main>`;
    assert.equal(fillName(context, markup, UNTITLED), FULL_NAME, text);
  }
});

test('a header with a menu or beside the main part belongs to the site', context => {
  for (const title of ['Delivery Club', 'Log in']) for (const page of [
    fields => `<div id=app><header><h1>${title}</h1></header><main>${form(fields)}</main></div>`,
    fields => `<div id=app><div><header><h1>${title}</h1></header></div><main>${form(fields)}</main></div>`,
    fields => `<div id=app><header><h1>${title}</h1><nav></nav></header><div>${form(fields)}</div></div>`]) {
    assert.equal(fillName(context, page(NAME + EMAIL + NEW), REGISTRATION), FULL_NAME, title);
  }
});

test('detection compares positions a fixed number of times for each heading', context => {
  const LAYOUTS = {
    'flat titles': count => `<main>${OFFER.repeat(count)}${form(EMAIL)}</main>`,
    'titles over captions': count => `<main><div>${OFFER.repeat(count)}</div>${'<h3>Benefit</h3>'.repeat(count)}${form(EMAIL)}</main>`,
    'titles over a titled form': count => `<main>${'<h3>Create an account</h3>'.repeat(count)}${form(EMAIL, '<h4>Your details</h4>'.repeat(count))}</main>`,
    'titles in the form': count => `<main>${form(EMAIL, OFFER.repeat(count))}</main>`,
  };
  for (const [label, layout] of Object.entries(LAYOUTS)) {
    const [once, twice, thrice] = [20, 40, 60].map(count => {
      const { window } = open(context, layout(count), UNTITLED);
      const compare = window.Node.prototype.compareDocumentPosition;
      let compared = 0;
      window.Node.prototype.compareDocumentPosition = function (other) { compared += 1; return compare.call(this, other); };
      signupContext(window.document);
      return compared;
    });
    // jsdom compares positions to sort what it selects, a little less for each heading as they grow in number.
    assert.ok(thrice - twice <= twice - once, `${label} ${once} ${twice} ${thrice}`);
    assert.ok(twice - once <= 20 * 8, `${label} ${twice - once}`);
  }
});

test('the documented corpus counts match the corpus', () => {
  const text = fs.readFileSync(new URL('../docs/registration-patterns.md', import.meta.url), 'utf8');
  assert.equal(Number(/ケース数\(合計 (\d+)\)/.exec(text)[1]), SCENARIOS.length);
  for (const category of new Set(SCENARIOS.map(scenario => scenario.category))) {
    assert.equal(Number(new RegExp(`\\| ${category} \\| (\\d+) \\|`).exec(text)?.[1]), SCENARIOS.filter(scenario => scenario.category === category).length, category);
  }
});

test('an invalid level falls back to the rank of the tag', context => {
  const { document } = open(context, '<h3></h3><h3 aria-level=abc></h3><h3 aria-level=0></h3><h3 aria-level=-1></h3><h3 aria-level=1.5></h3><h3 aria-level=""></h3>' +
    '<h3 aria-level=5></h3><h3 aria-level=7></h3><p role=heading aria-level=12></p><p role=heading></p><p role=heading aria-level=abc></p><p role=heading aria-level=4></p>', UNTITLED).window;
  assert.deepEqual([...document.querySelectorAll('h3, p')].map(headingRank), [3, 3, 3, 3, 3, 3, 5, 7, 12, 2, 2, 4]);
});

test('a section about shipping beside the registration does not own its fields', context => {
  const shipping = '<h2>Shipping information</h2>';
  for (const beside of [`<section class=info>${shipping}</section>`, `<article>${shipping}</article>`, `<div role=complementary>${shipping}</div>`]) {
    const markup = `<main>${beside}<section class=signup><h3>Create an account</h3>${form(NAME + EMAIL + NEW)}</section></main>`;
    assert.equal(fillName(context, markup, UNTITLED), FULL_NAME, beside);
  }
});

test('a Japanese title of the section keeps its fields from a section about shipping', context => {
  for (const title of ['新規登録', 'アカウント登録', '新規会員登録']) {
    const markup = `<main><section><h2>配送情報</h2></section><section><h3>${title}</h3>${form(NAME + EMAIL + NEW)}</section></main>`;
    assert.equal(fillName(context, markup, UNTITLED), FULL_NAME, title);
  }
});

test('a site header directly in the body neither vetoes nor owns a form beside it', context => {
  for (const title of ['Delivery Club', 'Log in']) {
    const markup = `<header><h1>${title}</h1></header>${form(NAME + EMAIL + NEW)}`;
    assert.equal(detect(context, markup, REGISTRATION).ok, true, title);
    assert.equal(fillName(context, markup, REGISTRATION), FULL_NAME, title);
  }
});

test('blocks with several top headings are only read on request, and each block is judged once', context => {
  const { window } = open(context, `<main><h1>Create an account</h1><div id=panel>${'<h3>Benefit</h3>'.repeat(12)}</div>${form(EMAIL)}</main>`, UNTITLED);
  const target = window.document.querySelector('form');
  const panel = window.document.getElementById('panel');
  const query = panel.querySelectorAll.bind(panel);
  let queries = 0;
  panel.querySelectorAll = selector => { queries += 1; return query(selector); };
  assert.deepEqual([formHeadings(target).length, queries], [1, 1]);
  assert.deepEqual([formHeadings(target, true).length, queries], [13, 1]);
});

test('a heading in the body belongs to the form it leads to', context => {
  const login = '<form><input type=email><input type=password autocomplete=current-password><button>Log in</button></form>';
  for (const before of [`<div><h2>Log in</h2>${login}</div>`, `<h2>Log in</h2>${login}`, `<div><h2>Log in</h2></div>${login}`]) {
    assert.equal(detect(context, `${before}<div><h2>Create an account</h2>${form(EMAIL + NEW)}</div>`, UNTITLED).ok, true, before);
  }
});

test('detection reads the style of each heading a fixed number of times', context => {
  const many = (count, heading) => heading.repeat(count);
  const LAYOUTS = {
    header: (count, heading) => `<main><header>${many(count, heading)}</header>${form(EMAIL)}</main>`,
    'linked header': (count, heading) => `<main><header>${many(count, heading)}${LINK}</header>${form(EMAIL)}</main>`,
    section: (count, heading) => `<main><section>${many(count, heading)}</section>${form(EMAIL)}</main>`,
    'own section': (count, heading) => `<main><section><h1>Create an account</h1></section><section>${many(count, heading)}${form(EMAIL)}</section></main>`,
    'sections beside a titled one': (count, heading) => `<main>${many(count, `<section>${heading}</section>`)}<section><h2>Sign up</h2>${form(EMAIL)}</section></main>`,
    block: (count, heading) => `<div>${many(count, heading)}</div><div>${form(EMAIL)}</div>`,
    form: (count, heading) => `<main><header><h1>Acme</h1><h2>Create an account</h2></header>${form(EMAIL + many(count, heading))}</main>`,
  };
  for (const [label, layout] of Object.entries(LAYOUTS)) for (const heading of ['<h2>Create an account</h2>', '<h3>Benefit</h3>']) {
    const [once, twice, thrice] = [20, 40, 60].map(count => {
      const { window } = open(context, layout(count, heading), UNTITLED);
      const read = window.getComputedStyle.bind(window);
      let reads = 0;
      window.getComputedStyle = (...args) => { reads += 1; return read(...args); };
      signupContext(window.document);
      return reads;
    });
    assert.equal(thrice - twice, twice - once, `${label} ${heading}`);
    assert.ok(twice - once <= 20 * 60, `${label} ${heading} ${twice - once}`);
  }
});

test('a step ends the fields before it, but not the heading it follows', context => {
  const fields = '<h2>Emergency contact</h2><input><h2>Step 2 of 2</h2>';
  assert.equal(fillName(context, `<main><h1>Create an account</h1>${form(fields + NAME + EMAIL + NEW)}</main>`, REGISTRATION), FULL_NAME);
});

const RESET = '<h1>Reset password</h1>';
const YOURS = '<h2>Create your account</h2>';
const PLAIN_FORM = `<form>${EMAIL}${PLAIN}<button>Sign up</button></form>`;
const page = (...parts) => `<main>${parts.join('')}</main>`;
function assertDetected(context, ok, target, markups) {
  for (const markup of markups) assert.equal(detect(context, markup, target).ok, ok, markup);
}

test('the fields of a form end what its heading may offer', context => {
  assertDetected(context, true, UNTITLED, [
    page(`<form>${YOURS}<label>Email</label><input type=email autocomplete=email><button type=button>Sign up</button></form>`),
    page(`<form>${YOURS}<input type=email autocomplete=email><button>Next</button><a href="/signup">Sign up</a></form>`)]);
});

test('a form that registers with a password needs no registration elsewhere', context => {
  const calls = ['<p><a href="/login">Log in</a> / <a href="/signup">Sign up</a></p>', '<a href="/d">Join our Discord</a>', LINK];
  assertDetected(context, true, UNTITLED, calls.map(call => page('<h1>Create your account</h1>', call, PLAIN_FORM)));
  assertDetected(context, false, UNTITLED, [page('<h1>Create your account</h1>', LINK, form(EMAIL + PLAIN))]);
});

test('a switch, a link within the page or a text about members is no call to register', context => {
  const calls = ['<a href="/d">Join our Discord</a>', '<a href="/m">会員登録のメリット</a>', '<a href="/l">会員登録がお済みの方はこちら</a>', '<button type=button aria-selected=true>Sign up</button>',
    '<button type=button aria-pressed=true>Sign up</button>', '<a href="#form">Sign up</a>', '<a href="/x">Sign up with Google</a>', '<a href="/x">LINEで会員登録</a>'];
  assertDetected(context, true, UNTITLED, calls.map(call => page(YOURS, call, form(EMAIL).replace('<form>', '<form id=form>'))));
});

test('a call to register counts by its name and wherever it comes before the fields', context => {
  const calls = ['<input type="button" value="Register now">', '<a href="/signup" aria-label="Register now"><svg></svg></a>', '<a href="/signup"><img alt="Register now"></a>',
    '<a href="/signup">Register with us</a>', '<a href="/signup">無料で会員登録</a>', '<a href="/signup">Join Acme</a>'];
  assertDetected(context, false, CONTACT_PAGE, [LINK, ...calls].flatMap(call => [page(YOURS, call, contact()), page(`<div>${YOURS}${call}</div>`, contact()),
    page(contact(YOURS + call)), page(YOURS, `<div>${call}${contact()}</div>`), page(YOURS, contact(`<p>${call}</p>`))]));
});

test('a form that takes no data of a person claims no heading before another form', context => {
  for (const utility of ['<form><button>Language</button></form>', '<form><input type=search><button>Go</button></form>', '<form action="/search"><input name=term></form>',
    '<form><input name=q></form>', '<form role=search><input name=term></form>', '<form><select><option>English</select></form>', '<form><input type=hidden name=token><button>Log out</button></form>']) {
    const layouts = title => [`<div>${title}</div>${utility}<div>${form(NAME + EMAIL + NEW)}</div>`, `<div>${title}${utility}</div><div>${form(NAME + EMAIL + NEW)}</div>`,
      page(`<section>${title}${utility}</section><section>${form(NAME + EMAIL + NEW)}</section>`)];
    assertDetected(context, false, REGISTRATION, layouts(RESET));
    for (const markup of layouts('<h1>Emergency contact</h1>')) {
      assert.equal(scanDocument(open(context, markup, REGISTRATION).window.document).reason, 'nothing-to-fill', markup);
    }
  }
  assertDetected(context, false, REGISTRATION, [page(`<section>${RESET}</section><section><form>${OFFER}<button>Go</button></form>${form(EMAIL + NEW)}</section>`)]);
});

test('the header of a card speaks for a form in a section or an article of it', context => {
  assertDetected(context, false, REGISTRATION, ['section', 'article'].map(tag => `<div class=card><header>${RESET}</header><${tag}>${form(EMAIL + NEW)}</${tag}></div>`));
});

test('a heading on the way to the fields replaces the registration title before it', context => {
  const hero = '<section><h1>Create an account</h1></section>', title = '<h2>Contact us</h2>';
  assertDetected(context, false, CONTACT_PAGE, [title, `<div>${title}</div>`].flatMap(between =>
    [page(hero, between, contact()), page(`<div>${hero}</div>`, between, contact()), page(`<div>${hero}${between}</div>`, contact())]));
  assertDetected(context, false, CONTACT_PAGE, [`<h2>Your details</h2>${title}`, `<h3>Welcome</h3>${title}`, title + LINK].map(opening => page(OFFER, contact(opening))));
  assertDetected(context, true, UNTITLED, [page(hero, '<aside><h2>News</h2></aside><nav><h2>Menu</h2></nav><h2>Step 1 of 2</h2>', form(EMAIL))]);
});

test('a heading after the first field may speak against the form but not for it', context => {
  assertDetected(context, false, CONTACT_PAGE, [page(`<form action="/contact">${EMAIL}${OFFER}<textarea></textarea><button>Continue</button></form>`)]);
  assertDetected(context, false, REGISTRATION, [page(form(`${EMAIL}${NEW}<h2>Reset password</h2>`))]);
});

test('a promotion in the form does not turn the title before it into a menu', context => {
  const promotions = [`<div class=promo>${OFFER}</div>`, `<aside>${OFFER}</aside>`, `<div class=promo>${OFFER}${LINK}</div>`];
  for (const below of ['<h2>Step 2 of 2</h2>', '<h2>Enter your new password</h2>', '<h2>Step 2 of 2</h2><a href="/help">Help</a>']) {
    assertDetected(context, false, REGISTRATION, promotions.flatMap(promotion =>
      [form(EMAIL + NEW, promotion), form(EMAIL + NEW + promotion)].map(fields => page(`<header>${RESET}${below}</header>`, fields))));
  }
  assertDetected(context, false, REGISTRATION, promotions.slice(1).map(promotion => page(`<header>${RESET}<h2>Log in</h2></header>`, form(EMAIL + NEW, promotion))));
});

const contactRefused = (context, markups) => Promise.all(markups.map(async markup => {
  assert.equal(detect(context, markup, CONTACT_PAGE).ok, false, markup);
  await assertUntouched(context, markup, CONTACT_PAGE);
}));

test('an inactive link, a hidden heading or a link to the whole page does not hide an offer', async context => {
  const offer = '<a href="/signup">Sign up</a>', body = page(YOURS, '<a href="#top">Sign up</a>', contact());
  await contactRefused(context, [page(YOURS, '<a href="/signup" aria-current=false>Sign up</a>', contact()), page(YOURS, '<a href="/signup" aria-current="">Sign up</a>', contact()),
    page(YOURS, '<h2 hidden>Info</h2>', offer, contact()), page(YOURS, '<div><h2 style="display:none">Info</h2></div>', offer, contact()),
    `<div id=top>${body}</div>`, body.replace('<main>', '<main id=top>')]);
  assertDetected(context, true, UNTITLED, [page(YOURS, '<a href="/signup" aria-current=page>Sign up</a>', form(EMAIL + PLAIN)), page(YOURS, '<h2>Info</h2>', form(EMAIL + PLAIN, YOURS)),
    page(YOURS, '<a href="#card">Sign up</a>', `<div id=card>${form(EMAIL + PLAIN)}</div>`)]);
});

test('a registration title that another purpose replaces does not cancel a reset beside its section', async context => {
  const reset = `<section>${RESET}</section>`;
  const replaced = [`<section>${OFFER}<h2>Contact us</h2>${form(EMAIL + NEW)}</section>`, `<section>${OFFER}<section><h2>Contact us</h2>${form(EMAIL + NEW)}</section></section>`, form(EMAIL + NEW, `${OFFER}<h2>Contact us</h2>`)];
  assertDetected(context, false, REGISTRATION, replaced.map(own => page(reset, own)));
  for (const own of replaced) await assertUntouched(context, page(reset, own.replace(NEW, '')), REGISTRATION);
  assertDetected(context, true, REGISTRATION, ['<h2>Your details</h2>', '<h2>基本情報</h2>', '<h2>Step 1 of 2</h2>', '<h3>Contact us</h3>', '<h2 hidden>Contact us</h2>', `<div>${OFFER}${LINK}</div>`]
    .map(next => page(reset, `<section>${OFFER}${form(EMAIL + NEW, next)}</section>`)));
});

test('the forms below a common ancestor are listed a fixed number of times', context => {
  const count = forms => {
    const { window } = open(context, page(OFFER, form(EMAIL + NEW), '<div><h2>Contact us</h2><form><input type=email><button>Send</button></form></div>'.repeat(forms)), REGISTRATION);
    const { prototype } = window.Element, query = prototype.querySelectorAll;
    let listed = 0;
    prototype.querySelectorAll = function (selector) { const found = query.call(this, selector); if (selector === 'form') listed += found.length; return found; };
    assert.equal(scanDocument(window.document).ok, true);
    return listed;
  };
  const [ten, twenty, forty, eighty] = [10, 20, 40, 80].map(count);
  assert.deepEqual([forty - twenty, eighty - forty], [2 * (twenty - ten), 4 * (twenty - ten)]);
});

async function assertBoth(context, ok, target, layouts) {
  for (const layout of layouts) {
    assert.equal(detect(context, layout(EMAIL + (ok ? PLAIN : NEW)), target).ok, ok, layout(''));
    if (!ok) { await assertUntouched(context, layout(EMAIL), target); continue; }
    assert.equal((await runBundle(context, HME, layout(EMAIL), 'auto', target)).email, ALIAS, layout(''));
    assert.equal((await runBundle(context, STANDARD, withUsername(layout(EMAIL)), 'confirm', target)).confirmations.length, 1, layout(''));
  }
}

test('a registration of a child is one below the name of a school too, and a hospital for children is no child', async context => {
  const TITLE = '<h1>Create an account</h1>', titled = (title, button = 'Next') => fields => page(`<h1>${title}</h1>`, form(fields).replace('Next', button));
  const others = ['Acme School - Register your child', 'Acme | Enroll your child', 'Acme - Create a child account', 'Acme - Sign up your child', 'Acme: Register your child', 'Register your children', "Registration - Child's details",
    'お子様のアカウント作成', 'お子様用アカウント作成', 'Acme | お子様のアカウント作成'];
  for (const text of others) {
    assert.equal(scanDocument(open(context, titled(text)(NAME + EMAIL + NEW), REGISTRATION).window.document).reason, 'nothing-to-fill', text);
    await assertUntouched(context, titled(text)(EMAIL), REGISTRATION);
    assert.equal(detect(context, page(TITLE, form(EMAIL + NEW)), { title: text, path: '/register' }).ok, false, text);
    assert.equal(detect(context, titled('Create an account', text)(EMAIL + NEW), REGISTRATION).ok, false, text);
  }
  const own = ["Sign up for Children's Hospital", 'Sign up for the Children’s Hospital', "Create account - Children's Hospital"];
  for (const text of own) {
    for (const [layout, target] of [[titled(text), UNTITLED], [titled('Create an account'), { title: text, path: '/register' }], [titled('Create an account', text), UNTITLED]]) {
      assert.equal(fillName(context, layout(NAME + EMAIL + PLAIN), target), FULL_NAME, text);
    }
  }
  await assertBoth(context, true, UNTITLED, [titled(own[0])]);
});

test('the legend of a group around the form or a control of it speaks for the form', async context => {
  const TITLE = '<h1>Create an account</h1>', group = (legend, content) => `<fieldset><legend>${legend}</legend>${content}</fieldset>`;
  const outside = legend => fields => page(TITLE, '<form id=f><button>Next</button></form>', group(legend, `<div>${fields.replaceAll('<input', '<input form=f')}</div>`));
  await assertBoth(context, false, REGISTRATION, [fields => page(TITLE, group('Reset password', form(fields))), fields => page(TITLE, group('パスワードの再設定', `<fieldset>${form(fields)}</fieldset>`)),
    fields => page(TITLE, group('Reset password', `<form><input type=search></form>${form(fields)}`))]);
  assert.equal(detect(context, outside('Reset password')(EMAIL + NEW), REGISTRATION).ok, false, 'a group of controls elsewhere');
  await assertUntouched(context, outside('Reset password')('<input id=email type=email autocomplete=email>'), REGISTRATION);
  assert.equal(detect(context, outside('Your details')(EMAIL + PLAIN), UNTITLED).ok, true);
  await assertBoth(context, true, UNTITLED, [fields => page(TITLE, group('Your details', form(fields))), fields => page(TITLE, group('<span>Reset password</span>', form(fields)).replace('<legend>', '<legend hidden>')),
    fields => page(group('Reset password', `<form><input type=email><button>Send</button></form><div>${TITLE}${form(fields)}</div>`))]);
});

test('an inert title cancels no reset, and an idle link in any case is an offer', async context => {
  const reset = `<section>${RESET}</section>`;
  await assertBoth(context, false, REGISTRATION, ['<h2 inert>Sign up</h2>', '<div inert><h2>Sign up</h2></div>'].map(title => fields => page(reset, `<section>${title}${form(fields)}</section>`)));
  await assertBoth(context, true, REGISTRATION, [fields => page(reset, `<section><h2>Sign up</h2>${form(fields)}</section>`)]);
  for (const state of ['False', 'FALSE']) await contactRefused(context, [page(YOURS, `<a href="/signup" aria-current=${state}>Sign up</a>`, contact())]);
});

test('an image button of a form registers like any other', async context => {
  const image = '<input type=image alt="Sign up">', own = button => page('<h1>Create your account</h1>', LINK, `<form id=f>${EMAIL}${PLAIN}</form>${button}`);
  assertDetected(context, true, UNTITLED, [own(image.replace('<input', '<input form=f')), page('<h1>Create your account</h1>', LINK, `<form>${EMAIL}${PLAIN}${image}</form>`)]);
  assertDetected(context, false, UNTITLED, [own(image), own(image.replace('Sign up', 'Next').replace('<input', '<input form=f'))]);
  await assertBoth(context, true, UNTITLED, [fields => page('<h1>Create your account</h1>', LINK, `<form>${fields}${PLAIN}${image}</form>`)]);
});
