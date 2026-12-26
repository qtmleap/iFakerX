import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { catalogs } from './fixtures/locales.js';

const launcher = await import('../release/options.ts').catch(() => ({}));

function page(context, { language = 'en', blocked = false } = {}) {
  assert.equal(typeof launcher.initializeAppLauncher, 'function');
  const dom = new JSDOM(fs.readFileSync(new URL('../release/options.html', import.meta.url), 'utf8'), {
    url: 'safari-web-extension://unit/options.html?destination=https://example.org',
  });
  context.after(() => dom.window.close());
  const opened = [];
  const messages = [];
  const browser = {
    i18n: { getUILanguage: () => language, getMessage: key => catalogs[language][key]?.message || '' },
    runtime: { sendMessage: message => { messages.push(message); throw Error('No settings access is needed'); } },
  };
  const input = { document: dom.window.document, browser, openApp: url => {
    opened.push(url);
    if (blocked) throw Error('OS requires a tap');
  } };
  launcher.initializeAppLauncher(input);
  return { document: dom.window.document, opened, messages, input };
}

for (const language of ['en', 'ja']) {
  test(`production extension only launches native Settings, without a web settings UI (${language})`, context => {
    const view = page(context, { language });
    assert.deepEqual(view.opened, ['jp.qleap.ifakerx://settings']);
    const link = view.document.querySelector('#open-app-settings');
    assert.equal(link.href, 'jp.qleap.ifakerx://settings');
    assert.equal(link.textContent, language === 'ja' ? 'iFakerXを開く' : 'Open iFakerX');
    assert.equal(view.document.documentElement.lang, language);
    assert.equal(view.document.querySelectorAll('form, input, select, textarea, ul, section').length, 0);
    assert.equal(view.document.querySelector('main').children.length, 1);
    launcher.initializeAppLauncher(view.input);
    for (const event of ['pageshow', 'visibilitychange', 'focus']) view.document.defaultView.dispatchEvent(new view.document.defaultView.Event(event));
    assert.equal(view.opened.length, 1);
    assert.deepEqual(view.messages, []);
  });
}

test('blocked automatic launch leaves the fixed tappable link and never retries on initialization', context => {
  const view = page(context, { blocked: true });
  const link = view.document.querySelector('#open-app-settings');
  assert.equal(link.hidden, false);
  assert.equal(link.href, 'jp.qleap.ifakerx://settings');
  launcher.initializeAppLauncher(view.input);
  assert.deepEqual(view.opened, ['jp.qleap.ifakerx://settings']);
  assert.deepEqual(view.messages, []);
});
