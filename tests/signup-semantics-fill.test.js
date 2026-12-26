import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectDocument, scanDocument, fillScanned } from '../extension/src/analyzer.ts';
import { generateCandidate } from '../extension/src/generator.ts';
import { VALUES, USER_HINT, PASSWORD_HINT, IDENTITY, PASSWORD, CONFIRM, REGISTER, SIGNUP, withPage, utmeMarkup } from './helpers/signup-semantics.js';

test('visible card autocomplete vetoes only its own form for explicit and inferred passwords', () => {
  for (const autocomplete of ['cc-number', 'cc-name', 'cc-csc', 'section-card billing cc-exp']) {
    for (const passwordMarkup of [PASSWORD, PASSWORD.replace('<input', '<input autocomplete=new-password')]) {
      for (const disabled of ['', 'disabled']) withPage((doc) => {
        assert.equal(scanDocument(doc).ok, false, `${autocomplete}: ${passwordMarkup}: ${disabled}`);
      }, SIGNUP.replace(PASSWORD, `${passwordMarkup}<input autocomplete="${autocomplete}" ${disabled}>`));
    }
  }
  withPage((doc) => assert.equal(scanDocument(doc).ok, true), `${SIGNUP}<form><input autocomplete=cc-number><button>Pay now</button></form>`);
  withPage((doc) => assert.equal(scanDocument(doc).ok, true), SIGNUP.replace(PASSWORD, `${PASSWORD}<input autocomplete=cc-number hidden>`));
});

test('registration navigation and headings associated with another form are not borrowed', () => {
  const cases = [
    `<nav><h2>Sign Up</h2></nav><form>${IDENTITY}${PASSWORD}${REGISTER}</form>`,
    `<div><h2>Sign Up</h2><form><input type=email></form><form>${IDENTITY}${PASSWORD}${REGISTER}</form></div>`,
    `<div><h2>Sign up with social account</h2><form><button>GitHub</button></form><form>${IDENTITY}${PASSWORD}${REGISTER}</form></div>`,
    `<form><h2>Account details</h2>${IDENTITY}${PASSWORD}${REGISTER}</form>`,
    `<form><h2>Sign Up</h2>${IDENTITY}${PASSWORD}<button>Save</button></form>`,
    `<form><h2>Sign Up</h2>${PASSWORD}${REGISTER}</form>`,
  ];
  for (const html of cases) withPage((doc) => assert.equal(scanDocument(doc).ok, false, html), html);
});

test('explicit and semantic candidate union is ambiguous while hidden forms do not count', () => {
  const explicit = '<form id=explicit><input type=password autocomplete=new-password></form>';
  withPage((doc) => assert.equal(scanDocument(doc).reason, 'ambiguous-forms'), explicit + SIGNUP);
  withPage((doc) => assert.equal(scanDocument(doc).ok, true), explicit.replace('<form', '<form hidden') + SIGNUP);
});

test('unannotated password groups require one input or an identifiable confirmation pair', () => {
  const cases = [
    { markup: PASSWORD, roles: ['username', 'newPassword'] },
    { markup: PASSWORD + CONFIRM, roles: ['username', 'newPassword', 'confirmPassword'] },
    { markup: PASSWORD + '<input type=password>', roles: ['username'] },
    { markup: PASSWORD + CONFIRM + '<input type=password>', roles: ['username'] },
    { markup: PASSWORD + CONFIRM.replace('<input', '<input hidden'), roles: ['username'] },
    { markup: PASSWORD + CONFIRM.replace('<input', '<input disabled'), roles: ['username'] },
    { markup: PASSWORD + CONFIRM.replace('<input', '<input value=keep'), roles: ['username'] },
    { markup: PASSWORD.replace('<input', '<input autocomplete=new-password') + CONFIRM, roles: ['username', 'newPassword'] },
  ];
  for (const scenario of cases) withPage((doc) => {
    assert.deepEqual(scanDocument(doc).fields.map((entry) => entry.role), scenario.roles, scenario.markup);
    assert.equal(fillScanned(doc, VALUES, { fillPassword: true }).ok, true);
    const confirmation = doc.querySelector('#confirmation');
    if (confirmation && !scenario.roles.includes('confirmPassword')) assert.equal(confirmation.value, scenario.markup.includes('value=keep') ? 'keep' : '');
  }, `<form><h2>Sign Up</h2>${IDENTITY}${scenario.markup}${REGISTER}</form>`);
});

