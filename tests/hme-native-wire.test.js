import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { hostSourceFiles, repositoryRoot } from './helpers/native-sources.js';
import { HME_DEFINES } from './helpers/hme-native-harness.js';
import { createHmeSelectedClient } from '../experimental/hme/selected-client.ts';

const FIRST = 'first.alias@icloud.com', SECOND = 'second.alias@icloud.com';

function compileBridge(directory) {
  // Top-level code must live in main.swift. The settings view is not needed to serve the bridge.
  const main = path.join(directory, 'main.swift'), binary = path.join(directory, 'hme-wire');
  fs.copyFileSync(path.join(repositoryRoot, 'scripts/hme-native-wire.swift'), main);
  const sources = [...hostSourceFiles('policy'), ...['HmeStore.swift', 'HmeSiteRules.swift', 'HmeBridge.swift'].map(name => path.join(repositoryRoot, 'experimental/hme/native', name))];
  const compile = spawnSync('xcrun', ['swiftc', ...HME_DEFINES, ...sources, main, '-o', binary], { encoding: 'utf8', timeout: 45000 });
  assert.equal(compile.status, 0, `${compile.stdout}\n${compile.stderr}`);
  return binary;
}

function startBridge(context, binary, directory) {
  fs.mkdirSync(directory);
  const child = spawn(binary, [directory], { stdio: ['pipe', 'pipe', 'pipe'] });
  const exited = new Promise(resolve => child.once('close', resolve));
  let stderr = '';
  child.stderr.on('data', data => { stderr += data; });
  const lines = createInterface({ input: child.stdout }), iterator = lines[Symbol.asyncIterator]();
  context.after(() => { child.kill(); });
  const wire = { last: null, requests: [] };
  async function exchange(value) {
    child.stdin.write(`${JSON.stringify(value)}\n`);
    const line = await iterator.next();
    assert.equal(line.done, false, stderr);
    return line.value;
  }
  const browserApi = { runtime: { sendNativeMessage: async (application, message) => {
    wire.requests.push(message);
    wire.last = await exchange(message);
    return JSON.parse(wire.last);
  } } };
  return { wire, client: createHmeSelectedClient({ browserApi, timeoutMs: 10000 }),
    control: async (name, fields = {}) => JSON.parse(await exchange({ control: name, ...fields })),
    stop: async () => { child.stdin.end(); assert.equal(await exited, 0, stderr); } };
}

const pinOf = reply => ({ catalogRevision: reply.selection.revision, preferencesRevision: reply.selection.preferences.revision,
  siteRulesRevision: reply.selection.siteRules.revision });

async function assertPinRefused(bridge, pin, reason = 'settings-changed') {
  await assert.rejects(bridge.client.readSelected(pin), error => {
    assert.equal(error.message, reason);
    for (const address of [FIRST, SECOND]) assert.equal(`${error.message} ${JSON.stringify(error)} ${bridge.wire.last}`.includes(address), false);
    return true;
  });
  const { requestId, ...sent } = bridge.wire.requests.at(-1);
  assert.deepEqual(sent, { channel: 'ifakerx-hme', protocol: 1, operation: 'get-selected', ...pin }, 'The pins reached the native bridge');
  assert.deepEqual(JSON.parse(bridge.wire.last), { ok: false, protocol: 1, requestId, reason }, 'A refusal carries no other field');
}

