// Parts of a title, a button or a label that nobody sees or hears: what they may not speak for, and what they do not speak against.
import test from 'node:test';
import assert from 'node:assert/strict';
import { shownTexts, visibleText } from '../extension/src/analyzer-dom.ts';
import { signupContext } from '../extension/src/analyzer-signup.ts';
import { ALIAS, EMAIL, HME, STANDARD, TITLE, UNTITLED, assertPages, assertUntouched, detect, form, open, page, runBundle, withUsername } from './helpers/heading-scope.js';

const PLAIN = '<label>Password<input id=password type=password></label>';
const pressed = button => fields => page(TITLE, `<form>${fields}${button}</form>`);
const headed = heading => fields => page(heading, `<form>${fields}<button>Sign up</button></form>`);
const HIDDEN = ['hidden', 'style="opacity:0"', 'style="content-visibility:hidden"', 'style="display:none"', 'aria-hidden="true"'];

// Without a new-password token only what is shown can make these a registration.
async function assertInferred(context, ok, layouts) {
  for (const layout of layouts) {
    assert.equal(detect(context, layout(EMAIL + PLAIN), UNTITLED).ok, ok, layout(''));
    if (!ok) { await assertUntouched(context, layout(EMAIL), UNTITLED); continue; }
    assert.equal((await runBundle(context, HME, layout(EMAIL), 'auto', UNTITLED)).email, ALIAS, layout(''));
    assert.notEqual((await runBundle(context, STANDARD, withUsername(layout(EMAIL)), 'auto', UNTITLED)).username, '', layout(''));
  }
}

test('a part of a heading that nobody sees titles no registration', async context => {
  await assertInferred(context, false, HIDDEN.flatMap(how => [`<h1><span ${how}>Sign up</span></h1>`, `<h1><span ${how}>Sign up</span> Welcome</h1>`]).map(headed));
  await assertInferred(context, false, [headed('<h1><b><i hidden>Sign up</i></b></h1>'), headed('<h1><svg aria-hidden="true"><title>Sign up</title></svg></h1>')]);
  await assertInferred(context, true, ['<h1><span>Sign up</span></h1>', '<h1><b>Create</b> <i>an account</i></h1>', '<h1>Sign up <span hidden>(step 1)</span></h1>', '<h1><svg aria-hidden="true"><title>Logo</title></svg> Sign up</h1>'].map(headed));
});

test('letters that only the label of a heading reads out still title a registration', async context => {
  await assertInferred(context, true, [headed('<h1 aria-label="Sign up"><span aria-hidden="true">Sign</span> <span aria-hidden="true">up</span></h1>')]);
  await assertInferred(context, false, [headed('<h1 aria-label="Welcome"><svg aria-hidden="true"><title>Sign up</title></svg></h1>'), headed('<h1 aria-label="Sign up"><span hidden>Sign up</span></h1>')]);
});

test('a part of a button that nobody sees registers nothing', async context => {
  await assertInferred(context, false, HIDDEN.map(how => pressed(`<button><span ${how}>Sign up</span> Submit</button>`)));
  await assertInferred(context, false, ['<button><svg aria-hidden="true"><title>Sign up</title></svg>Submit</button>', '<button><img aria-hidden="true" alt="Sign up">Submit</button>', '<button><img style="opacity:0" alt="Sign up">Submit</button>',
    '<button><span aria-hidden="true"><img alt="Sign up"></span>Submit</button>', '<button><span hidden>Next</span> Submit</button>'].map(pressed));
  await assertInferred(context, true, ['<button><span>Sign up</span></button>', '<button><img alt="Sign up"></button>', '<button aria-label="Sign up"><svg aria-hidden="true"></svg></button>', '<button>→ <img alt="登録"></button>', '<input type=submit value="Sign up">'].map(pressed));
});

