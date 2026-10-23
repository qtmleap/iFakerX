import test from 'node:test';
import assert from 'node:assert/strict';
import { html, js, css, boot } from './helpers/onboarding-mock.js';

test('phone Home keeps Open Settings outside scrolling content with 24px above tabs', () => {
  const { window, document, byId, ready } = boot();
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
  ready();
  assert.equal(byId('homeActionbar').hidden, false);
  assert.equal(byId('setupBtn').hidden, false);
  assert.equal(byId('setupBtn').textContent, '設定を開く');
  assert.equal(byId('homeActionbar').closest('.content'), null);
  assert.equal(window.getComputedStyle(byId('homeActionbar')).paddingBottom, '24px');
});

test('Open Settings after setup shows instructions without turning iFakerX on', () => {
  const { document, byId, click, ready } = boot();
  ready();
  click(byId('masterToggle'));
  assert.equal(byId('masterToggle').getAttribute('aria-checked'), 'false');
  click(byId('setupBtn'));
  assert.equal(document.querySelector('.copy[data-step="1"]').hidden, false);
  click(byId('nextBtn'));
  click(byId('nextBtn'));
  assert.equal(byId('view-home').hidden, false);
  assert.equal(byId('masterToggle').getAttribute('aria-checked'), 'false');
});

test('completed mock home has no guide action and keeps replay in Settings', () => {
  const { byId, click, dot, tab, ready } = boot();
  ready();
  assert.equal(byId('view-home').querySelector('#guideBtn'), null);
  assert.equal(byId('guideBtn').closest('.view').id, 'view-settings');
  click(tab('settings'));
  click(byId('guideBtn'));
  assert.equal(byId('view-intro').hidden, false);
  assert.equal(byId('introClose').hidden, false);
  click(byId('introClose'));
  assert.equal(byId('view-settings').hidden, false);
  click(byId('guideBtn'));
  click(dot(2));
  click(byId('nextBtn'));
  assert.equal(byId('view-settings').hidden, false);
});

test('permission revocation and self-check revocation turn the master off', () => {
  for (const target of ['perm', 'self']) {
    const { byId, click, tab, dot, selfCheck, ready } = boot();
    ready();
    click(tab('settings'));
    click(byId('guideBtn'));
    if (target === 'perm') { click(dot(2)); click(byId('revokeBtn')); }
    else { click(dot(1)); selfCheck(false); }
    click(byId('introClose'));
    assert.equal(byId('homeTitle').textContent, '未設定');
    assert.equal(byId('masterToggle').getAttribute('aria-checked'), 'false');
    assert.equal(byId('homeActionbar').hidden, false);
  }
});

test('held activation keys are ignored while ordinary Tab does not activate controls', () => {
  const { byId, click, key, ready } = boot();
  ready();
  assert.equal(key(byId('masterToggle'), 'Enter', true).defaultPrevented, true);
  assert.equal(key(byId('themeBtn'), ' ', true).defaultPrevented, true);
  assert.equal(key(byId('masterToggle'), 'Tab').defaultPrevented, false);
  click(byId('masterToggle'));
  assert.equal(byId('masterToggle').getAttribute('aria-checked'), 'false');
});

test('Settings preserve safe defaults and the OS theme, and theme selection works', () => {
  for (const dark of [false, true]) {
    const { document, byId, click, tab } = boot({ dark });
    assert.equal(document.documentElement.dataset.theme, dark ? 'dark' : 'light');
    click(byId('introClose'));
    click(tab('settings'));
    assert.ok(byId('behaviorBtn'), 'Settings must contain the behavior destination');
    click(byId('behaviorBtn'));
    assert.equal(byId('view-behavior').hidden, false);
    assert.equal(document.querySelector('#view-behavior .row-btn').id, 'defaultsBtn');
    click(byId('defaultsBtn'));
    assert.equal(byId('defaultTrigger').value, 'load');
    assert.equal(byId('defaultMode').value, 'confirm');
    assert.equal(byId('defaultName').value, 'any');
    assert.equal(byId('defaultPassword').checked, false);
    assert.equal(byId('defaultPhone').checked, false);
    click(byId('themeBtn'));
    assert.equal(document.documentElement.dataset.theme, dark ? 'light' : 'dark');
    assert.equal(byId('themeBtn').getAttribute('aria-pressed'), String(!dark));
  }
});

