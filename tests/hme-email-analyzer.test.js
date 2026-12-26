import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { inspectDocument } from '../extension/src/analyzer.ts';
import { matchesHtmlPattern } from '../extension/src/analyzer-values.ts';
import { inspectEmailForm, createEmailSession } from '../experimental/hme/email-analyzer.ts';

const ALIAS = 'sample@icloud.com';
const ICLOUD_PATTERN = '^[\\w\\-]+(\\.[\\w\\-]+)*@icloud\\.com$';
const ADDRESS_PATTERN = '[a-z0-9._%+\\-]+@[a-z0-9.\\-]+\\.[a-z]{2,}';
const LONGEST = `${'a'.repeat(64)}@icloud.com`;
const MAIL = '<input id=email type=email>';
const PAIR = `${MAIL}<label for=confirmation>Confirm email</label><input id=confirmation type=email>`;

function page(mail = MAIL, extra = '', title = 'Create account') {
  const dom = new JSDOM(`<!doctype html><title>${title}</title><form id=signup><h1>${title}</h1>${mail}<input id=name autocomplete=name><input id=password type=password autocomplete=new-password><button>Create account</button>${extra}</form>`, { url: 'http://127.0.0.1:8769/signup' });
  dom.window.HTMLElement.prototype.getClientRects = function () {
    return [{ x: 0, y: 0, width: 120, height: 24 }];
  };
  return dom.window.document;
}

const inspect = (document) => inspectEmailForm(document, { inspectRegistration: inspectDocument });
const sessionFor = (document) => createEmailSession({ document, inspectRegistration: inspectDocument });
const emails = (document) => [...document.querySelectorAll('#email, #confirmation')].map((control) => control.value);

test('identifies explicit email controls using the real signup analyzer', () => {
  for (const markup of [MAIL, '<input id=email autocomplete="section-signup email">', '<label for=email>Email address</label><input id=email>', '<span id=label>メールアドレス</span><input id=email aria-labelledby=label>']) {
    const document = page(markup);
    const result = inspect(document);
    assert.equal(result.ok, true, markup);
    assert.equal(result.form, document.querySelector('form'));
    assert.equal(result.primary, document.querySelector('#email'));
    assert.equal(typeof result.formEvidenceKey, 'string');
    assert.equal(JSON.stringify(result).includes('<input'), false);
  }
});

test('fills a confirmation pair through native setters and events without submission or other writes', () => {
  const document = page(PAIR);
  const events = [];
  let submitted = false;
  document.querySelector('form').addEventListener('submit', () => { submitted = true; });
  for (const control of document.querySelectorAll('#email, #confirmation')) {
    Object.defineProperty(control, 'value', { get() { return Object.getOwnPropertyDescriptor(document.defaultView.HTMLInputElement.prototype, 'value').get.call(this); }, set() { throw new Error('instance setter'); } });
    for (const type of ['input', 'change']) control.addEventListener(type, (event) => events.push([control.id, type, event.bubbles]));
  }
  const session = sessionFor(document);
  const token = session.scan();
  assert.equal(token.ok, true);
  assert.deepEqual(session.fill(ALIAS, token), { ok: true });
  assert.deepEqual(emails(document), [ALIAS, ALIAS]);
  assert.deepEqual(events, [['email', 'input', true], ['email', 'change', true], ['confirmation', 'input', true], ['confirmation', 'change', true]]);
  assert.equal(document.querySelector('#name').value, '');
  assert.equal(document.querySelector('#password').value, '');
  assert.equal(submitted, false);
});

test('rejects duplicate, ambiguous, confirmation-only, and conflicting email roles', () => {
  for (const markup of [MAIL + '<input type=email>', PAIR + '<input type=email>', '<label for=email>Confirm email</label>' + MAIL, '<label for=email>Email</label><label for=email>Confirm email</label>' + MAIL, '<label for=email>Phone</label>' + MAIL, '<input id=email type=password autocomplete=email>']) {
    assert.equal(inspect(page(markup)).ok, false, markup);
  }
});

test('rejects both email controls when either is occupied or ineligible', () => {
  for (const attributes of ['value="existing@example.com"', 'readonly', 'disabled', 'hidden', 'style="display:none"', 'style="visibility:hidden"']) {
    const document = page(PAIR.replace('id=confirmation type=email', `id=confirmation type=email ${attributes}`));
    assert.equal(inspect(document).ok, false, attributes);
    assert.equal(sessionFor(document).scan().ok, false, attributes);
    assert.equal(document.querySelector('#email').value, '');
  }
});

