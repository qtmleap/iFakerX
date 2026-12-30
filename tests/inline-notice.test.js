// What a page says about a fill that was refused, incomplete or interrupted.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { confirmMessageFor, noticeForFill, noticeMessageFor } from '../extension/src/inline-support.ts';
import { showNotice } from '../extension/src/page-notice.ts';
import { fixture, loadClock, MARKUP, POLICY, settle, VALUES } from './helpers/standard-confirm.js';
import { recordNotices } from './helpers/notices.js';

const catalog = code => JSON.parse(fs.readFileSync(new URL(`../extension/_locales/${code}/messages.json`, import.meta.url), 'utf8'));
const PARTIAL = noticeMessageFor('partial', 'ja'), UNFILLED = noticeMessageFor('unfilled', 'ja');
const POSTAL = MARKUP.replace('</form>', '<input id="postal" autocomplete="postal-code"></form>');

async function fill(options, touched = '#family') {
  const run = fixture(options), notices = recordNotices(run.dom.window);
  await run.controller.start();
  await run.touch(touched);
  return { run, notices };
}

test('the bundled wording is the one of the catalogs, names the app and carries no placeholder', () => {
  for (const code of ['en', 'ja']) {
    const messages = catalog(code);
    const bundled = { confirm_fill: confirmMessageFor(code), inline_notice_partial: noticeMessageFor('partial', code), inline_notice_unfilled: noticeMessageFor('unfilled', code) };
    for (const [key, text] of Object.entries(bundled)) {
      assert.equal(messages[key].message, text, `${code}: ${key}`);
      assert.match(text, /^iFakerX[:：]/);
      assert.doesNotMatch(text, /\$/);
    }
  }
  assert.equal(noticeMessageFor('partial', 'fr-FR'), noticeMessageFor('partial', 'en'));
});

test('a complete fill, a declined question and settings that leave fields out stay silent', async () => {
  for (const options of [{}, { confirm: () => false }, { policy: { fillPassword: true } }, { policy: { mode: 'auto', autoApproved: true } }]) {
    const { run, notices } = await fill(options);
    assert.equal(run.counts.confirm <= 1, true);
    assert.deepEqual(notices.roots, [], JSON.stringify(options));
  }
  assert.equal(noticeForFill({ ok: true, filled: [], skipped: [] }), null);
});

test('refused, stale, partial and failing fills are each reported once', async () => {
  const field = { role: 'family', target: 'input#family', label: '' }, skipped = [{ reason: 'rejected', target: 'input#given', label: '' }];
  for (const [name, result, expected] of [
    ['stale', { ok: false, reason: 'stale' }, UNFILLED], ['no scan', { ok: false, reason: 'no-scan' }, UNFILLED],
    ['stopped midway', { ok: false, reason: 'stale', filled: [field], skipped }, PARTIAL], ['undone', { ok: false, reason: 'stale', filled: [], skipped }, UNFILLED],
    ['some rejected', { ok: true, filled: [field], skipped }, PARTIAL], ['all rejected', { ok: true, filled: [], skipped }, UNFILLED]]) {
    const { notices } = await fill({ fill: () => result });
    assert.deepEqual(notices.shown, [expected], name);
  }
  assert.deepEqual((await fill({ fill: () => { throw new Error('failed'); } })).notices.shown, [PARTIAL], 'an exception may leave some fields filled');
});

test('a real page that rejects one value, or an address that cannot be loaded, is a partial fill', async () => {
  const failed = await fill({ markup: POSTAL, address: () => Promise.reject(new Error('unavailable')) });
  assert.equal(failed.run.document.querySelector('#family').value, VALUES.family);
  assert.deepEqual(failed.notices.shown, [PARTIAL]);

  const run = fixture(), notices = recordNotices(run.dom.window), given = run.document.querySelector('#given');
  given.addEventListener('input', () => { given.value = ''; });
  await run.controller.start(); await run.touch();
  assert.deepEqual([run.document.querySelector('#family').value, given.value, notices.shown], [VALUES.family, '', [PARTIAL]]);
});

test('an approved fill that is refused before writing says so, one the user interrupts does not', async () => {
  const denied = await fill({ readPolicy: current => current.counts.confirm ? Promise.reject(new Error('denied')) : Promise.resolve(POLICY) });
  assert.deepEqual([denied.run.counts.fill, denied.notices.shown], [0, [UNFILLED]]);
  const changed = await fill({ confirm: current => { current.document.querySelector('#given').remove(); return true; } });
  assert.deepEqual([changed.run.counts.fill, changed.notices.shown], [0, [UNFILLED]]);
  const typed = await fill({ confirm: current => {
    void Promise.resolve().then(() => current.document.querySelector('#given').dispatchEvent(current.event('input')));
    return true;
  } });
  assert.deepEqual([typed.run.counts.fill, typed.notices.shown], [0, []]);
});