test('default behavior mock immediately retains changes without a Save button', () => {
  const { window, byId, click } = boot();
  assert.ok(byId('behaviorBtn'), 'Settings must contain the behavior destination');
  click(byId('behaviorBtn'));
  click(byId('defaultsBtn'));
  byId('defaultTrigger').value = 'focus';
  byId('defaultName').value = 'neutral';
  byId('defaultPassword').checked = true;
  byId('defaultPhone').checked = true;
  for (const identifier of ['defaultTrigger', 'defaultName', 'defaultPassword', 'defaultPhone']) byId(identifier).dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.equal(byId('defaultsSave'), null);
  click(byId('defaultsBack'));
  assert.equal(byId('view-behavior').hidden, false);
  click(byId('defaultsBtn'));
  assert.equal(byId('defaultTrigger').value, 'focus');
  assert.equal(byId('defaultName').value, 'neutral');
  assert.equal(byId('defaultPassword').checked, true);
  assert.equal(byId('defaultPhone').checked, true);
  assert.equal(byId('defaultMode').querySelector('option[value="manual"]'), null);
  byId('defaultTrigger').value = 'load';
  byId('defaultTrigger').dispatchEvent(new window.Event('change', { bubbles: true }));
  click(byId('defaultsBack'));
  click(byId('defaultsBtn'));
  assert.equal(byId('defaultTrigger').value, 'load');
  byId('defaultMode').value = 'auto';
  byId('defaultMode').dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.equal(byId('autoDialog').open, true);
  assert.equal(byId('defaultMode').value, 'confirm');
  click(byId('autoCancel'));
  assert.equal(byId('defaultMode').value, 'confirm');
  byId('defaultMode').value = 'auto';
  byId('defaultMode').dispatchEvent(new window.Event('change', { bubbles: true }));
  click(byId('autoOk'));
  assert.equal(byId('defaultMode').value, 'auto');
  click(byId('defaultsBack'));
  click(byId('defaultsBtn'));
  assert.equal(byId('defaultMode').value, 'auto');
});

test('password mock starts at32 and preserves at least one class', () => {
  const { window, byId, click } = boot();
  click(byId('behaviorBtn'));
  click(byId('defaultsBtn'));
  assert.equal(byId('defaultLength').value, '32');
  for (const identifier of ['defaultDigits', 'defaultLowercase', 'defaultUppercase']) {
    byId(identifier).checked = false;
    byId(identifier).dispatchEvent(new window.Event('change', { bubbles: true }));
  }
  assert.equal(byId('defaultSymbols').disabled, true);
  byId('defaultLength').value = '40';
  byId('defaultLength').dispatchEvent(new window.Event('change', { bubbles: true }));
  click(byId('defaultsBack'));
  click(byId('defaultsBtn'));
  assert.equal(byId('defaultLength').value, '40');
  assert.equal(byId('defaultDigits').checked, false);
  assert.equal(byId('defaultSymbols').checked, true);
});

test('About/privacy retain Settings selection and return focus on Close and Escape', () => {
  const { document, byId, click, key, tab } = boot();
  click(byId('introClose'));
  click(tab('settings'));
  click(byId('aboutBtn'));
  assert.equal(byId('view-about').hidden, false);
  assert.equal(tab('settings').getAttribute('aria-current'), 'page');
  assert.match(byId('view-about').textContent, /0.1.0 Beta/);
  assert.match(byId('view-about').textContent, /不必要な個人情報は、提供しない。/);
  assert.match(byId('view-about').textContent, /ランダムなダミー情報.*前提を変えることを目指します。/);
  click(byId('privacyBtn'));
  click(byId('privacyClose'));
  assert.equal(document.activeElement, byId('privacyBtn'));
  click(byId('privacyBtn'));
  key(byId('privacyDialog'), 'Escape');
  assert.equal(byId('privacyDialog').hasAttribute('open'), false);
  click(byId('aboutBack'));
  assert.equal(byId('view-settings').hidden, false);
});

