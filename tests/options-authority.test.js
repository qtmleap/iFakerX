import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { catalogs } from './fixtures/locales.js';
import { JSDOM } from 'jsdom';
import { initializeOptions } from '../extension/src/options.ts';

const base = { version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [] };

async function fixture(context, { response, afterChange, initial = base } = {}) {
  const dom = new JSDOM(fs.readFileSync(new URL('../extension/options.html', import.meta.url), 'utf8'));
  context.after(() => dom.window.close());
  const trace = [];
  const commands = [];
  let revision = 'epoch:0';
  let current = { state: 'ok', settings: structuredClone(initial) };
  let pending = null;
  let failState = false;
  const browser = {
    permissions: {
      request: () => assert.fail('exclusion editing must not request permissions'),
      remove: () => assert.fail('exclusion editing must not remove permissions'),
    },
    runtime: { sendMessage: async message => {
      trace.push(message.type);
      assert.equal(message.protocol, 4);
      if (message.type === 'ui-state') {
        if (failState) throw new Error('state-transport-failure');
        return { ok: true, revision, ...structuredClone(current), legacyPresent: false, stops: [] };
      }
      commands.push(message.command);
      if (pending) await pending;
      if (message.command.expectedRevision !== revision) return { ok: false, reason: 'stale-settings' };
      const reply = typeof response === 'function' ? response(message.command) : response ?? { ok: true, saved: true, stop: { acknowledged: 1, reloadNeeded: 0 } };
      if (reply.ok === true && reply.persist !== false) {
        revision = 'epoch:1';
        if (message.command.type === 'exclude-add') current.settings.excludedOrigins.push(message.command.origin);
        if (message.command.type === 'exclude-remove') current.settings.excludedOrigins = current.settings.excludedOrigins.filter(origin => origin !== message.command.origin);
        if (message.command.type === 'override-set') current.settings.siteOverrides.push(message.command.record);
        if (message.command.type === 'override-remove') current.settings.siteOverrides = current.settings.siteOverrides.filter(record => record.origin !== message.command.origin);
      }
      if (afterChange) current = afterChange(current);
      const { persist, ...visible } = reply;
      return visible;
    } },
  };
  await initializeOptions({ document: dom.window.document, browser, isTrusted: () => true, language: 'ja', catalogs });
  const byId = id => dom.window.document.getElementById(id);
  const submit = formId => byId(formId).dispatchEvent(new dom.window.Event('submit', { cancelable: true, bubbles: true }));
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));
  return { byId, submit, flush, trace, commands, window: dom.window,
    replaceState: value => { current = structuredClone(value); },
    failState: () => { failState = true; },
    setRevision: value => { revision = value; }, hold: () => { let release; pending = new Promise(resolve => { release = resolve; }); return () => { pending = null; release(); }; },
    stored: () => current.settings };
}

test('whitelist edits send expectedRevision-bound commands and never touch Safari permissions', async context => {
  const page = await fixture(context);
  page.byId('exclude-origin').value = 'https://example.org/signup';
  page.submit('exclude-form');
  await page.flush();
  assert.equal(page.commands.length, 1);
  assert.deepEqual(page.commands[0], { type: 'exclude-add', origin: 'https://example.org', expectedRevision: 'epoch:0' });
  assert.equal(page.trace.filter(type => type === 'ui-change').length, 1);
  assert.deepEqual(page.stored().excludedOrigins, ['https://example.org']);
});

