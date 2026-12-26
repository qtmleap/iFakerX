import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { signupContext } from '../extension/src/analyzer-signup.ts';
import { createEmailSession } from '../experimental/hme/email-analyzer.ts';
import { createRegistrationAdapter } from '../experimental/hme/registration-adapter.ts';

function fixture() {
  const dom = new JSDOM('<form id=first><input type=email><input autocomplete=name><input type=checkbox></form><form id=second><input value=filled></form>', { url: 'https://signup.example.org/register', pretendToBeVisual: true });
  const document = dom.window.document;
  dom.window.HTMLElement.prototype.getClientRects = () => [{ width: 100, height: 20 }];
  let inspection = { ok: true, form: document.querySelector('#first'), formEvidenceKey: 'first-registration' };
  const adapter = createRegistrationAdapter({ document, inspectRegistration: () => inspection });
  const captured = adapter.capture();
  document.querySelector('[autocomplete=name]').value = 'Dummy';
  assert.equal(adapter.commit(captured, { ok: true, filled: [{}] }), true);
  return { document, adapter, setInspection: value => { inspection = value; }, close: () => { adapter.clear(); dom.window.close(); } };
}

test('document-wide nothing-to-fill cannot revive a previously classified registration form', () => {
  const run = fixture();
  try {
    run.setInspection({ ok: false, reason: 'nothing-to-fill' });
    assert.equal(run.adapter.inspect(run.document).ok, false);
    run.setInspection({ ok: true, form: run.document.querySelector('#second'), formEvidenceKey: 'second-registration' });
    assert.equal(run.adapter.inspect(run.document).ok, false);
  } finally { run.close(); }
});

test('restored control lists, input edits and checkbox state changes permanently invalidate the witness', () => {
  for (const kind of ['control', 'input', 'checkbox']) {
    const run = fixture();
    try {
      const extra = run.document.createElement('input');
      if (kind === 'control') run.document.querySelector('form').append(extra);
      if (kind === 'input') { const input = run.document.querySelector('[autocomplete=name]'); input.value = 'User'; input.dispatchEvent(new run.document.defaultView.Event('input', { bubbles: true })); input.value = 'Dummy'; }
      if (kind === 'checkbox') run.document.querySelector('[type=checkbox]').checked = true;
      assert.equal(run.adapter.inspect(run.document).ok, false, kind);
      if (kind === 'checkbox') run.document.querySelector('[type=checkbox]').checked = false;
      extra.remove();
      assert.equal(run.adapter.inspect(run.document).ok, false, kind);
    } finally { run.close(); }
  }
});

test('benign attributes, other forms and a moved evidence key keep the witness and return the live inspection', () => {
  const run = fixture();
  try {
    const { document } = run;
    document.querySelector('[type=email]').setAttribute('aria-invalid', 'true');
    document.querySelector('#first').setAttribute('class', 'validated');
    const other = document.querySelector('#second input');
    other.value = 'edited';
    other.dispatchEvent(new document.defaultView.Event('input', { bubbles: true }));
    document.querySelector('#second').append(document.createElement('input'));
    const live = { ok: true, form: document.querySelector('#first'), formEvidenceKey: 'submit-enabled' };
    run.setInspection(live);
    assert.equal(run.adapter.inspect(document), live);
  } finally { run.close(); }
});

test('the captured witness stays scoped to the registration form', () => {
  const run = fixture();
  try {
    run.adapter.clear();
    run.document.querySelector('[autocomplete=name]').value = '';
    const captured = run.adapter.capture();
    assert.deepEqual(captured.controls, [...run.document.querySelector('#first').elements]);
    assert.equal(JSON.stringify(captured).includes('<'), false);
    assert.equal(run.adapter.inspect(run.document).ok, false);
  } finally { run.close(); }
});

function captionFixture(type) {
  const dom = new JSDOM(`<title>Create account</title><form><h1>Create account</h1><input id=email type=email><input id=name autocomplete=name><input type=password autocomplete=new-password><input id=action type=${type} value="Create account"></form>`,
    { url: 'https://signup.example.org/register', pretendToBeVisual: true });
  const { window } = dom, { document } = window;
  window.HTMLElement.prototype.getClientRects = () => [{ width: 100, height: 20 }];
  const adapter = createRegistrationAdapter({ document, inspectRegistration: signupContext });
  const captured = adapter.capture();
  document.querySelector('#name').value = 'Dummy';
  assert.equal(adapter.commit(captured, { ok: true, filled: [{}] }), true);
  const session = createEmailSession({ document, inspectRegistration: adapter.inspect, withOwnEvent: adapter.withOwnEvent });
  return { document, email: document.querySelector('#email'), action: document.querySelector('#action'), adapter,
    fill: () => session.fill('sample@icloud.com', session.scan()), close: () => { session.destroy(); adapter.clear(); window.close(); } };
}

test('a caption update on a button-like input keeps the filled alias', () => {
  for (const type of ['submit', 'button', 'reset', 'image']) {
    const run = captionFixture(type);
    try {
      run.email.addEventListener('input', () => { run.action.value = 'Register'; });
      assert.deepEqual(run.fill(), { ok: true }, type);
      assert.equal(run.email.value, 'sample@icloud.com', type);
    } finally { run.close(); }
  }
});

test('a caption turning the form into login or payment still rolls the alias back', () => {
  for (const type of ['submit', 'button']) for (const caption of ['Log in', 'Pay now', 'ログイン', '支払う']) {
    const run = captionFixture(type);
    try {
      run.email.addEventListener('input', () => { if (run.email.value) run.action.value = caption; });
      assert.deepEqual(run.fill(), { ok: false, reason: 'changed', rollback: 'compensated' }, caption);
      assert.equal(run.email.value, '');
    } finally { run.close(); }
  }
});

test('turning a submit input into an editable field invalidates the witness', () => {
  const run = captionFixture('submit');
  try {
    run.action.type = 'text';
    assert.equal(run.adapter.inspect(run.document).ok, false);
  } finally { run.close(); }
});
