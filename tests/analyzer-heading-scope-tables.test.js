// Whose data the headers of a table give to each of its cells, and a form whose own controls are called like its properties.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fillScanned, scanDocument } from '../extension/src/analyzer.ts';
import { belongsToOtherParty } from '../extension/src/analyzer-ownership.ts';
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

test('a row of headers alone titles the columns below it, up to the next such row', async context => {
  await assertOwned(context, `<table><tr><th>本人</th><th>保護者</th></tr><tr><td>${OWN}</td><td>${OTHER}</td></tr></table>`);
  await assertOwned(context, `<table><tr><th colspan="2">保護者情報</th></tr><tr><th>氏名</th><td>${OTHER}</td></tr><tr><th colspan="2">ご本人情報</th></tr><tr><th>氏名</th><td>${OWN}</td></tr></table>`);
});

test('a row of headers that holds fields, or that nobody sees, titles nothing', async context => {
  await assertOwned(context, `<table><tr><th>Guardian name${OTHER}</th></tr><tr><th>Name${OWN}</th></tr></table>`);
  await assertOwned(context, `<table><tr hidden><th colspan=2>Guardian</th></tr><tr><th>Name</th><td>${OWN}</td></tr><tr><th>Guardian name</th><td>${OTHER}</td></tr></table>`);
});

test('the caption of a table covers all of it and no other', async context => {
  await assertOwned(context, `<table><caption>保護者情報</caption><tr><th>氏名</th><td>${OTHER}</td></tr></table><table><caption>お客様情報</caption><tr><th>氏名</th><td>${OWN}</td></tr></table>`);
});

test('a header that says it is that of its row covers each field of it', async context => {
  for (const [guardian, last, first] of [['保護者', '<th>姓</th>', '<th>名</th>'], ['Guardian', '<th>Name</th>', '<th>Email</th>'], ['Guardian', '<th scope=row>Last</th>', '<th scope=row>First</th>']]) {
    const markup = page(TITLE, form(`<table><tr><th scope="row">${guardian}</th>${last}<td><input id=family autocomplete="family-name"></td>${first}<td><input id=given autocomplete="given-name"></td></tr></table>${OTHER}${EMAIL}${NEW}`));
    const values = ({ document }) => ['family', 'given', 'username'].map(id => document.getElementById(id).value);
    const { window } = open(context, markup, REGISTRATION);
    assert.equal(scanDocument(window.document).ok, true, markup);
    fillScanned(window.document, VALUES);
    assert.deepEqual(values(window), ['', '', VALUES.username], markup);
    for (const script of [STANDARD, HME]) {
      let seen;
      await runBundle(context, script, markup, 'auto', REGISTRATION, false, window => { seen = window; });
      const [family, given, username] = values(seen);
      assert.deepEqual([family, given, username !== ''], ['', '', true], markup);
    }
  }
});

test('such a header ends where the next one begins', async context => {
  await assertOwned(context, `<table><tr><th scope=row>保護者氏名</th><td>${OTHER}</td><th scope=row>氏名</th><td>${OWN}</td></tr></table>`);
  await assertOwned(context, `<table><tr><th scope=row>保護者氏名</th><td>${OTHER}</td><th>氏名</th><td>${OWN}</td></tr></table>`);
  await assertOwned(context, `<table><tr><th scope=row>Guardian</th><th>Last</th><td>${OTHER}</td><th scope=row>You</th><th>Last</th><td>-</td><th>First</th><td>${OWN}</td></tr></table>`);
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

test('a form with a control called id is still named by its own attribute', async context => {
  for (const [attributes, name] of [['', '(form)'], ['id=join', 'join'], ['name=join', 'join']]) {
    const markup = page(TITLE, form(`<input type="hidden" name="id">${OWN}${EMAIL}${NEW}`, '', attributes));
    const prepare = ({ document }) => {
      const element = document.querySelector('form');
      Object.defineProperty(element, 'id', { value: element.querySelector('[name=id]'), configurable: true });
    };
    const { window } = open(context, markup, REGISTRATION);
    prepare(window);
    const scanned = scanDocument(window.document);
    assert.equal(typeof scanned.form, 'string');
    assert.equal(scanned.form, name);
    for (const script of [STANDARD, HME]) assert.notEqual((await runBundle(context, script, markup, 'auto', REGISTRATION, false, prepare)).name, '');
  }
});
