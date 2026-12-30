import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { JSDOM } from 'jsdom';
import * as analyzer from '../extension/src/analyzer.ts';
import * as builder from '../extension/build.ts';
import { buildHmeScripts } from '../experimental/hme/build.ts';
import { NAME_DATA, NAME_POOLS } from '../extension/src/generator.ts';
import { nameReply } from './helpers/name-reply.js';

test('pure inline inspection returns target references without consuming popup scan', () => {
  assert.equal(typeof analyzer.inspectDocument, 'function');
  const dom = new JSDOM('<form><input autocomplete=username><input type=password autocomplete=new-password></form>', { url: 'http://localhost:8769/' });
  try {
    assert.equal(analyzer.scanDocument(dom.window.document).ok, true);
    const inspected = analyzer.inspectDocument(dom.window.document);
    assert.equal(inspected.form, dom.window.document.forms[0]);
    assert.equal(inspected.entries[0].el, dom.window.document.querySelector('input'));
    assert.equal(analyzer.fillScanned(dom.window.document, { username: 'still-valid' }).ok, true);
    assert.equal(dom.window.document.querySelector('input').value, 'still-valid');
  } finally { dom.window.close(); }
});

test('inline bundle is generated in sync, private and idempotent, rejects synthetic intent', async () => {
  assert.equal(typeof builder.buildInlineScript, 'function');
  const script = builder.buildInlineScript();
  assert.equal(fs.readFileSync(new URL('../extension/inline.js', import.meta.url), 'utf8'), script);
  assert.doesNotMatch(script, /^\s*(import|export)\s/m);
  const dom = new JSDOM('<form><input autocomplete=username><input type=password autocomplete=new-password></form>', {
    url: 'http://localhost:8769/', runScripts: 'outside-only', pretendToBeVisual: true,
  });
  let reads = 0;
  dom.window.browser = { runtime: { connect({ name }) { assert.equal(name, 'ifakerx-page-v4'); reads += 1; throw new Error('denied'); } } };
  try {
    const keys = new Set(Object.keys(dom.window));
    dom.window.eval(script);
    dom.window.eval(script);
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(reads, 1);
    assert.deepEqual(Object.keys(dom.window).filter(key => !keys.has(key)), ['__iFakerXInlineStarted']);
    assert.equal(dom.window.__iFakerXAnalyzer, undefined);
    const input = dom.window.document.querySelector('input');
    input.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
    input.focus();
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(input.value, '');
    assert.equal(dom.window.document.querySelector('ifakerx-suggestion'), null);
  } finally { dom.window.close(); }
});

test('the other generated scripts are in sync and parse', () => {
  for (const [filename, build] of [['extension/content.js', builder.buildContentScript], ['extension/background-entry.js', builder.buildBackgroundScript]]) {
    const script = fs.readFileSync(new URL('../' + filename, import.meta.url), 'utf8');
    assert.equal(script, build(), filename);
    assert.doesNotThrow(() => new vm.Script(script), filename);
  }
  // The pages load these as modules.
  for (const [filename, build] of [['extension/popup.js', builder.buildPopupScript], ['extension/options.js', builder.buildOptionsScript], ['release/options.js', builder.buildReleaseOptionsScript]]) {
    const script = fs.readFileSync(new URL('../' + filename, import.meta.url), 'utf8');
    assert.equal(script, build(), filename);
    const parsed = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: script, encoding: 'utf8' });
    assert.equal(parsed.status, 0, filename + ': ' + parsed.stderr);
  }
  assert.doesNotThrow(() => new vm.Script(builder.buildInlineScript()));
});

test('inline bundle gates unapproved hosts before even reading settings', () => {
  assert.equal(typeof builder.buildInlineScript, 'function');
  const script = builder.buildInlineScript();
  for (const url of ['https://example.com/signup', 'http://localhost.evil/signup', 'http://user:pass@localhost:8769/signup']) {
    const dom = new JSDOM('<form></form>', { url, runScripts: 'outside-only', pretendToBeVisual: true });
    try {
      dom.window.browser = { storage: { local: { get() { assert.fail('rejected page read settings'); } } } };
      dom.window.eval(script);
      assert.equal(dom.window.__iFakerXInlineStarted, undefined);
    } finally { dom.window.close(); }
  }
});

