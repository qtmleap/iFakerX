// Pages for the tests of the heading rules, read by the modules or by the built content scripts.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { fillScanned, scanDocument } from '../../extension/src/analyzer.ts';
import { signupContext } from '../../extension/src/analyzer-signup.ts';
import { buildInlineScript } from '../../extension/build.ts';
import { buildHmeScripts } from '../../experimental/hme/build.ts';
import { nameReply } from './name-reply.js';

export const PROFILE = { kind: 'permission-scoped-https' };
const ORIGIN = 'https://signup.example.org';
export const ALIAS = 'fixture.alias@icloud.com';
export const FULL_NAME = '山田 太郎';
export const VALUES = { fullName: FULL_NAME, family: '山田', given: '太郎', username: 'taro-abc123', password: 'Zz9!Zz9!Zz9!Zz9!' };
export const HME = new vm.Script(buildHmeScripts({ profile: PROFILE }).inline);
export const STANDARD = new vm.Script(buildInlineScript({ profile: PROFILE }));
export const EMAIL = '<label>Email<input id=email type=email autocomplete=email></label>';

export function open(context, markup, { title, path }, options = {}) {
  const dom = new JSDOM(`<!doctype html><title>${title}</title>${markup}`, { url: `${options.origin ?? 'http://localhost:8770'}${path}`, ...options });
  context.after(() => dom.window.close());
  return dom;
}
export const detect = (context, markup, page) => signupContext(open(context, markup, page).window.document);
export function fillName(context, markup, page) {
  const { document } = open(context, markup, page).window;
  assert.equal(scanDocument(document).ok, true, markup);
  fillScanned(document, VALUES);
  return document.getElementById('name').value;
}

// What a scan of a form says that is all about someone else: nothing to fill, so nobody is asked.
export function refusal(context, markup, page) {
  const { document } = open(context, markup, page).window;
  const { ok, reason } = scanDocument(document);
  assert.equal(fillScanned(document, VALUES, { fillPassword: true }).ok, false, markup);
  assert.deepEqual([...document.querySelectorAll('input')].filter(input => input.value && !input.defaultValue).map(input => input.id), [], markup);
  return ok ? 'ok' : reason;
}

// Runs a built content script on the page, after `prepare` changed it, and reports what it wrote and asked.
export async function runBundle(context, script, markup, mode, page, fillPassword = false, prepare = () => {}) {
  const dom = open(context, markup, page, { origin: ORIGIN, runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  const box = { x: 0, y: 0, top: 0, left: 0, right: 120, bottom: 24, width: 120, height: 24 };
  window.HTMLElement.prototype.getClientRects = () => [box];
  window.HTMLElement.prototype.getBoundingClientRect = () => box;
  const event = { addListener() {}, removeListener() {} };
  const asked = [], confirmations = [];
  const connect = ({ name }) => {
    let deliver;
    return { onDisconnect: event, disconnect() {}, onMessage: { addListener: listener => { deliver = listener; }, removeListener() {} }, postMessage: message => {
      const base = { type: 'response', requestId: message.requestId, ok: true };
      const core = name === 'ifakerx-page-v4';
      if (!core) asked.push(message.type);
      const reply = core ? { ...base, protocol: 4, origin: ORIGIN, revision: 'r', documentEpoch: 'core',
        policy: { origin: ORIGIN, enabled: true, excluded: false, trigger: 'load', mode, autoApproved: mode === 'auto', nameStyle: 'any', fillPassword, fillTel: false },
        ...(message.type === 'name' ? nameReply(message) : {}) } :
        { ...base, protocol: 1, documentEpoch: 'hme', revision: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', policyRevision: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          catalogRevision: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', ...(message.type === 'selected-fill' ? { alias: ALIAS } : {}) };
      queueMicrotask(() => deliver(reply));
    } };
  };
  window.browser = { i18n: { getUILanguage: () => 'en' }, runtime: { id: 'unit', onMessage: event, getURL: name => `safari-web-extension://unit/${name}`, connect } };
  window.confirm = message => { confirmations.push(message); return true; };
  context.after(() => window.dispatchEvent(new window.Event('pagehide')));
  prepare(window);
  script.runInContext(dom.getInternalVMContext());
  for (let turn = 0; turn < 40; turn++) await new Promise(resolve => setImmediate(resolve));
  return { name: window.document.getElementById('name')?.value ?? '', username: window.document.getElementById('username')?.value ?? '', email: window.document.getElementById('email').value, filled: asked.includes('selected-fill'), confirmations };
}

export const UNTOUCHED = { name: '', username: '', email: '', filled: false, confirmations: [] };
// The standard build never writes an email, so there a username field shows whether it would have asked to fill the form.
export const withUsername = markup => markup.replace(EMAIL, `<input id=username autocomplete=username>${EMAIL}`);
export async function assertUntouched(context, markup, page) {
  for (const [name, script, fields] of [['standard', STANDARD, withUsername(markup)], ['hme', HME, markup]]) for (const mode of ['confirm', 'auto']) {
    assert.deepEqual(await runBundle(context, script, fields, mode, page), UNTOUCHED, `${name} ${mode} ${markup}`);
  }
}

export const REGISTRATION = { title: 'Create account', path: '/register' };
export const UNTITLED = { title: 'Acme', path: '/start' };
export const TITLE = '<h1>Create an account</h1>';
const NAME = '<input id=name autocomplete=name>';
const NEW = '<input id=password type=password autocomplete=new-password>';
export const form = (fields, title = '', attributes = '') => `<form ${attributes}>${title}${fields}<button>Next</button></form>`;
export const page = (...parts) => `<main>${parts.join('')}</main>`;

// A layout gets the fields of a form and returns the page. Every page is read by the modules and by both built scripts.
// `foreign` pages are registrations of someone else, `refused` ones none at all, and nothing is written on either.
export async function assertPages(context, kind, layouts, target = REGISTRATION) {
  for (const layout of layouts) {
    const markup = layout(NAME + EMAIL + NEW);
    if (kind === 'filled') {
      assert.equal(fillName(context, markup, target), FULL_NAME, layout(''));
      assert.equal((await runBundle(context, HME, layout(EMAIL), 'auto', target)).email, ALIAS, layout(''));
      assert.notEqual((await runBundle(context, STANDARD, withUsername(layout(EMAIL)), 'auto', target)).username, '', layout(''));
    } else {
      assert.equal(detect(context, markup, target).ok, kind === 'foreign', layout(''));
      if (kind === 'foreign') assert.equal(refusal(context, markup, target), 'nothing-to-fill', layout(''));
      await assertUntouched(context, layout(EMAIL), target);
    }
  }
}
