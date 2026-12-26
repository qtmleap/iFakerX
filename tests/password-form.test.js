import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

const source = process.env.IFAKERX_TEST_SOURCE || new URL('../', import.meta.url).pathname;
const analyzer = await import(pathToFileURL(path.join(source, 'extension/src/analyzer.ts')));
const { generateCandidate } = await import(pathToFileURL(path.join(source, 'extension/src/generator.ts')));
const defaults = { length: 32, digits: true, lowercase: true, uppercase: true, symbols: true };

function attempt(context, attributes = '', confirmationAttributes = '', passwordPolicy = defaults) {
  const dom = new JSDOM(`<form><h2>新規会員登録</h2><input id="username" autocomplete="username"><input id="password" type="password" autocomplete="new-password" ${attributes}><input id="confirmation" type="password" autocomplete="new-password" ${confirmationAttributes}><button type="submit">登録する</button></form>`, { url: 'http://localhost:8787/signup', pretendToBeVisual: true });
  context.after(() => dom.window.close());
  const document = dom.window.document;
  const inspection = analyzer.inspectDocument(document);
  assert.equal(inspection.ok, true);
  const original = JSON.stringify(passwordPolicy);
  const candidate = generateCandidate({ ...inspection.generationOptions, passwordPolicy });
  assert.equal(JSON.stringify(passwordPolicy), original);
  assert.equal(analyzer.scanDocument(document).ok, true);
  const report = analyzer.fillScanned(document, candidate, { fillPassword: true });
  assert.notEqual(document.querySelector('#username').value, '');
  return { candidate, report, password: document.querySelector('#password').value, confirmation: document.querySelector('#confirmation').value };
}

for (const [attributes, confirmation, expected] of [
  ['maxlength="20"', '', 20],
  ['minlength="40"', '', 40],
  ['minlength="10" maxlength="24"', 'maxlength="12"', 12],
  ['pattern="[A-Za-z0-9]{8,20}"', '', 20],
  ['pattern="[A-F0-9]{16}"', '', 16],
]) test(`adapts one password and its confirmation: ${attributes} ${confirmation}`, context => {
  const result = attempt(context, attributes, confirmation);
  assert.equal(result.password.length, expected);
  assert.equal(result.confirmation, result.password);
  if (attributes.includes('A-Za-z0-9')) assert.match(result.password, /^[A-Za-z0-9]+$/);
  if (attributes.includes('A-F0-9')) assert.match(result.password, /^[A-F0-9]+$/);
});

test('unknown constraints preserve configured length and character classes', context => {
  const policy = { ...defaults, length: 24, uppercase: false, symbols: false };
  const result = attempt(context, '', '', policy);
  assert.equal(result.password.length, 24);
  assert.match(result.password, /^[a-z0-9]+$/);
  assert.equal(result.confirmation, result.password);
});

test('passwordrules union includes characters from required and allowed clauses', context => {
  const result = attempt(context, 'passwordrules="allowed: digit; required: upper; maxlength: 16"');
  assert.equal(result.password.length, 16);
  assert.match(result.password, /^[A-Z0-9]+$/);
  assert.match(result.password, /[A-Z]/);
  assert.equal(result.confirmation, result.password);
});

for (const [attributes, confirmation] of [
  ['maxlength="6"', ''],
  ['minlength="140"', ''],
  ['minlength="20"', 'maxlength="12"'],
]) test(`impossible bounds skip passwords, not username: ${attributes} ${confirmation}`, context => {
  const result = attempt(context, attributes, confirmation);
  assert.equal(result.password, '');
  assert.equal(result.confirmation, '');
  assert.equal(result.report.skipped.filter(item => item.reason === 'incompatible').length, 2);
});

test('unknown regex uses configured generation and final validation may skip', context => {
  const result = attempt(context, 'pattern="(?:ab|cd){8}"');
  assert.equal(result.candidate.password.length, 32);
  assert.equal(result.password, '');
  assert.equal(result.confirmation, '');
});
