// Pages that replace a control while a fill is running, and text boxes whose label contradicts their token.
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { fillScanned, scanDocument } from '../extension/analyzer.js';

const VALUES = { family: '山田', given: '太郎', username: 'taro-abc123', birthday: '1990/01/02', postalCode: '1234567', password: 'Zz9!Zz9!Zz9!Zz9!' };
const PASSWORD = '<input id=password type=password autocomplete=new-password>';
const ZIP = '<input id=a name=zip1><input id=b name=zip2>';
const DATE = '<p>生年月日</p><input id=y>年<input id=m>月<input id=d>日';
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => `<option value=${from + index}>${from + index}</option>`).join('');
const DATE_SELECTS = `<p>生年月日</p><select id=y><option value="">--</option>${range(1980, 2000)}</select>年` +
  `<select id=m><option value="">--</option>${range(1, 12)}</select>月<select id=d><option value="">--</option>${range(1, 31)}</select>日`;
const NAMES = '<input id=f autocomplete=family-name><input id=g autocomplete=given-name>';

// Scans, lets `prepare` attach the page's own scripts, then fills. Lists every control by id.
function run(context, fields, prepare) {
  const { window } = new JSDOM(`<!doctype html><form id=signup>${fields}${PASSWORD}</form><form id=elsewhere></form>`, { url: 'http://localhost:8770/signup' });
  context.after(() => window.close());
  const { document } = window;
  const id = name => document.getElementById(name);
  const originals = Object.fromEntries([...document.querySelectorAll('input, select')].map(control => [control.id, control]));
  const scan = scanDocument(document);
  prepare?.(id, document);
  const report = fillScanned(document, VALUES);
  const nameOf = item => /#(\w+)/.exec(item.target)?.[1] ?? 'unnamed';
  return { scan, originals, ok: report.ok, filled: report.filled.map(nameOf), skipped: Object.fromEntries(report.skipped.map(item => [nameOf(item), item.reason])),
    values: (...names) => names.map(name => id(name).value) };
}

// A framework renders the control anew. A plain clone would keep the value.
function renderAgain(control) {
  const copy = control.cloneNode(true);
  copy.value = '';
  control.replaceWith(copy);
}

const DETACHING = {
  replaced: renderAgain,
  'moved to another form': (control, document) => { renderAgain(control); control.removeAttribute('id'); document.getElementById('elsewhere').append(control); },
};

for (const [name, detach] of Object.entries(DETACHING)) for (const type of ['input', 'change']) {
  test(`a split value with a member ${name} on ${type} is undone and never reported`, context => {
    for (const [markup, ids] of [[ZIP, ['a', 'b']], [DATE, ['y', 'm', 'd']], [DATE_SELECTS, ['y', 'm', 'd']]]) for (const trigger of ids.slice(1)) {
      for (const victim of ids.slice(0, ids.indexOf(trigger))) {
        let once = false;
        const result = run(context, `<input id=f autocomplete=family-name>${markup}`, (id, document) => id(trigger).addEventListener(type, () => {
          if (!once) { once = true; detach(id(victim), document); }
        }));
        const label = `${ids} ${victim} by ${trigger}`;
        assert.equal(result.ok, false, label);
        assert.equal(once, true, label);
        assert.deepEqual(result.values(...ids), ids.map(() => ''), label);
        assert.deepEqual(result.filled, ['f'], label);
        assert.notEqual(result.originals[victim].value, '', `${label}: the detached control is left alone`);
      }
    }
  });

  test(`a family name ${name} on ${type} of the given name is not reported as filled`, context => {
    const result = run(context, NAMES, (id, document) => id('g').addEventListener(type, () => detach(id('f'), document), { once: true }));
    assert.deepEqual([result.ok, result.filled, result.values('f', 'g')], [false, ['g'], ['', VALUES.given]]);
    assert.ok(Object.values(result.skipped).includes('rejected'));
  });
}

test('undoing one split value also undoes another that the page replaces in reaction', context => {
  const result = run(context, DATE + ZIP, id => {
    id('b').addEventListener('change', () => renderAgain(id('a')), { once: true });
    id('b').addEventListener('input', () => { if (id('b').value === '') renderAgain(id('y')); });
  });
  assert.deepEqual([result.ok, result.filled, result.values('y', 'm', 'd', 'a', 'b')], [false, [], ['', '', '', '', '']]);
});

test('controls that stay in the form are still filled and reported', context => {
  const result = run(context, NAMES + DATE + ZIP, id => id('g').addEventListener('input', () => id('signup').append(id('f').ownerDocument.createElement('p'))));
  assert.deepEqual([result.ok, result.filled, result.values('f', 'g', 'y', 'a', 'b')], [true, ['f', 'g', 'y', 'm', 'd', 'a', 'b'], ['山田', '太郎', '1990', '123', '4567']]);
});

test('a text box labelled as an email never gets a generated username', context => {
  for (const [label, attributes] of [['メールアドレス', ''], ['メールアドレス<span>必須</span>', ''], ['E-mail', ''], ['Email address *', ''], ['電子メール', 'name=username placeholder=ユーザー名']]) {
    const field = `<label for=u>${label}</label><input id=u type=text ${attributes || 'autocomplete=username'}>`;
    const result = run(context, field + NAMES);
    assert.deepEqual(result.scan.fields.map(item => item.role), ['family', 'given', 'newPassword'], label);
    assert.deepEqual(result.scan.skipped.map(({ role, reason, target }) => [role, reason, target.slice(0, 7)]), [['email', 'email', 'input#u']], label);
    assert.deepEqual([result.ok, result.values('u', 'f')], [true, ['', VALUES.family]], label);
  }
  const typed = run(context, `<label for=u>メールアドレス</label><input id=u autocomplete=username value=me>${NAMES}`);
  assert.deepEqual(typed.scan.skipped.map(item => item.reason), ['nonempty']);
});

test('a username label, or one that accepts either, still gets the username', context => {
  for (const label of ['ユーザー名', 'ユーザー名またはメールアドレス', 'メールアドレスまたはユーザー名', 'Username', '']) {
    const result = run(context, `<label for=u>${label}</label><input id=u autocomplete=username>${NAMES}`);
    assert.deepEqual(result.values('u'), [VALUES.username], label);
  }
});
