import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const directory = new URL('../mock/ipad-layout/', import.meta.url);
const windows = [];
test.afterEach(() => { while (windows.length) windows.pop().close(); });

function boot() {
  const html = readFileSync(new URL('index.html', directory), 'utf8');
  const script = readFileSync(new URL('mock.js', directory), 'utf8');
  const style = readFileSync(new URL('style.css', directory), 'utf8');
  const dom = new JSDOM(html, { url: 'https://mock.invalid/ipad-mock/', runScripts: 'outside-only' });
  const { window } = dom;
  windows.push(window);
  const sideEffects = [];
  for (const name of ['fetch', 'XMLHttpRequest', 'open']) window[name] = () => { sideEffects.push(name); throw new Error(name); };
  for (const name of ['localStorage', 'sessionStorage', 'indexedDB']) {
    Object.defineProperty(window, name, { configurable: true, get() { sideEffects.push(name); throw new Error(name); } });
  }
  window.navigator.sendBeacon = () => { sideEffects.push('sendBeacon'); throw new Error('sendBeacon'); };
  window.ResizeObserver = class { observe() {} disconnect() {} };
  window.eval(script);
  const document = window.document;
  const byId = identifier => document.getElementById(identifier);
  const click = element => { assert.ok(element, 'Required control is missing'); element.click(); };
  const select = value => {
    byId('screenSelect').value = value;
    byId('screenSelect').dispatchEvent(new window.Event('change', { bubbles: true }));
  };
  const input = value => {
    byId('excludedOrigin').value = value;
    byId('excludedOrigin').dispatchEvent(new window.Event('input', { bubbles: true }));
  };
  return { window, document, byId, click, select, input, sideEffects, html, script, style };
}

test('Home has one layout with settings available and no app-scope confirmation', () => {
  const { document, byId, html, script } = boot();
  assert.equal(byId('screenSelect').value, 'home');
  assert.equal(byId('title').textContent, 'iFakerX');
  assert.equal(byId('primaryAction').textContent, '設定を開く');
  assert.equal(byId('secondaryAction').textContent, '');
  assert.equal(byId('secondaryAction').hidden, true);
  assert.equal(byId('status').textContent, '無効');
  assert.equal(document.querySelectorAll('#scopeDialog').length, 0);
  assert.doesNotMatch(html + script, /動作範囲|scopeConsent|scopeConfirmed|openScope/);
  assert.equal(document.querySelector('option[value="home-inactive"]'), null);
  assert.equal(document.querySelector('option[value="home-ready"]'), null);
});

