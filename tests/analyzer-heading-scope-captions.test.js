// The labels, terms and row headers of a single field that say whose data it is, whatever hides before them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { belongsToOtherParty } from '../extension/src/analyzer-ownership.ts';
import { ALIAS, EMAIL, FULL_NAME, HME, REGISTRATION, STANDARD, TITLE, assertPages, assertUntouched, fillName, form, open, page, runBundle } from './helpers/heading-scope.js';

const NAME = '<input id=name autocomplete=name>', USERNAME = '<input id=username autocomplete=username>';
const NEW = '<input id=password type=password autocomplete=new-password>';
const HIDDEN = '<span style="display:none">';

// Only the fields under the caption are left alone: the email beside them is still filled, so the form is known for a registration.
async function assertFields(context, markup, expected) {
  const whole = page(TITLE, form(markup + EMAIL + NEW));
  assert.equal(fillName(context, whole, REGISTRATION), expected.name, markup);
  for (const script of [STANDARD, HME]) {
    const { name, username, email } = await runBundle(context, script, whole, 'auto', REGISTRATION);
    assert.equal(name !== '', expected.name !== '', markup);
    assert.equal(username !== '', !!expected.username, markup);
    assert.equal(email, script === HME ? ALIAS : '', markup);
  }
}
const assertSkipped = async (context, layouts) => { for (const markup of layouts) await assertFields(context, markup, { name: '' }); };

const LABELS = [`${HIDDEN}Your name</span>Guardian name`, `${HIDDEN}Section </span>Child`, '<span style="opacity:0">Info </span>Guardian', '<img alt="Guardian">', '<svg aria-label="Shipping address"></svg>'];
const wrapped = (label, control) => `<label>${label}${control}</label>`, associated = (label, control) => `<label for=${/id=(\w+)/.exec(control)[1]}>${label}</label>${control}`;

test('a label says whose data its field asks for by all that it shows', async context => {
  await assertSkipped(context, LABELS.flatMap(label => [wrapped(label, NAME), associated(label, NAME)]));
  const email = '<input id=email type=email autocomplete=email>';
  for (const label of LABELS) for (const wrap of [wrapped, associated]) await assertUntouched(context, page(TITLE, form(wrap(label, email))), REGISTRATION);
  for (const label of LABELS) {
    const { document } = open(context, page(TITLE, form(wrapped(label, '<input id=code autocomplete=postal-code>'))), REGISTRATION).window;
    assert.equal(belongsToOtherParty(document.getElementById('code')), true, label);
  }
});

test('a label of the registrant stays theirs, whatever is hidden in it or may be chosen beside it', async context => {
  for (const label of [`${HIDDEN}Section </span>Your name`, '<svg><path d="M0 0"/></svg>Your name', 'Your name<select><option>Guardian<option>Child</select>', 'Your name<datalist><option>Guardian name</datalist>'])
    await assertFields(context, associated(label, NAME), { name: FULL_NAME });
  await assertFields(context, `<label for=name aria-label="Your name"><select><option>Guardian<option>Child</select>${NAME}</label>`, { name: FULL_NAME });
});

test('a benefit that is hidden in a heading makes shipping beside it none', async context => {
  const panel = `<div><h2>${HIDDEN}Rewards</span></h2><h2>Shipping</h2></div>`;
  await assertPages(context, 'foreign', [fields => page(TITLE, panel, form(fields)), fields => page(TITLE, form(fields, panel))]);
  await assertPages(context, 'filled', [fields => page(TITLE, '<div><h2><span>Rewards</span></h2><h2>Shipping</h2></div>', form(fields))]);
});

test('a term covers every description behind it', async context => {
  await assertSkipped(context, [`<dl><dt>Guardian</dt><dd>${NAME}</dd><dd>${USERNAME}</dd></dl>`, `<dl><dt>Guardian</dt><dt>Details</dt><dd>${NAME}</dd><dd>${USERNAME}</dd></dl>`]);
  await assertFields(context, `<dl><dt>Guardian</dt><dd>-</dd><dt>You</dt><dd>${NAME}</dd><dd>${USERNAME}</dd></dl>`, { name: FULL_NAME, username: true });
});

test('every header of a row counts, and one that spans rows covers each of them', async context => {
  await assertSkipped(context, [`<table><tr><th scope=rowgroup>Details</th><th scope=row>Guardian</th><td>${NAME}</td></tr></table>`, `<table><tr><th rowspan=2>Guardian</th><td>${NAME}</td></tr><tr><td>${USERNAME}</td></tr></table>`,
    `<table><tr><th rowspan=0>Guardian</th><td>-</td></tr><tr><td>${NAME}</td></tr><tr><td>${USERNAME}</td></tr></table>`]);
  await assertFields(context, `<table><tr><th rowspan=2>Guardian</th><td>-</td></tr><tr><td>-</td></tr><tr><td>${NAME}${USERNAME}</td></tr></table>`, { name: FULL_NAME, username: true });
  await assertFields(context, `<table><tr><th>Guardian</th><td>-</td></tr><tr><td>${NAME}${USERNAME}</td></tr></table>`, { name: FULL_NAME, username: true });
});