test('data that cannot be prepared is reported only while the attempt is current', async () => {
  const unprepared = noticeMessageFor('unprepared', 'ja');
  const failed = await fill({ generate: () => Promise.reject(new Error('Private detail')) });
  assert.deepEqual([failed.run.counts.confirm, failed.run.counts.fill, failed.notices.shown], [0, 0, [unprepared]]);
  for (const interrupt of ['input', 'settings', 'hidden', 'route']) {
    const { run, notices } = await fill({ generate: async current => {
      if (interrupt === 'input') current.document.querySelector('#given').dispatchEvent(current.event('input'));
      if (interrupt === 'settings') current.notifySettings();
      if (interrupt === 'hidden') await current.visibility('hidden');
      if (interrupt === 'route') current.dom.window.history.pushState({}, '', '/other');
      throw new Error('late');
    } });
    assert.deepEqual([run.counts.fill, notices.shown], [0, []], interrupt);
  }
});

test('a notice is closed to the page, blocks nothing, exposes no value and changes no form', async () => {
  const run = fixture({ markup: POSTAL, address: () => Promise.reject(new Error('unavailable')) }), notices = recordNotices(run.dom.window);
  await run.controller.start(); await run.touch();
  const [{ host, mode, root }] = notices.roots, focused = run.document.activeElement;
  assert.equal(mode, 'closed');
  assert.equal(host.shadowRoot, null);
  assert.deepEqual([host.textContent, host.parentElement, host.closest('form')], ['', run.document.documentElement, null]);
  assert.equal(host.style.getPropertyValue('pointer-events'), 'none');
  assert.equal(host.style.getPropertyPriority('pointer-events'), 'important');
  assert.deepEqual([root.firstElementChild.getAttribute('role'), root.firstElementChild.lang], ['alert', 'ja']);
  assert.equal(root.querySelector('input,button,a,[tabindex]'), null);
  for (const value of Object.values(VALUES)) assert.equal(root.innerHTML.includes(value) || host.outerHTML.includes(value), false);
  assert.equal(focused.id, 'family');
  assert.equal(run.counts.submit, 0);
});

test('notices leave by themselves or with the page, and stack while both are current', async () => {
  const run = fixture(), clock = loadClock(run), notices = recordNotices(run.dom.window), { document, window } = { document: run.document, window: run.dom.window };
  const children = document.documentElement.childElementCount;
  showNotice(document, 'first', 'en');
  await clock.advance(5000);
  showNotice(document, '<b>second</b>', 'en');
  assert.deepEqual([notices.roots.length, notices.shown], [1, ['first', '<b>second</b>']]);
  assert.equal(notices.roots[0].root.querySelector('b'), null, 'wording is never parsed');
  await clock.advance(3000);
  assert.deepEqual(notices.shown, ['<b>second</b>']);
  await clock.advance(5000);
  assert.deepEqual([notices.shown, document.documentElement.childElementCount, clock.pending], [[], children, 0]);
  showNotice(document, 'third', 'en');
  window.dispatchEvent(new window.Event('pagehide'));
  assert.deepEqual([notices.shown, document.documentElement.childElementCount, clock.pending], [[], children, 0]);
});

test('a text that is still shown stays longer instead of being stacked again', async () => {
  const run = fixture(), clock = loadClock(run), notices = recordNotices(run.dom.window), { document } = run;
  showNotice(document, 'same', 'en');
  showNotice(document, 'other', 'en');
  await clock.advance(5000);
  showNotice(document, 'same', 'en');
  assert.deepEqual([notices.shown, clock.pending], [['same', 'other'], 2]);
  await clock.advance(3000);
  assert.deepEqual(notices.shown, ['same']);
  await clock.advance(4999);
  assert.deepEqual(notices.shown, ['same']);
  await clock.advance(1);
  assert.deepEqual([notices.shown, clock.pending], [[], 0]);
  showNotice(document, 'same', 'en');
  assert.deepEqual(notices.shown, ['same'], 'a text that has left is shown anew');
});

test('a hidden, detached or hostile document gets no notice and raises nothing', async () => {
  const run = fixture({ hidden: true }), notices = recordNotices(run.dom.window);
  showNotice(run.document, 'hidden', 'en');
  assert.deepEqual(notices.roots, []);
  showNotice(new JSDOM('').window.document.implementation.createHTMLDocument(), 'detached', 'en');
  const hostile = fixture();
  hostile.dom.window.Element.prototype.attachShadow = () => { throw new Error('no shadow'); };
  showNotice(hostile.document, 'hostile', 'en');
  await settle();
});