for (const acceptance of [false, true, 'invalidated']) test(`bundled native confirmation ${acceptance} uses the private session without a panel`, async () => {
  const dom = new JSDOM('<form><input autocomplete=username><input type=password autocomplete=new-password></form>', {
    url: 'http://localhost:8769/', runScripts: 'outside-only', pretendToBeVisual: true,
  });
  const messages = new Set();
  const disconnects = new Set();
  let disconnected = 0;
  let acknowledgements = 0;
  let confirmations = 0;
  for (const control of dom.window.document.querySelectorAll('input')) {
    control.getBoundingClientRect = () => ({ left: 10, top: 10, right: 180, bottom: 38, width: 170, height: 28 });
  }
  const policy = { origin: 'http://localhost:8769', enabled: true, trigger: 'load', mode: 'confirm',
    autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'female' };
  const port = {
    onMessage: { addListener: listener => messages.add(listener), removeListener: listener => messages.delete(listener) },
    onDisconnect: { addListener: listener => disconnects.add(listener), removeListener: listener => disconnects.delete(listener) },
    disconnect() { disconnected += 1; },
    postMessage(message) {
      if (message.type === 'stop-ack') { acknowledgements += 1; return; }
      const response = message.type === 'address' ? { ok: false } : message.type === 'name' ? nameReply(message) : { ok: true, revision: 'epoch:1', origin: policy.origin, documentEpoch: 'epoch-1', policy };
      queueMicrotask(() => { for (const listener of messages) listener({ protocol: 4, type: 'response', requestId: message.requestId, ...response }); });
    },
  };
  dom.window.confirm = message => {
    confirmations++;
    assert.equal(message, 'iFakerX：このフォームの空欄にダミーデータを入力しますか？');
    assert.equal(dom.window.document.querySelector('input').value, '');
    if (acceptance === 'invalidated') for (const listener of [...messages]) listener({ protocol: 4, type: 'stop', stopId: 'epoch:stop:1' });
    return acceptance === true || acceptance === 'invalidated';
  };
  dom.window.browser = { i18n: { getUILanguage: () => 'ja-JP' }, runtime: { id: 'bundle', getURL: name => 'safari-web-extension://bundle/' + name, connect: () => port, onMessage: { addListener() {}, removeListener() {} } } };
  try {
    dom.window.eval(builder.buildInlineScript());
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(confirmations, 1);
    assert.equal(dom.window.document.querySelector('ifakerx-suggestion'), null);
    assert.equal(dom.window.document.querySelector('input').value !== '', acceptance === true);
    assert.equal(acknowledgements, acceptance === 'invalidated' ? 1 : 0);
    if (acceptance !== 'invalidated') for (const listener of [...messages]) listener({ protocol: 4, type: 'stop', stopId: 'epoch:stop:2' });
    assert.equal(acknowledgements, 1);
    assert.equal(disconnected, 0);
  } finally { dom.window.close(); }
});

test('the scripts stay small and carry no name pools', () => {
  const production = { kind: 'permission-scoped-https' };
  const tuple = /\["[^"]+",\s*"[ァ-ヶヷ-ヺー]+",\s*"[a-z]+"\]/;
  assert.match(JSON.stringify(NAME_DATA), tuple, 'the pattern recognizes a pool entry');
  // The HME script adds the parts of the anonymous address, so its budget is larger.
  for (const [script, limit] of [[builder.buildInlineScript(), 125_000], [fs.readFileSync(new URL('../extension/inline.js', import.meta.url), 'utf8'), 125_000],
    [builder.buildInlineScript({ profile: production }), 125_000], [buildHmeScripts({ profile: production }).inline, 140_000],
    [builder.buildBackgroundScript(), 40_000], [builder.buildBackgroundScript({ profile: production }), 40_000], [buildHmeScripts({ profile: production }).background, 60_000]]) {
    assert.ok(Buffer.byteLength(script) < limit, `${Buffer.byteLength(script)} bytes`);
    assert.doesNotMatch(script, tuple);
    assert.doesNotMatch(script, /NAME_DATA|NAME_POOLS|pickName/);
  }
});