test('production HME client and the real Swift bridge agree on pinned selections', { skip: process.platform !== 'darwin', timeout: 60000 }, async context => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ifakerx-hme-wire-'));
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const binary = compileBridge(root);

  await context.test('an empty store is disabled and exposes no address', async sub => {
    const bridge = startBridge(sub, binary, path.join(root, 'empty'));
    assert.equal((await bridge.client.readPreferences()).preferences.enabled, false);
    const { selection } = await bridge.client.readSelected();
    assert.deepEqual([selection.preferences.enabled, selection.alias], [false, null]);
    await bridge.stop();
  });

  await context.test('switching preferences off and on invalidates a pinned read', async sub => {
    const bridge = startBridge(sub, binary, path.join(root, 'preferences'));
    await bridge.control('set-enabled', { enabled: true });
    await bridge.control('add-address', { address: FIRST });
    const saved = await bridge.client.readSelected(), pin = pinOf(saved);
    assert.equal(saved.selection.alias, FIRST);
    assert.deepEqual((await bridge.client.readPreferences()).preferences, saved.selection.preferences);
    assert.equal((await bridge.client.readSelected(pin)).selection.alias, FIRST, 'The pin is valid before the change');

    await bridge.control('set-enabled', { enabled: false });
    await assertPinRefused(bridge, pin);
    assert.equal((await bridge.client.readSelected()).selection.alias, null, 'A disabled feature exposes no address');
    await bridge.control('set-enabled', { enabled: true });
    await assertPinRefused(bridge, pin);

    const fresh = await bridge.client.readSelected();
    assert.equal(fresh.selection.alias, FIRST);
    assert.equal(fresh.selection.revision, pin.catalogRevision, 'Only the preferences changed');
    assert.notEqual(fresh.selection.preferences.revision, pin.preferencesRevision);
    assert.equal((await bridge.client.readSelected(pinOf(fresh))).selection.alias, FIRST);
    await bridge.stop();
  });

  await context.test('site exclusions reach the client and invalidate a pinned read', async sub => {
    const bridge = startBridge(sub, binary, path.join(root, 'site-rules'));
    await bridge.control('set-enabled', { enabled: true });
    await bridge.control('add-address', { address: FIRST });
    const saved = await bridge.client.readSelected(), pin = pinOf(saved);
    assert.deepEqual(saved.selection.siteRules.excludedOrigins, []);
    await bridge.control('add-excluded-origin', { origin: 'https://Bank.example.org/login' });
    await assertPinRefused(bridge, pin);
    const { siteRules } = await bridge.client.readPreferences(), fresh = await bridge.client.readSelected();
    assert.deepEqual(siteRules.excludedOrigins, ['https://bank.example.org']);
    assert.deepEqual(fresh.selection.siteRules, siteRules);
    assert.deepEqual({ ...pinOf(fresh), siteRulesRevision: null }, { ...pin, siteRulesRevision: null }, 'Only the site rules changed');
    assert.equal((await bridge.client.readSelected(pinOf(fresh))).selection.alias, FIRST);
    await bridge.control('remove-excluded-origin', { origin: 'https://bank.example.org' });
    await assertPinRefused(bridge, pinOf(fresh));
    assert.deepEqual((await bridge.client.readPreferences()).siteRules.excludedOrigins, []);
    await bridge.stop();
  });

  await context.test('the client accepts every origin form the native store writes', async sub => {
    const bridge = startBridge(sub, binary, path.join(root, 'origins'));
    const inputs = ['https://a.example.org:8443', 'https://xn--bcher-kva.example', 'https://b\u00fccher.example.org', 'https://UPPER.example.org/'];
    for (const origin of inputs) await bridge.control('add-excluded-origin', { origin });
    const { siteRules } = await bridge.client.readPreferences();
    assert.deepEqual(siteRules.excludedOrigins, inputs.map(input => new URL(input).origin).sort());
    await bridge.stop();
  });

  for (const [name, operation, address] of [['reselecting the same address', 'add-address', FIRST], ['replacing the address', 'replace-address', SECOND]]) {
    await context.test(`a catalog-only change invalidates a pinned read: ${name}`, async sub => {
      const bridge = startBridge(sub, binary, path.join(root, operation));
      await bridge.control('set-enabled', { enabled: true });
      await bridge.control('add-address', { address: FIRST });
      const pin = pinOf(await bridge.client.readSelected());
      assert.equal((await bridge.client.readSelected(pin)).selection.alias, FIRST, 'The pin is valid before the change');

      await bridge.control(operation, { address });
      await assertPinRefused(bridge, pin);
      const fresh = await bridge.client.readSelected();
      assert.equal(fresh.selection.alias, address);
      assert.equal(fresh.selection.preferences.revision, pin.preferencesRevision, 'Only the catalog changed');
      assert.notEqual(fresh.selection.revision, pin.catalogRevision);
      assert.equal((await bridge.client.readSelected(pinOf(fresh))).selection.alias, address);
      const { siteRulesRevision, ...partial } = pinOf(fresh);
      for (const pins of [partial, { catalogRevision: partial.catalogRevision }, { siteRulesRevision }]) await assertPinRefused(bridge, pins, 'invalid-request');
      await bridge.stop();
    });
  }
});