test('inferred password pair validates both constraints before writing either', () => {
  withPage((doc) => {
    assert.equal(scanDocument(doc).ok, true);
    const result = fillScanned(doc, VALUES, { fillPassword: true });
    assert.equal(result.ok, true);
    assert.equal(doc.querySelector('#password').value, '');
    assert.equal(doc.querySelector('#confirmation').value, '');
    assert.equal(result.skipped.filter((entry) => entry.reason === 'incompatible').length, 2);
  }, `<form><h2>Sign Up</h2>${IDENTITY}${PASSWORD}${CONFIRM.replace('<input', '<input maxlength=10')}${REGISTER}</form>`);
});

test('semantic context mutations invalidate scans before any write', () => {
  const mutations = [
    (doc) => { doc.querySelector('#heading').textContent = 'Log In'; },
    (doc) => { doc.querySelector('#register').textContent = 'Log In'; },
    (doc) => { doc.title = 'Reset password'; },
    (doc) => { doc.querySelector('#email').type = 'hidden'; },
    (doc) => { doc.body.insertAdjacentHTML('beforeend', '<form><input type=password autocomplete=new-password></form>'); },
  ];
  for (const mutate of mutations) withPage((doc) => {
    assert.equal(scanDocument(doc).ok, true);
    mutate(doc);
    assert.equal(fillScanned(doc, VALUES, { fillPassword: true }).reason, 'stale');
    assert.equal(doc.querySelector('#username').value, '');
    assert.equal(doc.querySelector('#password').value, '');
  });
});

test('semantic context is revalidated after each synchronous input callback', () => {
  const mutations = [
    (doc) => { doc.querySelector('#heading').textContent = 'Reset password'; },
    (doc) => { doc.querySelector('#register').textContent = 'Pay now'; },
    (doc) => { doc.body.insertAdjacentHTML('beforeend', '<form><input type=password autocomplete=new-password></form>'); },
    (doc) => { doc.querySelector('#confirmation').setAttribute('hidden', ''); },
    (doc) => { doc.querySelector('#confirmation').maxLength = 10; },
  ];
  for (const mutate of mutations) withPage((doc) => {
    assert.equal(scanDocument(doc).ok, true);
    doc.querySelector('#username').addEventListener('input', () => mutate(doc));
    const result = fillScanned(doc, VALUES, { fillPassword: true });
    assert.equal(result.reason, 'stale');
    assert.deepEqual(result.filled.map((entry) => entry.role), ['username']);
    assert.equal(doc.querySelector('#password').value, '');
    assert.equal(doc.querySelector('#confirmation').value, '');
  }, SIGNUP.replace(PASSWORD, PASSWORD + CONFIRM));
});

for (const provenance of ['inferred', 'explicit']) test(`the complete ${provenance} password plan is writable immediately before its first password write`, () => {
  const mutations = [
    { name: 'prefilled confirmation', apply: (doc) => { doc.querySelector('#confirmation').value = 'page-supplied'; }, remaining: 'page-supplied' },
    { name: 'disabled confirmation', apply: (doc) => { doc.querySelector('#confirmation').disabled = true; }, remaining: '' },
    { name: 'readonly confirmation', apply: (doc) => { doc.querySelector('#confirmation').readOnly = true; }, remaining: '' },
    { name: 'hidden confirmation', apply: (doc) => { doc.querySelector('#confirmation').hidden = true; }, remaining: '' },
    { name: 'removed confirmation', apply: (doc) => { doc.querySelector('#confirmation').remove(); } },
    { name: 'additional password', apply: (doc) => { doc.querySelector('form').insertAdjacentHTML('beforeend', '<input type=password>'); }, remaining: '' },
    { name: 'incompatible confirmation', apply: (doc) => { doc.querySelector('#confirmation').maxLength = 10; }, remaining: '' },
  ];
  let passwordMarkup = PASSWORD + CONFIRM;
  if (provenance === 'explicit') passwordMarkup = passwordMarkup.replaceAll('<input', '<input autocomplete=new-password');
  for (const mutation of mutations) withPage((doc) => {
    assert.equal(scanDocument(doc).ok, true);
    doc.querySelector('#username').addEventListener('input', () => mutation.apply(doc));
    const outcome = fillScanned(doc, VALUES, { fillPassword: true });
    assert.equal(outcome.reason, 'stale', `${provenance}: ${mutation.name}`);
    assert.deepEqual(outcome.filled.map((entry) => entry.role), ['username'], `${provenance}: ${mutation.name}`);
    assert.equal(doc.querySelector('#password').value, '', `${provenance}: ${mutation.name}`);
    if (mutation.remaining !== undefined) assert.equal(doc.querySelector('#confirmation').value, mutation.remaining, `${provenance}: ${mutation.name}`);
  }, SIGNUP.replace(PASSWORD, passwordMarkup));
});

