// What may speak for a registration only when it is seen, and which names of groups, forms and buttons speak against one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { signupContext } from '../extension/analyzer-signup.js';
import { ALIAS, EMAIL, HME, REGISTRATION, STANDARD, TITLE, UNTITLED, assertPages, assertUntouched, detect, form, open, page, runBundle, withUsername } from './helpers/heading-scope.js';

const PLAIN = '<label>Password<input id=password type=password></label>';
const NEW = '<input id=password type=password autocomplete=new-password>';
const STYLES = ['opacity:0', 'content-visibility:hidden'];
const pressed = (buttons, ...before) => fields => page(...before, `<form>${fields}${buttons}</form>`);
const concealed = (tag, text) => [...STYLES.map(style => `<${tag} style="${style}">${text}</${tag}>`), `<details><summary>More</summary><${tag}>${text}</${tag}></details>`];

// Without a new-password token only the heading and the button can make these a registration.
async function assertInferred(context, ok, layouts, target = UNTITLED) {
  for (const layout of layouts) {
    assert.equal(detect(context, layout(EMAIL + PLAIN), target).ok, ok, layout(''));
    if (!ok) { await assertUntouched(context, layout(EMAIL), target); continue; }
    assert.equal((await runBundle(context, HME, layout(EMAIL), 'auto', target)).email, ALIAS, layout(''));
    assert.notEqual((await runBundle(context, STANDARD, withUsername(layout(EMAIL)), 'auto', target)).username, '', layout(''));
  }
}

test('a registration title that nobody sees authorizes nothing', async context => {
  const titles = concealed('h1', 'Create an account');
  await assertInferred(context, false, [...titles.map(title => fields => page(title, form(fields))), ...titles.map(title => fields => page(form(fields, title)))]);
  await assertInferred(context, false, STYLES.map(style => fields => page(`<h2 id=t style="${style}">Create an account</h2>`, form(fields, '', 'aria-labelledby=t'))));
  await assertInferred(context, true, [fields => page(TITLE, form(fields)), fields => page('<details open><summary>More</summary><h1>Create an account</h1></details>', form(fields)),
    fields => page('<h1 style="opacity:0.9">Create an account</h1>', form(fields))]);
});

test('a title that nobody sees replaces no title that is seen, but still speaks against a registration', async context => {
  await assertInferred(context, true, concealed('h1', 'Create an account').flatMap(title => [fields => page(TITLE, title, form(fields)), fields => page(TITLE, form(fields, title))]));
  await assertPages(context, 'refused', concealed('h2', 'Reset password').map(title => fields => page(TITLE, form(fields, title))));
});

test('a registration title that nobody sees makes the heading before it no logo', async context => {
  const about = '<h1><img alt="お子様について"></h1>', section = (...parts) => page(`<section>${parts.join('')}</section>`);
  await assertPages(context, 'foreign', concealed('h2', 'Create an account').map(title => fields => section(about, title, form(fields))));
  await assertPages(context, 'filled', [fields => section(about, '<h2>Create an account</h2>', form(fields))], UNTITLED);
});

test('a registration button that nobody sees authorizes nothing', async context => {
  const buttons = concealed('button', 'Sign up');
  await assertInferred(context, false, buttons.map(button => pressed(button, TITLE)));
  await assertInferred(context, false, STYLES.map(style => pressed(`<button style="${style}">Next</button>`, TITLE)));
  await assertInferred(context, true, [pressed('<button>Sign up</button>', TITLE), pressed('<details open><summary>More</summary><button>Sign up</button></details>', TITLE)]);
  // Only a button that is seen makes the login beside it an offer.
  const login = '<a href="/login">Log in</a>';
  await assertPages(context, 'refused', buttons.map(button => pressed(`${button}<button>Next</button>${login}`, TITLE)));
  await assertPages(context, 'filled', [pressed(`<button>Sign up</button>${login}`, TITLE)]);
  await assertPages(context, 'refused', concealed('button', 'Reset password').map(button => pressed(button, TITLE)));
});

