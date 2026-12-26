import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import * as analyzer from '../extension/src/analyzer.ts';
import { generateCandidate } from '../extension/src/generator.ts';
import { createInlineController } from '../extension/src/inline-controller.ts';
import { basePolicy, allowed, settle, features, open, deferred } from './helpers/page-controller.js';

const markup = '<form><input id=user autocomplete=username><input id=password type=password autocomplete=new-password maxlength=20><input id=confirm type=password autocomplete=new-password></form>';
const selected = { length: 32, digits: true, lowercase: true, uppercase: true, symbols: true };

test('manual generation applies common form limits before scan and fill', async context => {
  const policy = basePolicy({ fillPassword: true, passwordPolicy: selected });
  const page = await open(context, { html: markup,
    session: () => ({ authorize: async () => allowed(policy), requestAddress: async () => ({}), close() {} }),
    loadFeatures: () => features({ generateCandidate }) });
  const generated = await page.run('generate');
  assert.equal(generated.ok, true);
  assert.equal(generated.candidate.password.length, 20);
  assert.equal((await page.run('scan')).ok, true);
  assert.equal((await page.run('fill', { fillPassword: true })).ok, true);
  assert.equal(page.document.getElementById('password').value, generated.candidate.password);
  assert.equal(page.document.getElementById('confirm').value, generated.candidate.password);
  assert.equal(policy.passwordPolicy.length, 32);
});

test('manual generation rejects changed passwordrules during an address await', async context => {
  const gate = deferred();
  const policy = basePolicy({ fillPassword: true, passwordPolicy: selected });
  const page = await open(context, { html: markup,
    session: () => ({ authorize: async () => allowed(policy), requestAddress: () => gate.promise, close() {} }),
    loadFeatures: () => features({ generateCandidate }) });
  const pending = page.run('generate');
  await settle();
  page.document.getElementById('password').setAttribute('passwordrules', 'allowed: digit;');
  gate.resolve({});
  assert.equal((await pending).reason, 'stale');
  assert.equal(page.document.getElementById('user').value, '');
  assert.equal(page.document.getElementById('password').value, '');
});

for (const changed of [false, true]) test(`inline confirmation ${changed ? 'cancels a changed rule' : 'fills an adapted password pair'}`, async context => {
  const dom = new JSDOM(markup, { url: 'http://localhost:8769/signup', pretendToBeVisual: true });
  context.after(() => dom.window.close());
  for (const input of dom.window.document.querySelectorAll('input')) input.getBoundingClientRect = () => ({ left: 1, top: 1, right: 101, bottom: 31, width: 100, height: 30 });
  const policy = basePolicy({ trigger: 'load', fillPassword: true, passwordPolicy: selected });
  let generations = 0;
  let confirmations = 0;
  const controller = createInlineController({ document: dom.window.document, analyzer,
    generateCandidate: options => { generations++; return generateCandidate(options); },
    loadAddressCandidate: async () => ({}), readPolicy: async () => policy,
    confirmFill: () => {
      confirmations++;
      if (changed) dom.window.document.getElementById('password').setAttribute('passwordrules', 'allowed: digit;');
      return true;
    } });
  context.after(() => controller.destroy());
  await controller.start();
  await settle();
  assert.equal(generations, 1);
  assert.equal(confirmations, 1);
  const password = dom.window.document.getElementById('password').value;
  assert.equal(password.length, changed ? 0 : 20);
  assert.equal(dom.window.document.getElementById('confirm').value, password);
  assert.equal(dom.window.document.getElementById('user').value === '', changed);
});

test('a rule changed by another input handler cannot cause a partial password pair', context => {
  const dom = new JSDOM(markup, { url: 'http://localhost:8769/signup', pretendToBeVisual: true });
  context.after(() => dom.window.close());
  const document = dom.window.document;
  const inspection = analyzer.inspectDocument(document);
  const candidate = generateCandidate(inspection.generationOptions);
  document.getElementById('user').addEventListener('input', () => document.getElementById('confirm').setAttribute('passwordrules', 'allowed: digit;'));
  analyzer.scanDocument(document);
  const report = analyzer.fillScanned(document, candidate, { fillPassword: true });
  assert.equal(report.ok, false);
  assert.equal(document.getElementById('password').value, '');
  assert.equal(document.getElementById('confirm').value, '');
});