test('field-local hints reject incompatible manual candidates without changing them', () => {
  withPage((doc) => {
    const candidate = { ...VALUES, username: 'taro-abc123', password: 'Aa2!Bb3!Cc4!Dd5!Ee6!' };
    assert.equal(scanDocument(doc).ok, true);
    const result = fillScanned(doc, candidate, { fillPassword: true });
    assert.equal(result.ok, true);
    assert.equal(result.filled.length, 0);
    assert.equal(result.skipped.filter((entry) => entry.reason === 'incompatible').length, 3);
    assert.equal(candidate.username, 'taro-abc123');
    assert.equal(doc.querySelector('#username').value, '');
    assert.equal(doc.querySelector('#password').value, '');
  }, utmeMarkup(), '', '/sign_up');
});

test('hidden nonadjacent script and multi-control hints do not authorize generation options', () => {
  const cases = [
    utmeMarkup().replace('<p id=user-hint>', '<p hidden id=user-hint>').replace('<p id=password-hint>', '<p hidden id=password-hint>'),
    utmeMarkup().replace('<p id=user-hint>', '<span>other text</span><p id=user-hint>').replace('<p id=password-hint>', '<span>other text</span><p id=password-hint>'),
    utmeMarkup().replace('<p id=user-hint>', '<script type=text/plain id=user-hint>').replace('</p>', '</script>').replace('<p id=password-hint>', '<style id=password-hint>').replace(`${PASSWORD_HINT}</p>`, `${PASSWORD_HINT}</style>`),
    utmeMarkup().replace('<input id=username', '<input type=text><input id=username').replace('<input id=password ', '<input type=text><input id=password '),
  ];
  for (const html of cases) withPage((doc) => {
    const result = inspectDocument(doc);
    assert.equal(result.ok, true);
    assert.deepEqual(result.generationOptions, {}, html);
  }, html, '', '/sign_up');
});

test('hint text and constraints participate in the semantic key and write guard', () => {
  for (const duringFill of [false, true]) withPage((doc) => {
    const before = inspectDocument(doc).formEvidenceKey;
    assert.equal(scanDocument(doc).ok, true);
    const mutate = () => { doc.querySelector('#password-hint').textContent = PASSWORD_HINT.replace('20', '12'); };
    if (duringFill) doc.querySelector('#username').addEventListener('input', mutate); else mutate();
    const result = fillScanned(doc, VALUES, { fillPassword: true });
    assert.equal(result.reason, 'stale');
    assert.notEqual(inspectDocument(doc).formEvidenceKey, before);
    assert.equal(doc.querySelector('#password').value, '');
  }, utmeMarkup(), '', '/sign_up');
});