test('Home header stays in a single centered column in both orientations', () => {
  const { document, byId, click, style } = boot();
  for (const orientation of ['portrait', 'landscape']) {
    click(document.querySelector(`button[data-orientation="${orientation}"]`));
    assert.equal(byId('content').dataset.layout, 'portrait');
    assert.equal(byId('content').dataset.align, 'center');
    assert.equal(byId('homeStatus').parentElement, byId('panel'));
    assert.equal(byId('homeStatus').nextElementSibling, byId('status'));
  }
  assert.match(style, /\[data-home=true\][^{]*\.copy\s*\{[^}]*text-align:\s*center/);
  assert.match(style, /max-width:\s*320px/);
});

test('Safari states remain independent of every app screen and action', () => {
  const { byId, window, select } = boot();
  const states = [['disabled', '無効', 'power'], ['enabled', '有効', 'check'], ['checking', '確認中', 'checking'], ['unknown', 'Safariの設定を確認', 'unknown'], ['failed', 'Safariの設定を確認', 'unknown']];
  for (const [state, text, glyph] of states) {
    byId('safariState').value = state;
    byId('safariState').dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(byId('status').textContent, text);
    assert.equal(byId('homeStatus').dataset.glyph, glyph);
    select('whitelist');
    assert.equal(byId('homeStatus').hidden, true);
    select('home');
    assert.equal(byId('status').textContent, text);
  }
});

test('Home reassurance appears only while Safari reports enabled', () => {
  const { byId, window, select } = boot();
  for (const state of ['enabled', 'disabled', 'checking', 'unknown', 'failed', 'enabled']) {
    byId('safariState').value = state;
    byId('safariState').dispatchEvent(new window.Event('change', { bubbles: true }));
    const message = byId('homePrivacyStatus');
    assert.ok(message);
    assert.equal(message.hidden, state !== 'enabled');
    assert.equal(message.textContent, state === 'enabled' ? 'あなたのプライバシーは保護されています' : '');
    assert.equal(byId('status').nextElementSibling, message);
    if (state === 'enabled') assert.equal(byId('status').textContent, '有効');
    select('whitelist');
    assert.equal(message.hidden, true);
    select('home');
    assert.equal(message.hidden, state !== 'enabled');
  }
});

test('whitelist is addable immediately and its explanation is outside the list', () => {
  const { byId, select, style } = boot();
  select('whitelist');
  assert.equal(byId('addExcludedAction').hidden, false);
  assert.equal(byId('addExcludedAction').disabled, false);
  assert.equal(byId('whitelistContent').hidden, false);
  assert.equal(byId('excludedFooter').textContent, 'これらのサイトではiFakerXは動作しません。');
  assert.equal(byId('excludedList').contains(byId('excludedFooter')), false);
  assert.match(style, /\.whitelist-content\s*\{[^}]*max-width:\s*640px/);
});

test('mock and native exclusion footer use the same Japanese copy', () => {
  const { byId } = boot();
  const native = readFileSync(new URL('../release/host/ja.lproj/Localizable.strings', import.meta.url), 'utf8');
  const match = native.match(/^"excluded-description" = ("[^"]*");$/m);
  assert.equal(byId('excludedFooter').textContent, JSON.parse(match[1]));
});

test('whitelist accepts HTTPS sites, normalizes their origin, and supports removal', () => {
  const { byId, select, click, input, document } = boot();
  select('whitelist');
  click(byId('addExcludedAction'));
  assert.equal(byId('excludedSave').disabled, true);
  input('http://example.org');
  assert.equal(byId('excludedSave').disabled, true);
  input('https://user:password@example.org');
  assert.equal(byId('excludedSave').disabled, true);
  input('https://Example.org:443/path');
  assert.equal(byId('excludedSave').disabled, false);
  click(byId('excludedSave'));
  assert.equal(byId('excludedDialog').open, false);
  assert.match(byId('excludedList').textContent, /https:\/\/example\.org/);
  click(document.querySelector('#excludedList button'));
  assert.equal(document.querySelectorAll('#excludedList button').length, 0);
});

test('duplicate whitelist entries are refused and cancelled edits do not add a site', () => {
  const { byId, select, click, input, document } = boot();
  select('whitelist');
  click(byId('addExcludedAction'));
  input('https://example.org');
  click(byId('excludedSave'));
  click(byId('addExcludedAction'));
  input('https://example.org/again');
  assert.equal(byId('excludedSave').disabled, true);
  click(byId('excludedCancel'));
  assert.equal(document.querySelectorAll('#excludedList button').length, 1);
});

test('guide has no scope-confirmation step and returns directly to Home', () => {
  const { byId, select, click } = boot();
  select('intro');
  assert.equal(byId('closeAction').hidden, true);
  click(byId('primaryAction'));
  assert.equal(byId('steps').children.length, 3);
  click(byId('secondaryAction'));
  assert.equal(byId('screenSelect').value, 'permission');
  assert.equal(byId('steps').children.length, 0);
  assert.equal(byId('title').textContent, 'すべてのサイトで有効');
  assert.equal(byId('lead').textContent, '使わないサイトはホワイトリストに追加。');
  click(byId('primaryAction'));
  assert.equal(byId('screenSelect').value, 'home');
  assert.equal(byId('status').textContent, '無効');
});

test('guide replay is a dismissible sheet and Escape returns focus to Home', () => {
  const { byId, click, document, window } = boot();
  click(byId('guideAction'));
  assert.equal(byId('prototype').dataset.presentation, 'sheet');
  assert.equal(byId('closeAction').hidden, false);
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(byId('screenSelect').value, 'home');
  assert.equal(document.activeElement, byId('guideAction'));
});

test('dialogs trap focus, make the background inert, and close without side effects', () => {
  const { document, byId, click, select, window } = boot();
  for (const [screen, opener, first, last] of [['home', 'primaryAction', 'settingsClose', 'settingsClose'], ['whitelist', 'addExcludedAction', 'excludedOrigin', 'excludedCancel']]) {
    select(screen);
    click(byId(opener));
    assert.equal(byId('viewer').inert, true);
    assert.equal(byId('panel').inert, true);
    assert.equal(document.activeElement, byId(first));
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
    assert.equal(document.activeElement, byId(last));
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(byId('viewer').inert, false);
    assert.equal(byId('panel').inert, false);
    assert.equal(document.activeElement, byId(opener));
  }
});

test('orientation switches keep the selected screen and actual canvas dimensions', () => {
  const { document, byId, click, select } = boot();
  select('whitelist');
  click(document.querySelector('button[data-orientation="landscape"]'));
  assert.equal(byId('screenSelect').value, 'whitelist');
  assert.equal(byId('device').style.width, '1366px');
  assert.equal(byId('device').style.height, '1024px');
  click(document.querySelector('button[data-orientation="portrait"]'));
  assert.equal(byId('device').style.width, '1024px');
  assert.equal(byId('device').style.height, '1366px');
});

test('previous native captures stay distinct from the interactive mock', () => {
  const { document, byId, click, select } = boot();
  click(document.querySelector('button[data-version="current"]'));
  assert.equal(byId('prototype').hidden, true);
  assert.equal(byId('referenceImage').hidden, false);
  assert.match(byId('referenceImage').getAttribute('src'), /04-home-inactive\.png$/);
  select('whitelist');
  assert.match(byId('referenceImage').getAttribute('src'), /10-excluded-empty\.png$/);
});

test('preview stays local-only and never changes Safari permissions or storage', () => {
  const { byId, click, select, sideEffects, window, html } = boot();
  for (const screen of ['intro', 'setup', 'permission', 'home', 'whitelist']) select(screen);
  select('home');
  click(byId('primaryAction'));
  click(byId('settingsClose'));
  assert.deepEqual(sideEffects, []);
  assert.equal(window.location.href, 'https://mock.invalid/ipad-mock/');
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /form-action 'none'/);
});