test('rejects hidden and disabled ancestors plus non-rendered email controls', () => {
  for (const wrapper of ['<div hidden>', '<div style="display:none">', '<div style="visibility:hidden">', '<div inert>', '<fieldset disabled>']) {
    assert.equal(inspect(page(wrapper + PAIR + '</' + (wrapper.includes('fieldset') ? 'fieldset' : 'div') + '>')).ok, false, wrapper);
  }
  const document = page();
  document.querySelector('#email').getClientRects = () => [];
  assert.equal(inspect(document).ok, false);
});

test('never broadens core eligibility to login, payment, reset, email-only or ambiguous forms', () => {
  for (const title of ['Log in', 'Payment', 'Reset password']) assert.equal(inspect(page(PAIR, '', title)).ok, false, title);
  const emailOnly = page();
  emailOnly.querySelector('#name').remove();
  emailOnly.querySelector('#password').remove();
  assert.equal(inspect(emailOnly).ok, false);
  const payment = page(PAIR, '<input autocomplete=cc-number>');
  assert.equal(inspect(payment).ok, false);
  const ambiguous = page();
  ambiguous.body.insertAdjacentHTML('beforeend', '<form><input type=email><input type=password autocomplete=new-password></form>');
  assert.equal(inspect(ambiguous).ok, false);
});

test('rejects absent, failed, foreign-form and throwing registration inspectors', () => {
  const document = page();
  for (const inspectRegistration of [undefined, () => ({ ok: false }), () => ({ ok: true, form: page().querySelector('form') }), () => { throw new Error('no'); }]) {
    assert.equal(inspectEmailForm(document, { inspectRegistration }).ok, false);
  }
});

test('uses a positive registration adapter after normal fields are already filled', () => {
  const document = page(PAIR);
  const original = inspectDocument(document);
  document.querySelector('#name').value = 'Existing Name';
  document.querySelector('#password').value = 'Existing-password';
  assert.equal(inspectDocument(document).ok, false);
  const inspectRegistration = (current) => {
    const inspected = inspectDocument(current);
    return inspected.reason === 'nothing-to-fill' ? original : inspected;
  };
  const session = createEmailSession({ document, inspectRegistration });
  const token = session.scan();
  assert.equal(token.ok, true);
  assert.equal(session.fill(ALIAS, token).ok, true);
  assert.deepEqual(emails(document), [ALIAS, ALIAS]);
  assert.equal(document.querySelector('#name').value, 'Existing Name');
  assert.equal(document.querySelector('#password').value, 'Existing-password');
});

test('fills one text email control and associates external confirmation through its form owner', () => {
  const document = page('<label for=email>Email</label><input id=email>');
  let session = sessionFor(document);
  assert.equal(session.fill(ALIAS, session.scan()).ok, true);
  assert.deepEqual(emails(document), [ALIAS]);
  document.querySelector('#email').value = '';
  document.body.insertAdjacentHTML('beforeend', '<label for=confirmation>メールアドレス（確認用）</label><input id=confirmation type=email form=signup>');
  session = sessionFor(document);
  assert.equal(session.fill(ALIAS, session.scan()).ok, true);
  assert.deepEqual(emails(document), [ALIAS, ALIAS]);
});

test('tokens are opaque, local to their session, latest-only and single-use', () => {
  const document = page();
  const session = sessionFor(document);
  const first = session.scan();
  assert.deepEqual(Object.keys(first), ['ok']);
  assert.equal(sessionFor(document).fill(ALIAS, first).ok, false);
  assert.equal(session.fill(ALIAS, { ok: true }).ok, false);
  const second = session.scan();
  assert.equal(session.fill(ALIAS, first).ok, false);
  const third = session.scan();
  assert.equal(session.fill(ALIAS, second).ok, false);
  const fourth = session.scan();
  assert.equal(session.fill(ALIAS, fourth).ok, true);
  assert.equal(session.fill(ALIAS, fourth).ok, false);
  assert.notEqual(third, fourth);
});

