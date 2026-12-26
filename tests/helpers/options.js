import assert from 'node:assert/strict';
import fs from 'node:fs';
import { catalogs } from '../fixtures/locales.js';
import { JSDOM } from 'jsdom';

export const optionsModule = await import('../../extension/src/options.ts').catch(() => ({}));

export const optionPath = new URL('../../extension/options.html', import.meta.url);

export const override = (changes = {}) => ({
  origin: 'http://localhost:8787', trigger: 'load', mode: 'confirm',
  autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any', ...changes,
});

export const settings = (changes = {}) => ({ version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [], ...changes });

export function applyCommand(current, command) {
  const next = structuredClone(current);
  if (command.type === 'exclude-add') next.excludedOrigins.push(command.origin);
  else if (command.type === 'exclude-remove') next.excludedOrigins = next.excludedOrigins.filter(origin => origin !== command.origin);
  else if (command.type === 'override-set') next.siteOverrides = [...next.siteOverrides.filter(item => item.origin !== command.record.origin), command.record];
  else if (command.type === 'override-remove') next.siteOverrides = next.siteOverrides.filter(item => item.origin !== command.origin);
  else if (command.type === 'reset') return { version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [] };
  return next;
}

export async function openOptions(context, initial = { state: 'ok', settings: settings() }, { saveFailure = false, stop = { acknowledged: 0, reloadNeeded: 0 } } = {}) {
  assert.equal(typeof optionsModule.initializeOptions, 'function', 'options module must expose an injectable initializer');
  const dom = new JSDOM(fs.readFileSync(optionPath, 'utf8'), { url: 'https://extension.example/options.html' });
  context.after(() => dom.window.close());
  const backend = { state: initial.state, settings: initial.settings ?? null, legacyPresent: initial.legacyPresent === true, revision: 1 };
  const commands = [];
  const messages = [];
  let lastOperation = Promise.resolve();
  const browser = {
    runtime: {
      sendMessage: message => {
        messages.push(structuredClone(message));
        const operation = (async () => {
          assert.equal(message.protocol, 4);
          if (message.type === 'ui-state') {
            return { ok: true, revision: 'revision:' + backend.revision, state: backend.state, settings: structuredClone(backend.settings),
              legacyPresent: backend.legacyPresent, stops: [] };
          }
          assert.equal(message.type, 'ui-change');
          commands.push(structuredClone(message.command));
          if (message.command.expectedRevision !== 'revision:' + backend.revision) return { ok: false, reason: 'stale-settings' };
          if (saveFailure) return { ok: false, reason: 'change-failed' };
          if (message.command.type !== 'reset' && !backend.settings) return { ok: false, reason: 'settings-unavailable' };
          backend.settings = applyCommand(backend.settings, message.command);
          backend.state = 'ok';
          backend.revision += 1;
          return { ok: true, saved: true, revision: 'revision:' + backend.revision, stop };
        })();
        lastOperation = operation;
        return operation;
      },
    },
    permissions: {
      request: () => assert.fail('options must not request browser permissions'),
      remove: () => assert.fail('options must not remove browser permissions'),
      contains: () => assert.fail('options must not inspect browser permissions'),
    },
  };
  const control = await optionsModule.initializeOptions({ document: dom.window.document, browser, isTrusted: () => true, language: 'ja', catalogs });
  const byId = identifier => dom.window.document.getElementById(identifier);
  const settle = async () => {
    for (let attempt = 0; attempt < 10; attempt++) {
      const waiting = lastOperation;
      await waiting;
      await new Promise(resolve => setTimeout(resolve, 0));
      if (waiting === lastOperation) return;
    }
    throw new Error('options did not settle');
  };
  const submit = async (formId = 'site-form') => {
    byId(formId).dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await settle();
  };
  const exclude = async origin => {
    byId('exclude-origin').value = origin;
    await submit('exclude-form');
  };
  return { byId, submit, exclude, settle, commands, messages, backend, control, document: dom.window.document, window: dom.window };
}