test('Guide preserves setup and exclusions; Reset clears state but preserves theme', () => {
  const { byId, click, tab, ready } = boot();
  ready();
  click(tab('sites'));
  click(byId('addExclBtn'));
  click(tab('settings'));
  click(byId('guideBtn'));
  assert.equal(byId('selfReport').checked, true);
  click(byId('introClose'));
  assert.equal(byId('masterToggle').getAttribute('aria-checked'), 'true');
  assert.equal(byId('siteState').textContent, '停止中');
  click(tab('settings'));
  click(byId('themeBtn'));
  const pressed = byId('themeBtn').getAttribute('aria-pressed');
  click(byId('resetBtn'));
  assert.equal(byId('view-intro').hidden, false);
  assert.equal(byId('selfReport').checked, false);
  assert.equal(byId('permState').textContent, '未許可');
  assert.equal(byId('siteState').textContent, '実行可');
  assert.equal(byId('siteNote').textContent, '');
  assert.equal(byId('masterToggle').getAttribute('aria-checked'), 'false');
  assert.equal(byId('themeBtn').getAttribute('aria-pressed'), pressed);
});

test('CSP and static source forbid exfiltration and storage', async () => {
  const { document } = await boot();
  assert.equal(document.querySelector('meta[http-equiv="Content-Security-Policy"]').content, `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'`);
  for (const element of document.querySelectorAll('*')) {
    for (const attribute of element.attributes) {
      assert.ok(!attribute.name.startsWith('on'), attribute.name);
      assert.notEqual(attribute.name, 'style');
    }
  }
  assert.equal(document.querySelectorAll('form, iframe, input[type=password], input[type=tel]').length, 0);
  assert.deepEqual([...document.querySelectorAll('script')].map((item) => item.getAttribute('src')), ['mock.js']);
  assert.ok(!html.includes('xmlns'));
  assert.ok(!/https?:\/\//.test(html.replaceAll('https://demo.example', '')));
  for (const source of [html, css, js]) {
    assert.ok(!source.includes('data:'));
    assert.ok(!source.includes('url('));
  }
  assert.ok(!css.includes('http') && !js.includes('http'));
  for (const banned of ['fetch', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'localStorage', 'sessionStorage', 'indexedDB', 'cookie', 'location', 'history', 'navigator']) {
    assert.ok(!js.includes(banned), banned);
  }
  assert.ok(!js.includes('//') && !js.includes('/*'));
  assert.ok(js.split('\n').length < 300);
});

test('copy stays short and only one MOCK badge exists', async () => {
  const { document } = await boot();
  for (const view of document.querySelectorAll('.view')) {
    assert.ok([...view.textContent].filter((char) => char.trim()).length <= 360, view.id);
  }
  for (const element of document.querySelectorAll('h1, h2, p, small, summary, dt, dd, button, b, span, dialog li')) {
    const limit = element.matches('#view-about .about-description, #autoDialog p') ? 120 : 24;
    assert.ok(element.textContent.trim().length <= limit, element.textContent);
  }
  assert.equal(document.querySelectorAll('.badge').length, 1);
  assert.equal(document.querySelector('.badge').textContent, 'MOCK');
  assert.ok(document.querySelector('.badge').getAttribute('aria-label'));
  for (const banned of ['AdGuard', 'Premium', 'VPN', '利用規約']) assert.ok(!html.includes(banned), banned);
  assert.ok([...document.querySelectorAll('img')].every((img) => img.getAttribute('src') === '../../release/assets/icon-128.png'));
});

test('layout is full screen, safe-area aware and scrollable', () => {
  for (const rule of ['max-width:430px', 'height:100vh', 'height:100dvh', 'env(safe-area-inset-top)', 'env(safe-area-inset-bottom)', 'min-height:0', 'overflow-y:auto', 'min-height:44px', 'font-size:16px', 'prefers-reduced-motion']) {
    assert.ok(css.includes(rule), rule);
  }
  assert.ok(!css.includes('AdGuard'));
});
