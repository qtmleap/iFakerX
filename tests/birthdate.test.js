import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { scanDocument, fillScanned } from '../extension/src/analyzer.ts';
import { generateCandidate } from '../extension/src/generator.ts';

const PASSWORD = '<input type=password autocomplete=new-password>';
const BIRTHDAY = '<input id=birthday type=tel placeholder="YYYY/MM/DD" minlength=10 maxlength=10>';
const VALUES = { family: '山田', birthday: '2000/02/29' };

function withPage(markup, action) {
  const dom = new JSDOM(`<form><input id=family autocomplete=family-name>${markup}${PASSWORD}</form>`, { url: 'http://localhost:8770/signup' });
  try { action(dom.window.document); } finally { dom.window.close(); }
}

test('slash birthday: recognizes semantic id, label, name and autocomplete on text or tel', () => {
  for (const markup of [BIRTHDAY,
    '<label for=date>生年月日</label><input id=date placeholder="yyyy/mm/dd">',
    '<input name=birth_date placeholder="YYYY/MM/DD">',
    '<input autocomplete=bday placeholder="YYYY/MM/DD">']) {
    withPage(markup, document => {
      const scan = scanDocument(document);
      assert.ok(scan.fields.some(field => field.role === 'birthday'), markup);
      const events = [];
      const field = document.querySelector('input:not(#family):not([type=password])');
      for (const name of ['input', 'change']) field.addEventListener(name, () => events.push(name));
      assert.equal(fillScanned(document, VALUES).ok, true);
      assert.equal(field.value, '2000/02/29');
      assert.deepEqual(events, ['input', 'change']);
    });
  }
});

test('slash birthday: rejects format-only, conflicting semantics, split and unsupported formats', () => {
  for (const markup of [
    '<input placeholder="YYYY/MM/DD">',
    '<input placeholder="生年月日 YYYY/MM/DD">',
    '<label for=birthday>配送希望日</label>' + BIRTHDAY,
    '<label for=date>予約日</label><input id=date autocomplete=bday placeholder="YYYY/MM/DD">',
    '<label for=date>生年月日</label><input id=date autocomplete=postal-code placeholder="YYYY/MM/DD">',
    '<label for=date>姓</label><input id=date name=birthday placeholder="YYYY/MM/DD">',
    '<input id=birthday placeholder="MM/DD/YYYY">',
    '<input id=birthday placeholder="YYYY-MM-DD">',
    '<input id=birthday placeholder="生年月日">',
    '<input autocomplete=bday-year placeholder="YYYY/MM/DD">',
    '<input id=birthday type=date>', '<input id=birthday type=number placeholder="YYYY/MM/DD">'
  ]) withPage(markup, document => {
    assert.equal(scanDocument(document).fields.some(field => field.role === 'birthday'), false, markup);
    fillScanned(document, VALUES);
    assert.equal(document.querySelector('input:not(#family):not([type=password])').value, '', markup);
  });
});

test('slash birthday: duplicate or unavailable and existing values remain untouched', () => {
  for (const attributes of ['readonly', 'disabled', 'hidden', 'value="1990/01/01"']) {
    withPage(BIRTHDAY.replace('type=tel', `type=tel ${attributes}`), document => {
      assert.equal(scanDocument(document).fields.some(field => field.role === 'birthday'), false);
      fillScanned(document, VALUES);
      assert.equal(document.querySelector('#birthday').value, attributes.startsWith('value') ? '1990/01/01' : '');
    });
  }
  withPage(BIRTHDAY + BIRTHDAY.replace('id=birthday', 'id=dob'), document => {
    assert.equal(scanDocument(document).fields.some(field => field.role === 'birthday'), false);
  });
});

test('slash birthday: invalid dates and incompatible constraints skip DOB, not other names', () => {
  for (const value of ['2001/02/29', '2000/04/31', '2000/00/10', '2000/01/00', '2000-02-29', 'garbage']) {
    withPage(BIRTHDAY, document => {
      scanDocument(document);
      assert.equal(fillScanned(document, { ...VALUES, birthday: value }).ok, true);
      assert.equal(document.querySelector('#birthday').value, '');
      assert.equal(document.querySelector('#family').value, '山田');
    });
  }
  for (const attributes of ['maxlength=9', 'minlength=11', 'pattern="[0-9]{8}"', 'pattern="["']) {
    withPage(`<input id=birthday placeholder="YYYY/MM/DD" ${attributes}>`, document => {
      scanDocument(document);
      assert.equal(fillScanned(document, VALUES).ok, true);
      assert.equal(document.querySelector('#birthday').value, '');
      assert.equal(document.querySelector('#family').value, '山田');
    });
  }
});

test('slash birthday: stale constraints or format cancel writes', () => {
  for (const [attribute, value] of [['maxlength', '12'], ['pattern', '[0-9/]+'], ['placeholder', 'MM/DD/YYYY'], ['aria-label', '配送日']]) {
    withPage(BIRTHDAY, document => {
      scanDocument(document);
      document.querySelector('#birthday').setAttribute(attribute, value);
      assert.equal(fillScanned(document, VALUES).reason, 'stale');
      assert.equal(document.querySelector('#family').value, '');
      assert.equal(document.querySelector('#birthday').value, '');
    });
  }
});

test('slash birthday generator covers real calendar boundaries using supplied crypto', () => {
  for (const [offset, expected] of [[0, '1970/01/01'], [11016, '2000/02/29'], [11322, '2000/12/31']]) {
    const crypto = { getRandomValues(buffer) { buffer.fill(offset); return buffer; } };
    assert.equal(generateCandidate({ crypto }).birthday, expected);
  }
  const dates = new Set();
  for (let index = 0; index < 100; index++) {
    const { birthday } = generateCandidate();
    assert.match(birthday, /^(19[7-9][0-9]|2000)\/(0[1-9]|1[0-2])\/(0[1-9]|[12][0-9]|3[01])$/);
    const [year, month, day] = birthday.split('/').map(Number);
    const calendar = new Date(Date.UTC(year, month - 1, day));
    assert.deepEqual([calendar.getUTCFullYear(), calendar.getUTCMonth() + 1, calendar.getUTCDate()], [year, month, day]);
    dates.add(birthday);
  }
  assert.ok(dates.size > 1);
});

test('slash birthday: changes during earlier input stop the later DOB write', () => {
  withPage(BIRTHDAY, document => {
    scanDocument(document);
    document.querySelector('#family').addEventListener('input', () => document.querySelector('#birthday').setAttribute('pattern', '[0-9/]+'));
    assert.equal(fillScanned(document, VALUES).reason, 'stale');
    assert.equal(document.querySelector('#birthday').value, '');
  });
});

test('slash birthday: login, standalone age check and scoped inputs are excluded', () => {
  for (const markup of [`<form>${BIRTHDAY}<input type=password autocomplete=current-password></form>`,
    `<form><h1>年齢確認</h1>${BIRTHDAY}<button>確認</button></form>`]) {
    const dom = new JSDOM(markup, { url: 'http://localhost:8770/signup' });
    try {
      assert.equal(scanDocument(dom.window.document).ok, false);
      fillScanned(dom.window.document, VALUES);
      assert.equal(dom.window.document.querySelector('#birthday').value, '');
    } finally { dom.window.close(); }
  }
  withPage('<input id=birthday autocomplete="shipping bday" placeholder="YYYY/MM/DD">', document => {
    assert.equal(scanDocument(document).fields.some(field => field.role === 'birthday'), false);
    fillScanned(document, VALUES);
    assert.equal(document.querySelector('#birthday').value, '');
  });
});
