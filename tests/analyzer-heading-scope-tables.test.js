// Whose data the headers of a table give to each of its cells, and a form whose own controls are called like its properties.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fillScanned, scanDocument } from '../extension/analyzer.js';
import { belongsToOtherParty } from '../extension/analyzer-ownership.js';
import { ALIAS, EMAIL, FULL_NAME, HME, REGISTRATION, STANDARD, TITLE, VALUES, form, open, page, runBundle } from './helpers/heading-scope.js';

const NEW = '<input id=password type=password autocomplete=new-password>';
const OWN = '<input id=name autocomplete=name>', OTHER = '<input id=username autocomplete=username>';

// The control called `name` is the registrant's, the one called `username` that of someone else, whichever of them comes first.
async function assertOwned(context, table) {
  const markup = page(TITLE, form(table + EMAIL + NEW));
  const { document } = open(context, markup, REGISTRATION).window;
  assert.deepEqual(['name', 'username'].map(id => belongsToOtherParty(document.getElementById(id))), [false, true], table);
  assert.equal(scanDocument(document).ok, true, table);
  fillScanned(document, VALUES);
  assert.deepEqual(['name', 'username'].map(id => document.getElementById(id).value), [FULL_NAME, ''], table);
  for (const script of [STANDARD, HME]) {
    const { name, username, email } = await runBundle(context, script, markup, 'auto', REGISTRATION);
    assert.deepEqual([name !== '', username, email], [true, '', script === HME ? ALIAS : ''], table);
  }
}

test('of several pairs in a row each header covers the cells behind it', async context => {
  for (const table of [`<table><tr><th>氏名</th><td>${OWN}</td><th>保護者氏名</th><td>${OTHER}</td></tr></table>`, `<table><tr><th>Guardian name</th><td>${OTHER}</td><th>Name</th><td>${OWN}</td></tr></table>`,
    `<table><tr><th>Guardian name</th><td>-</td><td>${OTHER}</td><th>Name</th><td>${OWN}</td></tr></table>`]) await assertOwned(context, table);
});

test('a header that spans rows covers the cells behind it alone', async context => {
  await assertOwned(context, `<table><tr><th>Name</th><td>-</td><th rowspan=2>Guardian</th><td>-</td></tr><tr><th>Name</th><td>${OWN}</td><td>${OTHER}</td></tr></table>`);
  await assertOwned(context, `<table><tr><th rowspan=2>Guardian</th><th>Last</th><td>-</td><th>First</th><td>${OTHER}</td></tr><tr><td>-</td></tr><tr><td>${OWN}</td></tr></table>`);
  await assertOwned(context, `<table><tr><th scope=col rowspan=2>Guardian</th><td>-</td></tr><tr><td>${OTHER}</td></tr><tr><td>-</td><td>${OWN}</td></tr></table>`);
});

test('the header of a column covers that column alone', async context => {
  const head = (you, guardian) => `<table><thead><tr>${you}${guardian}</tr></thead><tbody><tr><td>${OWN}</td><td>${OTHER}</td></tr></tbody></table>`;
  await assertOwned(context, head('<th scope=col>You</th>', '<th scope=col>Guardian</th>'));
  await assertOwned(context, head('<th>You</th>', '<th>Guardian</th>'));
  for (const table of [`<table><tr><th scope=col>You</th><th scope=col>Guardian</th></tr><tr><td>${OWN}</td><td>${OTHER}</td></tr></table>`,
    `<table><thead><tr><th colspan=2>You</th><th colspan=2>Guardian</th></tr><tr><th>Last</th><th>First</th><th>Last</th><th>First</th></tr></thead><tr><td>-</td><td>${OWN}</td><td>-</td><td>${OTHER}</td></tr></table>`,
    `<table><thead><tr><th></th><th>You</th><th>Guardian</th></tr></thead><tr><td rowspan=2>-</td><td>-</td><td>-</td></tr><tr><td>${OWN}</td><td>${OTHER}</td></tr></table>`,
    `<table><tr><th scope=col>Guardian</th></tr><tr><td>${OTHER}</td></tr><tr><th scope=col>You</th></tr><tr><td>${OWN}</td></tr></table>`]) await assertOwned(context, table);
});

test('a cell names its headers, which are those of its own table', async context => {
  await assertOwned(context, `<table><tr><th id=y>You</th><th id=g>Guardian</th></tr><tr><td headers=y>${OWN}</td><td headers="x g">${OTHER}</td></tr></table>`);
  await assertOwned(context, `<table><tr><th id=h>Guardian</th></tr></table><table><tr><th id=y>Guardian</th><th id=z>You</th></tr><tr><td headers="h z">${OWN}</td><td headers=y>${OTHER}</td></tr></table>`);
});

test('a large table is read quickly', context => {
  const rows = Array.from({ length: 1500 }, (_, index) => `<tr><th rowspan=${index % 3 ? 1 : 0}>Item</th><td colspan=2>-</td></tr>`).join('');
  const { document } = open(context, page(TITLE, form(`<table><thead><tr><th>You<th>Guardian</tr></thead><tbody>${rows}</tbody><tbody><tr><td>${OWN}</td><td>${OTHER}</td></tr></tbody></table>`)), REGISTRATION).window;
  const start = performance.now(), scan = new Map();
  assert.deepEqual(['name', 'username'].map(id => belongsToOtherParty(document.getElementById(id), scan)), [false, true]);
  assert.ok(performance.now() - start < 10_000, `${performance.now() - start} ms`);
});

// Browsers find the controls of a form by their names among its properties, which jsdom does not.
test('a form with a control called labels is read like any other', async context => {
  const markup = page(TITLE, form(`<input type=hidden name=labels id=hidden>${OWN}${EMAIL}${NEW}`));
  for (const controls of [document => document.getElementById('hidden'), document => [document.getElementById('hidden'), document.getElementById('name')]]) {
    const prepare = ({ document }) => Object.defineProperty(document.querySelector('form'), 'labels', { value: controls(document), configurable: true });
    const { window } = open(context, markup, REGISTRATION);
    prepare(window);
    assert.equal(scanDocument(window.document).ok, true);
    fillScanned(window.document, VALUES);
    assert.equal(window.document.getElementById('name').value, FULL_NAME);
    for (const script of [STANDARD, HME]) {
      const { name, email } = await runBundle(context, script, markup, 'auto', REGISTRATION, false, prepare);
      assert.notEqual(name, '');
      assert.equal(email, script === HME ? ALIAS : '');
    }
  }
});