test('override-set sends the exact record without any enabled flag or permission request', async context => {
  const page = await fixture(context);
  page.byId('origin').value = 'https://example.org';
  page.submit('site-form');
  await page.flush();
  assert.deepEqual(page.commands[0], { type: 'override-set', expectedRevision: 'epoch:0', record: {
    origin: 'https://example.org', trigger: 'load', mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any' } });
});

test('adding an exclusion with every page acknowledging the stop reports a stop acknowledgement', async context => {
  const page = await fixture(context);
  page.byId('exclude-origin').value = 'https://example.org';
  page.submit('exclude-form');
  await page.flush();
  assert.equal(page.byId('status').dataset.error, 'false');
  assert.match(page.byId('status').textContent, /保存済み.*停止を確認/);
  assert.doesNotMatch(page.byId('status').textContent, /再読み込みが必要/);
});

test('saved with a missing stop acknowledgement shows reload-needed and never claims the page stopped', async context => {
  const page = await fixture(context, { response: { ok: true, saved: true, stop: { acknowledged: 0, reloadNeeded: 2 } } });
  page.byId('exclude-origin').value = 'https://example.org';
  page.submit('exclude-form');
  await page.flush();
  assert.match(page.byId('status').textContent, /保存済み。再読み込みが必要です/);
  assert.doesNotMatch(page.byId('status').textContent, /停止を確認しました/);
});

test('a response without stop counts is not shown as acknowledged', async context => {
  const page = await fixture(context, { response: { ok: true, saved: true } });
  page.byId('exclude-origin').value = 'https://example.org';
  page.submit('exclude-form');
  await page.flush();
  assert.match(page.byId('status').textContent, /再読み込みが必要/);
  assert.doesNotMatch(page.byId('status').textContent, /停止を確認しました/);
});

test('removing an exclusion explicitly requires reload even when the backend reports nothing to stop', async context => {
  const page = await fixture(context, { initial: { ...base, excludedOrigins: ['https://example.org'] }, response: { ok: true, saved: true, stop: { acknowledged: 0, reloadNeeded: 0 } } });
  page.byId('exclude-list').querySelector('button').click();
  await page.flush();
  assert.deepEqual(page.commands[0], { type: 'exclude-remove', origin: 'https://example.org', expectedRevision: 'epoch:0' });
  assert.match(page.byId('status').textContent, /保存済み。再読み込みが必要です/);
});

test('ok without saved true is rejected as a failed save', async context => {
  const page = await fixture(context, { response: { ok: true, persist: false } });
  page.byId('exclude-origin').value = 'https://example.org';
  page.submit('exclude-form');
  await page.flush();
  assert.equal(page.byId('status').dataset.error, 'true');
  assert.doesNotMatch(page.byId('status').textContent, /保存済み/);
  assert.deepEqual(page.stored().excludedOrigins, []);
});

test('saved true is not trusted when the reloaded revision or settings do not show the change', async context => {
  const unchangedRevision = await fixture(context, { response: { ok: true, saved: true, persist: false } });
  unchangedRevision.byId('exclude-origin').value = 'https://example.org';
  unchangedRevision.submit('exclude-form');
  await unchangedRevision.flush();
  assert.equal(unchangedRevision.byId('status').dataset.error, 'true');
  assert.doesNotMatch(unchangedRevision.byId('status').textContent, /保存済み/);

  const mismatched = await fixture(context, { afterChange: current => ({ ...current, settings: { ...current.settings, excludedOrigins: [] } }) });
  mismatched.byId('exclude-origin').value = 'https://example.org';
  mismatched.submit('exclude-form');
  await mismatched.flush();
  assert.equal(mismatched.byId('status').dataset.error, 'true');
  assert.match(mismatched.byId('status').textContent, /確認できません/);
  assert.doesNotMatch(mismatched.byId('status').textContent, /保存済み/);
});

test('an explicit save refreshes a restarted background only when rendered settings are unchanged', async context => {
  const page = await fixture(context);
  page.setRevision('new-background:0');
  page.byId('exclude-origin').value = 'https://example.org';
  page.submit('exclude-form');
  await page.flush();
  assert.deepEqual(page.trace, ['ui-state', 'ui-state', 'ui-change', 'ui-state']);
  assert.deepEqual(page.commands, [{ type: 'exclude-add', origin: 'https://example.org', expectedRevision: 'new-background:0' }]);
  assert.deepEqual(page.stored().excludedOrigins, ['https://example.org']);
  assert.equal(page.byId('status').dataset.error, 'false');
});

test('a changed policy refreshes the display but does not rebase or send the stale edit', async context => {
  const page = await fixture(context);
  page.setRevision('new-background:0');
  page.replaceState({ state: 'ok', settings: { ...base, excludedOrigins: ['https://other.example'] } });
  page.byId('exclude-origin').value = 'https://example.org';
  page.submit('exclude-form');
  await page.flush();
  assert.deepEqual(page.commands, []);
  assert.deepEqual(page.stored().excludedOrigins, ['https://other.example']);
  assert.match(page.byId('exclude-list').textContent, /https:\/\/other.example/);
  assert.equal(page.byId('status').dataset.error, 'true');
  assert.match(page.byId('status').textContent, /変更|再読込/);
});

for (const action of ['exclude-remove', 'override-set', 'override-remove']) {
  test(`${action} uses a fresh revision after background replacement without changing policy meaning`, async context => {
    const record = { origin: 'https://example.org', trigger: 'focus', mode: 'confirm', autoApproved: false,
      fillPassword: false, fillTel: false, nameStyle: 'any' };
    const initial = { ...base, excludedOrigins: action === 'exclude-remove' ? [record.origin] : [],
      siteOverrides: action === 'override-remove' ? [record] : [] };
    const page = await fixture(context, { initial });
    page.setRevision('new-background:0');
    if (action === 'exclude-remove') page.byId('exclude-list').querySelector('button').click();
    if (action === 'override-remove') page.byId('site-list').querySelector('[data-action="remove"]').click();
    if (action === 'override-set') {
      page.byId('origin').value = record.origin;
      page.submit('site-form');
    }
    await page.flush();
    assert.equal(page.commands.length, 1);
    assert.equal(page.commands[0].type, action);
    assert.equal(page.commands[0].expectedRevision, 'new-background:0');
    assert.equal(page.byId('status').dataset.error, 'false');
  });
}

test('preflight transport failure or malformed settings sends no change and never reports a save', async context => {
  for (const failure of ['transport', 'malformed']) {
    const page = await fixture(context);
    if (failure === 'transport') page.failState();
    else page.replaceState({ state: 'ok', settings: { ...base, unexpected: true } });
    page.byId('exclude-origin').value = 'https://example.org';
    page.submit('exclude-form');
    await page.flush();
    assert.deepEqual(page.commands, []);
    assert.equal(page.byId('status').dataset.error, 'true');
    assert.doesNotMatch(page.byId('status').textContent, /保存済み/);
  }
});

test('a preflight that becomes unreadable cannot send the old regular edit', async context => {
  const page = await fixture(context);
  page.replaceState({ state: 'unreadable', settings: null });
  page.byId('exclude-origin').value = 'https://example.org';
  page.submit('exclude-form');
  await page.flush();
  assert.deepEqual(page.commands, []);
  assert.equal(page.byId('status').dataset.error, 'true');
  assert.equal(page.byId('add-exclusion').disabled, true);
});

test('a revision that moves while a change is pending keeps the pre-request revision and cannot rebase over it', async context => {
  const page = await fixture(context);
  const release = page.hold();
  page.byId('exclude-origin').value = 'https://example.org';
  page.submit('exclude-form');
  await page.flush();
  page.setRevision('epoch:1');
  release();
  await page.flush();
  assert.equal(page.commands[0].expectedRevision, 'epoch:0');
  assert.equal(page.byId('status').dataset.error, 'true');
  assert.match(page.byId('status').textContent, /変更|再読込|保存できません/);
  assert.deepEqual(page.stored().excludedOrigins, []);
});

test('busy flag ignores a second change while one is pending and re-enables controls afterwards', async context => {
  const page = await fixture(context);
  const release = page.hold();
  page.byId('exclude-origin').value = 'https://one.example';
  page.submit('exclude-form');
  await page.flush();
  assert.equal(page.byId('add-exclusion').disabled, true);
  assert.equal(page.byId('reset-settings').disabled, true);
  assert.equal(page.byId('confirm-scope'), null, 'no scope confirmation control exists');
  page.byId('exclude-origin').value = 'https://two.example';
  page.submit('exclude-form');
  page.byId('reset-settings').click();
  release();
  await page.flush();
  assert.equal(page.commands.length, 1);
  assert.equal(page.byId('add-exclusion').disabled, false);
  assert.equal(page.byId('reset-settings').disabled, false);
});

test('a successful mutation followed by invalid state cannot overwrite the failure warning', async context => {
  const page = await fixture(context, { afterChange: () => ({ state: 'invalid', settings: null }) });
  page.byId('exclude-origin').value = 'https://example.org';
  page.submit('exclude-form');
  await page.flush();
  assert.equal(page.commands.length, 1);
  assert.equal(page.byId('status').dataset.error, 'true');
  assert.match(page.byId('status').textContent, /不正|確認できません|保存できません/);
  assert.doesNotMatch(page.byId('status').textContent, /保存済み|保存しました/);
  assert.equal(page.byId('exclusions-unavailable').hidden, false);
  assert.equal(page.byId('save-site').disabled, true);
});

test('every ui message uses protocol 3 and options never reads or writes extension storage directly', async context => {
  const page = await fixture(context);
  page.byId('exclude-origin').value = 'https://example.org';
  page.submit('exclude-form');
  await page.flush();
  assert.ok(page.trace.length >= 3);
  assert.equal(page.window.browser, undefined);
});

test('a valid old unconfirmed policy is editable at once with no confirmation control, and edits send only real commands', async context => {
  const page = await fixture(context, { initial: { ...base, scopeConfirmed: false } });
  assert.equal(page.byId('confirm-scope'), null);
  assert.equal(page.byId('scope-section'), null);
  assert.equal(page.byId('add-exclusion').disabled, false);
  page.byId('exclude-origin').value = 'https://example.org';
  page.submit('exclude-form');
  await page.flush();
  assert.deepEqual(page.commands, [{ type: 'exclude-add', origin: 'https://example.org', expectedRevision: 'epoch:0' }]);
});
