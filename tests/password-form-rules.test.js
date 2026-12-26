import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { generateCandidate } from '../extension/src/generator.ts';
import { inspectDocument, scanDocument, fillScanned } from '../extension/src/analyzer.ts';
import { parsePasswordPattern } from '../extension/src/password-pattern.ts';
import { parsePasswordRules } from '../extension/src/password-rules.ts';

const policy = { length: 32, digits: true, lowercase: true, uppercase: true, symbols: true };

function generate(context, attributes, custom = policy) {
  const dom = new JSDOM('<form><input id=user autocomplete=username><input id=password type=password autocomplete=new-password><input id=confirm type=password autocomplete=new-password></form>', { url: 'http://localhost:8787/signup', pretendToBeVisual: true });
  context.after(() => dom.window.close());
  for (const [key, value] of Object.entries(attributes)) dom.window.document.getElementById('password').setAttribute(key, value);
  const inspected = inspectDocument(dom.window.document);
  assert.equal(inspected.ok, true);
  const candidate = generateCandidate({ ...inspected.generationOptions, passwordPolicy: custom });
  assert.equal(scanDocument(dom.window.document).ok, true);
  const report = fillScanned(dom.window.document, candidate, { fillPassword: true });
  return { candidate, report, document: dom.window.document, value: dom.window.document.getElementById('password').value };
}

for (const pattern of ['^(?=.*[A-Z])(?=.*[a-z])(?=.*\\d)[A-Za-z\\d]{10,18}$', '(?=.{12,18}$)[A-Za-z0-9]+']) {
  test(`safe lookahead/length pattern: ${pattern}`, context => {
    const result = generate(context, { pattern });
    assert.equal(result.value.length, 18);
    assert.match(result.value, /[A-Z]/);
    assert.match(result.value, /[a-z]/);
    assert.match(result.value, /[0-9]/);
    assert.equal(result.document.getElementById('confirm').value, result.value);
  });
}

test('required form characters can supply a disabled class without changing the policy', context => {
  const selected = { ...policy, digits: false, uppercase: false, symbols: false };
  const result = generate(context, { passwordrules: 'required: upper; allowed: lower; maxlength: 20' }, selected);
  assert.equal(result.value.length, 20);
  assert.match(result.value, /^[A-Za-z]+$/);
  assert.match(result.value, /[A-Z]/);
  assert.deepEqual(selected, { ...policy, digits: false, uppercase: false, symbols: false });
});

test('one required union does not require both of its classes', context => {
  const result = generate(context, { passwordrules: 'required: upper, digit; allowed: lower; maxlength: 16' });
  assert.equal(result.value.length, 16);
  assert.match(result.value, /[A-Z0-9]/);
  assert.deepEqual(parsePasswordRules('required: upper, digit;').required.length, 1);
});

test('custom ASCII preserves case, delimiters, and characters outside the normal alphabet', context => {
  const result = generate(context, { passwordrules: 'allowed: [aA;,:()01]; required: [(]; maxlength: 20;' });
  assert.equal(result.value.length, 20);
  assert.match(result.value, /^[aA;,:()01]+$/);
  assert.ok(result.value.includes('('));
});

test('Unicode permission accepts the default ASCII subset', context => {
  const result = generate(context, { passwordrules: 'allowed: unicode; maxlength: 20' });
  assert.equal(result.value.length, 20);
});

test('max-consecutive is checked in generation and at the write boundary', context => {
  const result = generate(context, { passwordrules: 'allowed: upper, lower, digit; max-consecutive: 1; maxlength: 20' });
  assert.equal(result.value.length, 20);
  for (let index = 1; index < result.value.length; index++) assert.notEqual(result.value[index], result.value[index - 1]);
  const rejected = generate(context, { passwordrules: 'max-consecutive: 0' });
  assert.equal(rejected.value, '');
  assert.equal(rejected.report.skipped.filter(item => item.reason === 'incompatible').length, 2);
});

for (const rules of ['allowed: made-up', 'max-consecutive: nope', 'allowed: [unterminated', 'minlength: 1;'.repeat(200)]) {
  test(`unsupported passwordrules skip only the password pair: ${rules.slice(0, 30)}`, context => {
    const result = generate(context, { passwordrules: rules });
    assert.equal(result.value, '');
    assert.notEqual(result.document.getElementById('user').value, '');
    assert.equal(result.report.skipped.filter(item => item.reason === 'incompatible').length, 2);
  });
}

test('unrecognized patterns are not interpreted by generation', () => {
  for (const pattern of ['(a+)+$', '(ab|cd){8}', '[a-z&&[^ab]]+', '(?<=a)[A-Z]+', '[A-Z]'.repeat(100), '[A-Z]{9999999}']) assert.equal(parsePasswordPattern(pattern), null);
});

test('no common usable selected characters or a deterministic alphabet skips passwords', context => {
  const selected = { ...policy, digits: false, lowercase: false, uppercase: false };
  for (const [attributes, chosen] of [[{ pattern: '[A-Za-z0-9]{16}' }, selected], [{ pattern: '[x]{32}' }, policy]]) {
    const result = generate(context, attributes, chosen);
    assert.equal(result.value, '');
    assert.equal(result.candidate.password, null);
    assert.equal(result.report.skipped.filter(item => item.reason === 'incompatible').length, 2);
  }
});

test('nonempty passwords are never reused as generation constraints or overwritten', context => {
  const result = generate(context, {});
  result.document.getElementById('password').value = 'existing';
  const inspected = inspectDocument(result.document);
  assert.equal(inspected.ok, false);
  assert.equal(result.document.getElementById('password').value, 'existing');
});

test('crypto generation varies while satisfying the same policy', context => {
  const generated = new Set();
  for (let index = 0; index < 12; index++) generated.add(generate(context, { pattern: '[a-z0-9]{16}' }).value);
  assert.equal(generated.size, 12);
});

test('permissive rules keep the existing default alphabets, while explicit narrow sets remain usable', () => {
  const crypto = { getRandomValues: buffer => { buffer.fill(0); return buffer; } };
  const password = generateCandidate({ crypto, passwordConstraints: parsePasswordRules('maxlength: 20') }).password;
  assert.equal(password.length, 20);
  assert.doesNotMatch(password, /[IOl01 ]/);
});

test('broad required groups do not widen the curated alphabet to whitespace', () => {
  const crypto = { getRandomValues: buffer => { buffer.fill(13); return buffer; } };
  const password = generateCandidate({ crypto, passwordConstraints: parsePasswordRules('required: special; minlength: 12') }).password;
  assert.equal(password.length, 32);
  assert.match(password, /^[!#$%&*+\-=?@^_]+$/);
});

test('narrow max-consecutive rules are satisfied constructively without lucky retries', () => {
  const crypto = { getRandomValues: buffer => { buffer.fill(0); return buffer; } };
  const chosen = { ...policy, lowercase: false, uppercase: false, symbols: false };
  for (const allowed of ['digit', '[23]']) {
    const constraints = parsePasswordRules(`allowed: ${allowed}; max-consecutive: 1; minlength: 32`);
    const password = generateCandidate({ crypto, passwordPolicy: chosen, passwordConstraints: constraints }).password;
    assert.equal(typeof password, 'string');
    assert.equal(password.length, 32);
    for (let index = 1; index < password.length; index++) assert.notEqual(password[index], password[index - 1]);
  }
});

test('a non-anchored length lookahead does not invent a maximum', () => {
  assert.equal(parsePasswordPattern('(?=.{8,12})[A-Za-z0-9]+').maximum, null);
});