test('a hidden registration in a button leaves the login beside it one', async context => {
  await assertPages(context, 'refused', HIDDEN.map(how => pressed(`<button><span ${how}>Sign up</span> Next</button><a href="/login">Log in</a>`)));
});

test('a decoration in a button or a heading speaks against nothing', async context => {
  await assertInferred(context, true, ['<button><svg aria-hidden="true"><title>Login</title></svg>Sign up</button>', '<button><svg aria-hidden="true"><title>Login</title></svg> Sign up</button>', '<button><img aria-hidden="true" alt="Reset password">Sign up</button>',
    '<button><span aria-hidden="true"><svg><title>Login</title></svg></span> Sign up</button>', '<button><img hidden alt="Reset password">Sign up</button>'].map(pressed));
  await assertInferred(context, true, [headed('<h1><img aria-hidden="true" alt="Login">Sign up</h1>')]);
  await assertPages(context, 'refused', ['<button><svg><title>Reset password</title></svg></button>', '<button><img alt="Reset password">Go</button>', '<button><span aria-hidden="true">Reset password</span></button>', '<button><span hidden>Reset password</span></button>'].map(pressed));
  await assertPages(context, 'refused', ['<h2><img alt="Reset password">Go</h2>', '<h2><span style="opacity:0">Reset password</span></h2>', '<h2><span aria-hidden="true">Reset password</span></h2>'].map(title => fields => page(TITLE, form(fields, title))));
});

test('a password that exists already is one behind a polite word, a decoration or in brackets', async context => {
  const old = label => fields => page(TITLE, form(`${fields}<label>${label}<input type=password></label>`));
  await assertPages(context, 'refused', ['Please enter your current password', 'Please enter your old password', '<span aria-hidden="true">🔒</span> Current password', '<span aria-hidden="true">lock</span> Current password', '🔒 Current password', 'Please, enter your existing password', 'Password (current)',
    'パスワード（現在）', '古いパスワード', '現パスワード', '現行パスワード', '変更前のパスワード', '前のパスワード', '現在のパスワード（わからない場合はこちら）', 'パスワード（旧）', '今までのパスワード'].map(old));
  await assertPages(context, 'refused', [fields => page(TITLE, '<span id=l><i aria-hidden="true">lock</i> Current password</span>', form(`${fields}<input type=password aria-labelledby=l>`))]);
});

test('a password that is not to be one of before is new', context => {
  const own = label => page(TITLE, form(`${EMAIL}<label>${label}<input type=password autocomplete=new-password></label>`));
  for (const label of ['以前使用していないパスワード', '今から設定するパスワード', '今後ご利用になるパスワード', '現在のパスワードとは異なるパスワード', '以前と違うパスワード', 'Please enter your password', 'パスワード（確認）', 'New password (not your current password)'])
    assert.equal(detect(context, own(label), UNTITLED).ok, true, label);
});

test('a hidden part before what a button, a heading or a label shows hides no veto', async context => {
  const old = label => fields => page(TITLE, form(`${fields}<label>${label}<input type=password></label>`));
  await assertPages(context, 'refused', HIDDEN.flatMap(how => [pressed(`<button><span ${how}>Sign up</span>Reset password</button>`), old(`<span ${how}>New</span> Current password`),
    fields => page(TITLE, form(fields, `<h2><span ${how}>Create an account</span> Reset password</h2>`)), fields => page(TITLE, form(`<fieldset><legend><span ${how}>Sign up</span> Reset password</legend>${fields}</fieldset>`)),
    fields => page(TITLE, `<span id=l><i ${how}>New</i> Current password</span>`, form(`${fields}<input type=password aria-labelledby=l>`))]));
  await assertPages(context, 'filled', HIDDEN.flatMap(how => [pressed(`<button><span ${how}>Now</span> Sign up</button>`), old(`<span ${how}>Your</span> New password`)]));
});