test('rechecks current values, constraints, structure, ownership and registration before filling', () => {
  const mutations = [
    (document) => { document.querySelector('#confirmation').value = 'user@example.com'; },
    (document) => { document.querySelector('#email').maxLength = 2; },
    (document) => { document.querySelector('#email').readOnly = true; },
    (document) => { document.querySelector('label').textContent = 'Other'; },
    (document) => { document.querySelector('#email').replaceWith(document.querySelector('#email').cloneNode()); },
    (document) => { document.querySelector('form').setAttribute('action', '/login'); },
    (document) => { document.body.insertAdjacentHTML('beforeend', '<form id=other></form>'); document.querySelector('#email').setAttribute('form', 'other'); },
    (document) => { document.querySelector('form').append(document.createElement('input')); },
    (document) => { document.defaultView.history.replaceState({}, '', '/changed'); },
  ];
  for (const mutate of mutations) {
    const document = page(PAIR);
    const session = sessionFor(document);
    const token = session.scan();
    assert.equal(token.ok, true);
    mutate(document);
    assert.equal(session.fill(ALIAS, token).ok, false, mutate.toString());
    assert.equal(document.querySelector('#email').value, '');
  }
});

const BENIGN = {
  'transient attribute': document => { document.querySelector('#email').setAttribute('data-change', 'yes'); document.querySelector('#email').removeAttribute('data-change'); },
  'aria-invalid and class': document => { const email = document.querySelector('#email'); email.setAttribute('aria-invalid', 'false'); email.className = 'touched'; },
  'error removal': document => { document.querySelector('#error')?.remove(); },
  'outside the form': document => { document.body.append(document.createElement('aside')); document.documentElement.classList.add('ready'); },
};

test('benign DOM updates between scan and fill do not make the scan stale', async () => {
  for (const [name, mutate] of Object.entries(BENIGN)) {
    const document = page(MAIL + '<p id=error>Required</p>');
    const session = sessionFor(document);
    const token = session.scan();
    mutate(document);
    await Promise.resolve();
    assert.deepEqual(session.fill(ALIAS, token), { ok: true }, name);
    assert.deepEqual(emails(document), [ALIAS], name);
  }
});

test('framework validation reacting to the filled value keeps both email fields', () => {
  const document = page(PAIR + '<p id=error>Required</p>');
  const button = document.querySelector('button');
  button.disabled = true;
  for (const type of ['input', 'change']) document.querySelector('form').addEventListener(type, () => {
    for (const mutate of Object.values(BENIGN)) mutate(document);
    button.disabled = emails(document).some(value => value === '');
    button.textContent = button.disabled ? 'Create account' : 'Sign up';
  });
  const session = sessionFor(document);
  assert.deepEqual(session.fill(ALIAS, session.scan()), { ok: true });
  assert.deepEqual(emails(document), [ALIAS, ALIAS]);
  assert.equal(button.disabled, false);
});

test('clearing a validation message nested in the email label keeps the alias', () => {
  for (const attribute of ['role=alert', 'role=status', 'aria-live=polite']) for (const label of ['label for=email', 'span id=label']) {
    const document = page(`<${label}>Email address <span id=error ${attribute}>Required</span></${label.split(' ')[0]}>${MAIL.replace('>', ' aria-labelledby=label>')}`);
    document.querySelector('#email').addEventListener('input', () => { document.querySelector('#error')?.remove(); });
    const session = sessionFor(document);
    assert.deepEqual(session.fill(ALIAS, session.scan()), { ok: true }, `${label} ${attribute}`);
  }
  assert.equal(inspect(page(`<label for=email><span role=alert>Phone</span></label>${MAIL}`)).ok, false);
});

test('security-relevant changes before filling are refused', () => {
  for (const mutate of [
    document => { document.querySelector('#email').type = 'text'; },
    document => { document.querySelector('#email').setAttribute('aria-label', 'Phone'); },
    document => { document.querySelector('h1').textContent = 'Log in'; },
    document => { document.querySelector('#name').remove(); },
    document => { document.querySelector('button').disabled = true; },
  ]) {
    const document = page();
    const session = sessionFor(document);
    const token = session.scan();
    mutate(document);
    assert.equal(session.fill(ALIAS, token).ok, false, mutate.toString());
    assert.equal(document.querySelector('#email').value, '');
  }
});

