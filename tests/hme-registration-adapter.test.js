import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createRegistrationAdapter } from '../experimental/hme/registration-adapter.js';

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

test('restored DOM or input edits and checkbox state changes permanently invalidate the witness', () => {
  for (const kind of ['dom', 'input', 'checkbox']) {
    const run = fixture();
    try {
      if (kind === 'dom') { run.document.querySelector('form').setAttribute('data-edit', '1'); run.document.querySelector('form').removeAttribute('data-edit'); }
      if (kind === 'input') { const input = run.document.querySelector('[autocomplete=name]'); input.value = 'User'; input.dispatchEvent(new run.document.defaultView.Event('input', { bubbles: true })); input.value = 'Dummy'; }
      if (kind === 'checkbox') run.document.querySelector('[type=checkbox]').checked = true;
      assert.equal(run.adapter.inspect(run.document).ok, false, kind);
      if (kind === 'checkbox') run.document.querySelector('[type=checkbox]').checked = false;
      assert.equal(run.adapter.inspect(run.document).ok, false, kind);
    } finally { run.close(); }
  }
});