test('confirmation-only recognized hints constrain the shared generated password independently of primary hints', () => {
  const confirmationHint = '確認のためもう一度入力してください（貼り付けはできません）';
  withPage((doc) => {
    const analysis = inspectDocument(doc);
    assert.equal(Object.hasOwn(analysis.generationOptions, 'passwordStyle'), false);
    const candidate = generateCandidate(analysis.generationOptions);
    assert.equal(candidate.password.length, 20);
    scanDocument(doc);
    const outcome = fillScanned(doc, candidate, { fillPassword: true });
    assert.equal(outcome.ok, true);
    assert.equal(outcome.skipped.filter((entry) => entry.reason === 'incompatible').length, 0);
    assert.equal(doc.querySelector('#password').value, candidate.password);
    assert.equal(doc.querySelector('#confirmation').value, candidate.password);
    assert.notEqual(doc.querySelector('#username').value, '');
  }, utmeMarkup(USER_HINT, '').replace(confirmationHint, PASSWORD_HINT), '', '/sign_up');
  for (const primaryHint of ['', PASSWORD_HINT]) withPage((doc) => {
    const analysis = inspectDocument(doc);
    const candidate = generateCandidate(analysis.generationOptions);
    assert.equal(candidate.password.length, 12);
    scanDocument(doc);
    const outcome = fillScanned(doc, candidate, { fillPassword: true });
    assert.equal(outcome.ok, true);
    assert.equal(outcome.skipped.filter((entry) => entry.reason === 'incompatible').length, 0);
    assert.equal(doc.querySelector('#password').value, candidate.password);
    assert.equal(doc.querySelector('#confirmation').value, candidate.password);
  }, utmeMarkup(USER_HINT, primaryHint).replace(confirmationHint, PASSWORD_HINT.replace('20', '12')), '', '/sign_up');
});

test('confirmation-only hint mutation invalidates preview and each subsequent write', () => {
  const html = utmeMarkup(USER_HINT, '').replace('確認のためもう一度入力してください（貼り付けはできません）', PASSWORD_HINT);
  for (const duringFill of [false, true]) withPage((doc) => {
    const before = inspectDocument(doc).formEvidenceKey;
    assert.equal(scanDocument(doc).ok, true);
    const mutate = () => { doc.querySelector('#confirmation-hint').textContent = PASSWORD_HINT.replace('20', '12'); };
    if (duringFill) doc.querySelector('#username').addEventListener('input', mutate); else mutate();
    const outcome = fillScanned(doc, VALUES, { fillPassword: true });
    assert.equal(outcome.reason, 'stale');
    assert.deepEqual((outcome.filled || []).map((entry) => entry.role), duringFill ? ['username'] : []);
    assert.notEqual(inspectDocument(doc).formEvidenceKey, before);
    assert.equal(doc.querySelector('#password').value, '');
    assert.equal(doc.querySelector('#confirmation').value, '');
  }, html, '', '/sign_up');
});

test('a recognized hint maximum constrains generation before confirmation', () => {
  withPage((doc) => {
    const analysis = inspectDocument(doc);
    assert.equal(analysis.ok, true);
    assert.equal(analysis.generationOptions.usernameSeparator, '_');
    assert.equal(analysis.generationOptions.passwordConstraints.maximum, 12);
    const candidate = generateCandidate(analysis.generationOptions);
    assert.equal(candidate.password.length, 12);
    scanDocument(doc);
    assert.equal(fillScanned(doc, candidate, { fillPassword: true }).ok, true);
    assert.equal(doc.querySelector('#password').value, candidate.password);
    assert.equal(doc.querySelector('#confirmation').value, candidate.password);
  }, utmeMarkup(USER_HINT, PASSWORD_HINT.replace('20', '12')), '', '/sign_up');
});

test('generator options only change the username separator and never weaken the password', () => {
  for (let attempt = 0; attempt < 30; attempt++) {
    const candidate = generateCandidate({ usernameSeparator: '_', passwordStyle: 'alphanumeric' });
    assert.match(candidate.username, /^[a-z]+_[a-z0-9]{6}$/);
    assert.equal(candidate.password.length, 32);
    assert.match(candidate.password, /[^A-Za-z0-9]/);
    const fallback = generateCandidate({ usernameSeparator: '.', passwordStyle: 'short' });
    assert.match(fallback.username, /^[a-z]+-[a-z0-9]{6}$/);
    assert.equal(fallback.password.length, 32);
    assert.match(fallback.password, /[^A-Za-z0-9]/);
  }
});