test('scanning observes no document mutations and only reacts to edits of the email fields', () => {
  const document = page();
  document.defaultView.MutationObserver = class { constructor() { throw new Error('observer prohibited'); } };
  const session = sessionFor(document);
  const token = session.scan();
  document.querySelector('#name').dispatchEvent(new document.defaultView.Event('input', { bubbles: true }));
  assert.equal(session.fill(ALIAS, token).ok, true);
});

test('page patterns are bounded before evaluation', () => {
  const attempt = patternFill;
  assert.deepEqual(attempt(ADDRESS_PATTERN), { ok: true });
  for (const alias of [ALIAS, LONGEST]) for (const pattern of ['.{1,64}@.+\\.(com|net|org)', '(?=.*[a-z]).+', '[[a-z.]--[z]]+@.+']) assert.deepEqual(attempt(pattern, alias), { ok: true }, pattern);
  const started = performance.now();
  for (const pattern of ['(.+)+X', '(.|..)+X', '((a|.))+X', '.*'.repeat(12) + 'X', '.?'.repeat(100) + 'X', '(?:.|.)'.repeat(36) + 'X', '(.).*\\1.*', '(?<=.).*', '.*' + ' '.repeat(300)]) {
    assert.equal(attempt(pattern).reason, 'incompatible', pattern);
  }
  for (const count of [3, 4, 5, 6]) assert.equal(attempt('.*'.repeat(count) + 'X', LONGEST).reason, 'incompatible');
  assert.ok(performance.now() - started < 3000);
});

function patternFill(pattern, alias = ALIAS) {
  const document = page();
  document.querySelector('#email').setAttribute('pattern', pattern);
  const session = sessionFor(document);
  return session.fill(alias, session.scan());
}

test('pattern decisions are exactly those of the shared analyzer matcher', () => {
  const quantifiers = count => 'x{0}'.repeat(count - 1) + '.+';
  assert.equal(patternFill(quantifiers(24)).ok, true);
  assert.equal(patternFill(quantifiers(25)).ok, false);
  for (const pattern of [quantifiers(24), quantifiers(25), ICLOUD_PATTERN, '[^@]+@icloud\\.com', '.+@example\\.com', '(.+)+X', '[']) {
    assert.equal(patternFill(pattern).ok, matchesHtmlPattern(pattern, ALIAS), pattern);
  }
});

test('a common iCloud address pattern is accepted', () => { assert.deepEqual(patternFill(ICLOUD_PATTERN), { ok: true }); });

test('a common address pattern accepts the longest alias', () => { assert.deepEqual(patternFill(ADDRESS_PATTERN, LONGEST), { ok: true }); });

test('engines without the v flag fall back to u and refuse set notation', { concurrency: false }, () => {
  const Native = globalThis.RegExp;
  class Legacy extends Native { constructor(source, flags) { if (flags?.includes('v')) throw new SyntaxError('Invalid flags'); super(source, flags); } }
  for (const [pattern, ok] of [['[a-z.]+@.+', true], ['[[a-z.]--[z]]+@.+', false], ['[a-z.&&a-y]+@.+', false]]) {
    const document = page();
    const session = sessionFor(document);
    document.querySelector('#email').setAttribute('pattern', pattern);
    const token = session.scan();
    globalThis.RegExp = Legacy;
    try { assert.equal(session.fill(ALIAS, token).ok, ok, pattern); } finally { globalThis.RegExp = Native; }
  }
});

test('an input edit restored during authorization invalidates the original scan', () => {
  const document = page();
  const session = sessionFor(document);
  const token = session.scan();
  const input = document.querySelector('#email');
  input.value = 'typed@example.org';
  input.dispatchEvent(new document.defaultView.Event('input', { bubbles: true }));
  input.value = '';
  assert.equal(session.fill(ALIAS, token).ok, false);
  assert.equal(input.value, '');
});

test('event-time rollback compensates published values in the page model', () => {
  const document = page(PAIR);
  const model = { email: '', confirmation: '' };
  document.querySelector('form').addEventListener('input', event => {
    if (!Object.hasOwn(model, event.target.id)) return;
    model[event.target.id] = event.target.value;
    if (event.target.value === ALIAS) document.querySelector('h1').textContent = 'Log in';
  });
  const session = sessionFor(document);
  const result = session.fill(ALIAS, session.scan());
  assert.equal(result.ok, false);
  assert.deepEqual(emails(document), ['', '']);
  assert.deepEqual(model, { email: '', confirmation: '' });
  assert.equal(result.rollback, 'compensated');
});