test('a named group in the form that holds its data says what it is for', async context => {
  const grouped = (tag, attributes, title = '') => fields => page(TITLE, title, `<form><${tag} ${attributes}>${fields}<button>Next</button></${tag}></form>`);
  await assertPages(context, 'refused', [['fieldset', 'aria-label="Reset password"'], ['div', 'role=group aria-label="Payment"'], ['section', 'aria-label="ログイン"'], ['div', 'role=group aria-labelledby=t', '<span id=t hidden>Reset password</span>']].map(args => grouped(...args)));
  await assertPages(context, 'filled', [['fieldset', 'aria-label="Your details"'], ['div', 'aria-label="Payment"']].map(args => grouped(...args)));
  await assertPages(context, 'filled', [pressed('<button>Next</button><div role=group aria-label="Login"><a href="/help">Help</a></div>', TITLE)]);
});

test('a dialog or a section that offers a login too leaves a registration in it one', async context => {
  const around = (tag, attributes, title, button) => fields => page(`<${tag} ${attributes}>${title}<form>${fields}<button>${button}</button></form></${tag}>`);
  await assertPages(context, 'filled', [['div', 'role=dialog aria-label="Log in or sign up"', '<h2>Sign up</h2>', 'Sign up'], ['div', 'role=dialog aria-label="Login"', '<h2>Sign up</h2>', 'Sign up'],
    ['section', 'aria-label="ログイン・会員登録"', '<h2>新規登録</h2>', '登録する']].map(args => around(...args)), UNTITLED);
  await assertPages(context, 'refused', [['div', 'role=group aria-label="Login"', '', 'Next'], ['div', 'role=region aria-label="Reset password"', '', 'Next'], ['div', 'role=dialog aria-label="Login"', '<h2>Sign up</h2>', 'Next'],
    ['div', 'role=dialog aria-label="Login"', '', 'Sign up'], ['div', 'role=dialog aria-label="Login"', '<h2>Sign up</h2>', '<span>Next</span></button><button style="opacity:0">Sign up']].map(args => around(...args)));
  await assertPages(context, 'foreign', [around('div', 'role=dialog aria-label="Register your child"', '<h2>Sign up</h2>', 'Sign up')]);
});

test('the name of a button or a form keeps its words apart and skips decorations', async context => {
  await assertPages(context, 'refused', ['<button><img alt="Reset">Password</button>', '<button><span aria-hidden="true">↻</span> Reset password</button>', '<button><svg><title>Reset</title></svg>Password</button>',
    '<button><span>Reset</span><span>password</span></button>', '<button>Reset<br>password</button>'].map(button => pressed(button, TITLE)));
  const named = (label, ids = 'label') => fields => page(TITLE, label, form(fields, '', `aria-labelledby="${ids}"`));
  await assertPages(context, 'refused', [named('<span hidden id="label"><img alt="Reset password"></span>'), named('<span hidden id="label"><img alt="Reset"></span><span id=other>password</span>', ' label  other ')]);
  await assertPages(context, 'filled', [named('<span hidden id="label"><img alt="Create an account"></span>'), named('', '')]);
});

test('named sections around a form beside many others are read quickly', context => {
  const other = '<form><input name=nickname></form>', depth = 30;
  for (const [inner, outer] of [[other.repeat(10), ''], ['', other.repeat(10)]]) {
    const markup = page('<section aria-label="Members">'.repeat(depth) + form(EMAIL + NEW, '<h2>Create an account</h2>') + inner + '</section>'.repeat(depth) + outer);
    const { window } = open(context, markup, REGISTRATION), { document, getComputedStyle } = window;
    // The best of three, so that a busy machine fails nothing.
    const times = [1, 2, 3].map(() => {
      const start = performance.now();
      assert.equal(signupContext(document).ok, true);
      return performance.now() - start;
    });
    assert.ok(Math.min(...times) < 500, `${times} ms`);
    let looks = 0;
    window.getComputedStyle = element => { looks += 1; return getComputedStyle.call(window, element); };
    signupContext(document);
    assert.ok(looks > 0 && looks < 7000, `${looks} looks`);
  }
});