test('a hidden part of what names a button registers nothing', async context => {
  await assertInferred(context, false, HIDDEN.flatMap(how => [pressed(`<button aria-labelledby=t><span id=t><span ${how}>Sign up</span> Submit</span></button>`),
    fields => page(TITLE, `<span id=b><span ${how}>Sign up</span> Next</span><form>${fields}<button aria-labelledby=b>Next</button><a href="/login">Log in</a></form>`)]));
  await assertInferred(context, true, ['<button aria-labelledby=t><span id=t>Sign up</span></button>', '<button aria-labelledby=t><span id=t><b>Sign</b> <i>up</i></span></button>'].map(pressed));
});

test('a part that is moved, cut or closed away registers nothing', async context => {
  const away = ['style="visibility:hidden"', 'style="clip-path:inset(50%)"', 'style="position:absolute;clip:rect(0,0,0,0)"', 'style="display:block;height:0;overflow:hidden"', 'inert'];
  await assertInferred(context, false, [...away.map(how => `<span ${how}><b>Sign up</b></span>`), '<details><summary></summary>Sign up</details>', '<details><summary></summary><b>Sign up</b></details>', '<span style="opacity:0"><b><img alt="Sign up"></b></span>']
    .map(part => pressed(`<button>${part} Submit</button>`)));
  // The page of the built scripts lays everything out on the screen.
  for (const how of ['position:absolute;left:-9999px', 'position:fixed;right:-9999px', 'transform:translateX(-9999px)', 'margin-left:-9999px'])
    assert.equal(detect(context, pressed(`<button><span style="${how}">Sign up</span> Submit</button>`)(EMAIL + PLAIN), UNTITLED).ok, false, how);
});

test('the parts of a heading or a button are looked at once each, however deep they stand', context => {
  const icon = count => `<svg>${'<path d="M0 0"/>'.repeat(count)}</svg>`, spans = count => `${'<span>'.repeat(count)}Sign up${'</span>'.repeat(count)}`, flat = count => '<span>Sign up </span>'.repeat(count);
  const nest = (markup, depth) => `${'<div>'.repeat(depth)}${markup}${'</div>'.repeat(depth)}`;
  const looks = (read, markup, depth) => {
    const { window } = open(context, nest(markup, depth), UNTITLED), { getComputedStyle } = window;
    let count = 0;
    window.getComputedStyle = element => { count += 1; return getComputedStyle.call(window, element); };
    assert.notEqual(read(window.document.querySelector('h1, button')), undefined);
    return count;
  };
  for (const tag of ['h1', 'button']) for (const read of [visibleText, shownTexts]) {
    const count = (inner, depth = 15) => looks(read, `<${tag}>${inner}</${tag}>`, depth);
    // Only the graphic is looked at, not its paths.
    assert.ok(count(`${icon(30)}Sign up`) <= 60, `${count(`${icon(30)}Sign up`)} looks`);
    assert.equal(count(`${icon(30)}Sign up`), count(`${icon(1)}Sign up`));
    for (const parts of [spans, flat]) {
      const step = count(parts(40)) - count(parts(20));
      assert.ok(step >= 20 && step <= 60, `${step} looks for 20 parts`);
      assert.equal(count(parts(60)) - count(parts(40)), step);
      assert.equal(count(parts(40), 30) - count(parts(20), 30), step);
    }
    const graphics = '<b><img alt="Sign up"></b>', more = count(graphics.repeat(40)) - count(graphics.repeat(20));
    assert.equal(count(graphics.repeat(60)) - count(graphics.repeat(40)), more);
  }
  const whole = inner => looks(root => signupContext(root.ownerDocument), page(`<h1>${inner}</h1>`, `<form>${EMAIL}${PLAIN}<button>${inner}</button></form>`), 15);
  const [one, two, three] = [20, 40, 60].map(count => whole(`${icon(30)}${spans(count)}`));
  assert.equal(three - two, two - one);
  assert.ok(two < 3000, `${two} looks`);
});