test('rollback reports partial when a later compensation event restores an earlier alias', () => {
  const document = page(PAIR);
  document.querySelector('#email').addEventListener('input', event => {
    if (event.target.value === ALIAS) document.querySelector('h1').textContent = 'Log in';
  });
  document.querySelector('#confirmation').addEventListener('input', event => {
    if (event.target.value === '') document.querySelector('#email').value = ALIAS;
  });
  const session = sessionFor(document);
  const result = session.fill(ALIAS, session.scan());
  assert.equal(result.ok, false);
  assert.deepEqual(emails(document), [ALIAS, '']);
  assert.equal(result.rollback, 'partial');
});

test('validates alias syntax and both controls constraints before emitting events', () => {
  for (const [attributes, alias] of [['maxlength=4', ALIAS], ['minlength=40', ALIAS], ['pattern=".+@example[.]com"', ALIAS], ['pattern="["', ALIAS], ['', 'not-email'], ['', ' sample@icloud.com'], ['', 'sample@icloud.com\n'], ['', ''], ['', null]]) {
    const document = page(PAIR.replace('id=confirmation type=email', `id=confirmation type=email ${attributes}`));
    let events = 0;
    document.addEventListener('input', () => { events++; });
    const session = sessionFor(document);
    const token = session.scan();
    assert.equal(token.ok, true);
    assert.equal(session.fill(alias, token).ok, false, String(alias) + attributes);
    assert.deepEqual(emails(document), ['', '']);
    assert.equal(events, 0);
  }
});

test('honors custom validity without leaving a partial pair', () => {
  const document = page(PAIR);
  document.querySelector('#confirmation').setCustomValidity('not accepted');
  const session = sessionFor(document);
  const token = session.scan();
  assert.equal(token.ok, true);
  assert.equal(session.fill(ALIAS, token).ok, false);
  assert.deepEqual(emails(document), ['', '']);
});

test('rolls back only its unchanged values when input or change handlers replace data', () => {
  for (const [target, eventType, changed] of [['#email', 'input', '#email'], ['#email', 'change', '#confirmation'], ['#confirmation', 'input', '#confirmation']]) {
    const document = page(PAIR);
    document.querySelector(target).addEventListener(eventType, () => { document.querySelector(changed).value = 'page@example.com'; });
    const session = sessionFor(document);
    const token = session.scan();
    assert.equal(token.ok, true);
    assert.equal(session.fill(ALIAS, token).ok, false);
    assert.equal(document.querySelector(changed).value, 'page@example.com');
    assert.equal(document.querySelector(changed === '#email' ? '#confirmation' : '#email').value, '');
  }
});

test('rejects event-time DOM and constraint changes and reentrant token reuse', () => {
  for (const mutate of [(document) => { document.querySelector('#confirmation').readOnly = true; }, (document) => { document.querySelector('h1').textContent = 'Log in'; }, (document) => { document.querySelector('#confirmation').remove(); }, (document) => { document.querySelector('#confirmation').setCustomValidity('not accepted'); }]) {
    const document = page(PAIR);
    const confirmation = document.querySelector('#confirmation');
    const session = sessionFor(document);
    const token = session.scan();
    assert.equal(token.ok, true);
    document.querySelector('#email').addEventListener('input', () => {
      if (document.querySelector('#email').value !== ALIAS) return;
      assert.equal(session.fill(ALIAS, token).ok, false);
      mutate(document);
    });
    assert.equal(session.fill(ALIAS, token).ok, false);
    assert.equal(document.querySelector('#email').value, '');
    assert.equal(confirmation.value, '');
  }
});

test('rechecks registration authorization even when the DOM has not changed', () => {
  const document = page();
  let enabled = true;
  const session = createEmailSession({ document, inspectRegistration: (current) => enabled ? inspectDocument(current) : { ok: false } });
  const token = session.scan();
  assert.equal(token.ok, true);
  enabled = false;
  assert.equal(session.fill(ALIAS, token).ok, false);
  assert.equal(document.querySelector('#email').value, '');
});
