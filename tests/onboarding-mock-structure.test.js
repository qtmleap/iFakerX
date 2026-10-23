import test from 'node:test';
import assert from 'node:assert/strict';
import { js, boot } from './helpers/onboarding-mock.js';

test('HME mock option is explicitly experimental, OFF by default and does not contact iCloud', () => {
  const { byId, click } = boot();
  const toggle = byId('hmeToggle');
  assert.equal(byId('hmeBtn').textContent.trim(), '匿名メール');
  click(byId('hmeBtn'));
  assert.equal(byId('view-anonymous-email').hidden, false);
  assert.ok(toggle);
  assert.equal(toggle.getAttribute('aria-checked'), 'false');
  assert.match(toggle.textContent, /匿名メールアドレスを利用する/);
  click(toggle);
  assert.equal(toggle.getAttribute('aria-checked'), 'true');
  click(toggle);
  assert.equal(toggle.getAttribute('aria-checked'), 'false');
  click(byId('hmeBack'));
  assert.equal(byId('view-settings').hidden, false);
  assert.doesNotMatch(js, /fetch\(|setup\.icloud|hme\/generate/);
});

test('three setup steps have Back and Close and no input trial entry or fields', () => {
  const { document, byId, click, dot } = boot();
  assert.deepEqual([...document.querySelectorAll('.dot')].map(item => item.textContent.trim()), ['1 はじめに', '2 Safari', '3 許可']);
  assert.equal(byId('tabs').hidden, true);
  assert.equal(dot(0).getAttribute('aria-current'), 'step');
  assert.equal(byId('tryBtn'), null);
  assert.equal(byId('fillDialog'), null);
  assert.equal(document.querySelectorAll('.demo, .fields, [data-step="3"], [data-go="3"]').length, 0);
  assert.doesNotMatch(document.body.textContent, /入力を試す|オンにして試す|もう一度試す/);
  click(dot(2));
  for (const element of document.querySelectorAll('[data-step]')) assert.equal(element.hidden || element.hasAttribute('hidden'), element.dataset.step !== '2');
  click(byId('introBack'));
  assert.equal(document.querySelector('.copy[data-step="1"]').hidden, false);
  assert.equal(document.activeElement.tagName, 'H1');
  click(byId('introClose'));
  assert.equal(byId('view-home').hidden, false);
  assert.equal(byId('view-intro').hidden, true);
  assert.equal(byId('tabs').hidden, false);
});

test('Home reassurance follows the enabled state, never an incomplete setup', () => {
  const { byId, click, ready } = boot();
  assert.ok(byId('homePrivacyStatus'));
  assert.equal(byId('homePrivacyStatus').hidden, true);
  ready();
  assert.equal(byId('homeTitle').textContent, '有効');
  assert.equal(byId('homePrivacyStatus').hidden, false);
  assert.equal(byId('homePrivacyStatus').textContent, 'あなたのプライバシーは保護されています');
  click(byId('masterToggle'));
  assert.equal(byId('homeTitle').textContent, '無効');
  assert.equal(byId('homePrivacyStatus').hidden, true);
});

test('setup gates self-check and Safari permission, then finishes directly at Home', () => {
  const { byId, click, selfCheck } = boot();
  click(byId('nextBtn'));
  assert.equal(byId('nextBtn').disabled, true);
  selfCheck(true);
  click(byId('nextBtn'));
  assert.equal(byId('nextBtn').textContent, '完了');
  assert.equal(byId('nextBtn').disabled, true);
  click(byId('permBtn'));
  click(byId('permOk'));
  assert.equal(byId('masterToggle').getAttribute('aria-checked'), 'false');
  assert.equal(byId('nextBtn').disabled, false);
  click(byId('nextBtn'));
  assert.equal(byId('view-home').hidden, false);
  assert.equal(byId('homeTitle').textContent, '有効');
  assert.equal(byId('masterToggle').getAttribute('aria-checked'), 'true');
  assert.equal(byId('setupBtn').hidden, false);
  assert.equal(byId('homeActionbar').hidden, false);
  assert.equal(byId('siteState').textContent, '実行可');
});

test('Close does not activate even with complete setup gates', () => {
  const { byId, click, dot, selfCheck } = boot();
  click(dot(1));
  selfCheck(true);
  click(dot(2));
  click(byId('permBtn'));
  click(byId('permOk'));
  click(byId('introClose'));
  assert.equal(byId('masterToggle').getAttribute('aria-checked'), 'false');
  assert.equal(byId('homeTitle').textContent, '無効');
  assert.equal(byId('homeActionbar').hidden, false);
});

test('Home denies ON until setup and resumes at the first missing step', () => {
  const { document, byId, click, selfCheck } = boot();
  click(byId('introClose'));
  assert.equal(byId('homeTitle').textContent, '未設定');
  assert.equal(document.querySelectorAll('#reqList li').length, 2);
  click(byId('masterToggle'));
  assert.equal(byId('masterToggle').getAttribute('aria-checked'), 'false');
  assert.equal(byId('setupBtn').hidden, false);
  assert.equal(byId('homeActionbar').hidden, false);
  click(byId('setupBtn'));
  assert.equal(document.querySelector('.copy[data-step="1"]').hidden, false);
  selfCheck(true);
  click(byId('introClose'));
  click(byId('setupBtn'));
  assert.equal(document.querySelector('.copy[data-step="2"]').hidden, false);
});

test('Whitelist add/remove stays separate from permission and the global switch', () => {
  const { document, byId, click, tab, ready } = boot();
  ready();
  click(tab('sites'));
  assert.equal(document.querySelector('#view-sites h1').textContent, 'ホワイトリスト');
  assert.equal(document.querySelector('#view-sites .sub').textContent, '実行しないサイト');
  assert.equal(document.querySelectorAll('#view-sites .row').length, 1);
  click(byId('addExclBtn'));
  assert.equal(byId('siteState').textContent, '停止中');
  assert.equal(document.activeElement, byId('siteState'));
  assert.equal(byId('masterToggle').getAttribute('aria-checked'), 'true');
  assert.equal(byId('permState').textContent, '許可済み');
  click(tab('home'));
  assert.equal(byId('homeTitle').textContent, '有効');
  assert.match(byId('homeStatus').textContent, /demo.example.*停止/);
  click(tab('sites'));
  click(byId('removeExclBtn'));
  assert.equal(byId('siteState').textContent, '実行可');
  assert.match(byId('siteNote').textContent, /再読み込み/);
  assert.equal(byId('addExclBtn').hidden, false);
  assert.equal(byId('removeExclBtn').hidden, true);
});

test('removing an exclusion never grants Safari permission or turns the master on', () => {
  const { byId, click, tab } = boot();
  click(byId('introClose'));
  click(tab('sites'));
  click(byId('addExclBtn'));
  click(byId('removeExclBtn'));
  assert.equal(byId('permState').textContent, '未許可');
  assert.equal(byId('masterToggle').getAttribute('aria-checked'), 'false');
  click(tab('home'));
  assert.equal(byId('homeTitle').textContent, '未設定');
});

test('permission refusal and Escape retain focus and block completion', () => {
  const { document, byId, click, key, dot } = boot();
  click(dot(2));
  click(byId('permBtn'));
  assert.equal(byId('permDialog').hasAttribute('open'), true);
  click(byId('permCancel'));
  assert.equal(byId('permNote').textContent, '許可しませんでした。');
  assert.equal(document.activeElement, byId('permBtn'));
  assert.equal(byId('nextBtn').disabled, true);
  click(byId('permBtn'));
  key(byId('permDialog'), 'Escape');
  assert.equal(byId('permDialog').hasAttribute('open'), false);
  assert.equal(document.activeElement, byId('permBtn'));
});

test('deferred native close cannot open another dialog or replace its confirmed result', () => {
  const { window, byId, click, dot } = boot();
  let pending;
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); pending = this; };
  click(dot(2));
  click(byId('permBtn'));
  click(byId('permOk'));
  click(byId('permBtn'));
  assert.equal(byId('permDialog').hasAttribute('open'), false);
  pending.dispatchEvent(new window.Event('close'));
  assert.equal(byId('permState').textContent, '許可済み');
  assert.equal(byId('permNote').textContent, '');
});