const channel = () => {
  const listeners = new Set();
  return { addListener: listener => listeners.add(listener), removeListener: listener => listeners.delete(listener),
    emit: (...args) => { for (const listener of [...listeners]) listener(...args); } };
};

test('the built page and background scripts fill one linked name, kana and username', async context => {
  const origin = 'http://localhost:8769';
  const dom = new JSDOM(`<form><input id="family" autocomplete="family-name"><input id="given" autocomplete="given-name">
    <label>セイ<input id="familyKana"></label><label>メイ<input id="givenKana"></label>
    <input id="username" autocomplete="username"><input type="password" autocomplete="new-password"></form>`,
  { url: origin + '/signup', runScripts: 'outside-only', pretendToBeVisual: true });
  context.after(() => dom.window.close());
  const { document } = dom.window;
  for (const control of document.querySelectorAll('input')) control.getBoundingClientRect = () => ({ left: 10, top: 10, right: 180, bottom: 38, width: 170, height: 28 });
  const stored = { ifakerxSitePolicyV3: { version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [
    { origin, trigger: 'load', mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'female' }] } };
  const runtime = { id: 'unit', getURL: name => `safari-web-extension://unit/${name}`, onConnect: channel(), onMessage: channel(), onInstalled: channel(), onStartup: channel() };
  const browser = { runtime, storage: { local: { get: async () => structuredClone(stored) }, onChanged: channel() },
    permissions: { contains: async () => true, onAdded: channel(), onRemoved: channel() },
    tabs: { get: async id => ({ id, url: origin + '/signup', active: true }), onUpdated: channel(), onRemoved: channel() },
    scripting: { getRegisteredContentScripts: async () => [], unregisterContentScripts: async () => {} } };
  const { crypto, URL, setTimeout, clearTimeout } = globalThis;
  const fetched = [];
  const fetch = async url => {
    fetched.push(url);
    return { ok: true, json: async () => JSON.parse(fs.readFileSync(new URL('../extension/data/names.json', import.meta.url), 'utf8')) };
  };
  vm.runInNewContext(builder.buildBackgroundScript(), { browser, crypto, fetch, URL, setTimeout, clearTimeout });
  assert.deepEqual(fetched, [], 'the background starts without reading the names');
  const requests = [];
  const replies = [];
  dom.window.browser = { runtime: { id: 'unit', getURL: runtime.getURL, onMessage: channel(), connect({ name }) {
    const page = { onMessage: channel(), onDisconnect: channel(), disconnect() {} };
    const worker = { name, sender: { id: 'unit', frameId: 0, tab: { id: 1 }, url: origin + '/signup' }, onMessage: channel(), onDisconnect: channel(), disconnect() {} };
    // Frames cross as JSON, as they do between processes.
    page.postMessage = message => { requests.push(JSON.parse(JSON.stringify(message))); queueMicrotask(() => worker.onMessage.emit(requests.at(-1))); };
    worker.postMessage = message => { replies.push(JSON.parse(JSON.stringify(message))); queueMicrotask(() => page.onMessage.emit(replies.at(-1))); };
    runtime.onConnect.emit(worker);
    return page;
  } } };
  dom.window.confirm = () => true;
  dom.window.eval(builder.buildInlineScript());
  for (let turn = 0; turn < 60; turn += 1) await new Promise(resolve => setImmediate(resolve));
  const values = Object.fromEntries([...document.querySelectorAll('input[id]')].map(input => [input.id, input.value]));
  const surname = NAME_POOLS.family.find(([family, kana]) => family === values.family && kana === values.familyKana);
  const given = NAME_POOLS.female.find(([name, kana, romaji]) => name === values.given && kana === values.givenKana && values.username.startsWith(`${romaji}-`));
  assert.ok(surname && given, JSON.stringify(values));
  assert.match(values.username, /^[a-z]+-[a-z0-9]{6}$/);
  assert.equal(fetched.filter(url => url === 'safari-web-extension://unit/data/names.json').length, 1);
  const asked = requests.filter(message => message.type === 'name');
  assert.deepEqual(asked, [{ protocol: 4, type: 'name', requestId: asked[0].requestId, nameStyle: 'female' }]);
  assert.deepEqual(Object.keys(replies.find(reply => reply.name).name).sort(), ['family', 'familyKana', 'given', 'givenKana', 'romaji']);
});
