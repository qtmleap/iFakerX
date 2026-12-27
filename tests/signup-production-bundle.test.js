import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { buildInlineScript } from '../extension/build.ts';
import { SEMANTIC_SCENARIOS } from './fixtures/registration-semantic-corpus.js';
import { webcrypto } from 'node:crypto';
import { PHONE_DATA } from '../extension/phone-data.js';
import { nameReply } from './helpers/name-reply.js';

const script = buildInlineScript({ profile: { kind: 'permission-scoped-https' } });
const settle = async () => { for (let turn = 0; turn < 40; turn++) await new Promise(resolve => setImmediate(resolve)); };

const phoneScenario = { id: 'confirmed-phone-through-serialized-bundle', documentTitle: '登録',
  html: '<form><input id=username autocomplete=username><input id=password type=password autocomplete=new-password><input id=tel autocomplete=tel></form>',
  expect: { scan: { ok: true }, values: { username: 'generated', password: 'generated', tel: 'generated' } } };

for (const scenario of [...SEMANTIC_SCENARIOS, phoneScenario]) test(`production bundle: ${scenario.id}`, async context => {
  const pathname = scenario.url ? new URL(scenario.url).pathname : '/signup';
  const url = `https://fixture.example${pathname}`;
  const dom = new JSDOM(`<!doctype html><title>${scenario.documentTitle}</title>${scenario.html}`, {
    url, runScripts: 'outside-only', pretendToBeVisual: true,
  });
  context.after(() => dom.window.close());
  const document = dom.window.document;
  let phoneInput;
  if (scenario === phoneScenario) {
    Object.defineProperty(dom.window, 'crypto', { value: webcrypto });
    dom.window.TextEncoder = TextEncoder;
    dom.window.Date.now = () => Date.parse(JSON.parse(PHONE_DATA.payload).asOf + 'T00:00:00+09:00') + 86_400_000;
    phoneInput = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Phone input not received')), 2000);
      context.after(() => clearTimeout(timeout));
      document.getElementById('tel').addEventListener('input', () => { clearTimeout(timeout); resolve(); }, { once: true });
    });
  }
  const original = new Map([...document.querySelectorAll('input,select,textarea')].map(control => [control, {
    value: control.value, checked: control.checked,
  }]));
  for (const control of original.keys()) control.getBoundingClientRect = () => ({ left: 10, top: 10, right: 180, bottom: 38, width: 170, height: 28 });
  let confirmations = 0;
  let submissions = 0;
  let addressRequests = 0;
  const requests = [];
  const listeners = new Set();
  const disconnects = new Set();
  const policy = { origin: new URL(url).origin, enabled: true, excluded: false, trigger: 'load', mode: 'confirm',
    autoApproved: false, fillPassword: true, fillTel: true, nameStyle: 'any' };
  const port = {
    onMessage: { addListener: listener => listeners.add(listener), removeListener: listener => listeners.delete(listener) },
    onDisconnect: { addListener: listener => disconnects.add(listener), removeListener: listener => disconnects.delete(listener) },
    disconnect() {},
    postMessage(message) {
      requests.push(message);
      if (message.type === 'stop-ack') return;
      assert.equal(message.protocol, 4);
      let response = { ok: true, revision: 'fixture:1', origin: policy.origin, documentEpoch: 'fixture-epoch', policy };
      if (message.type === 'name') response = nameReply(message);
      if (message.type === 'address') {
        addressRequests++;
        response = { ok: true, address: { postalCode: '0600001', prefecture: '北海道', city: '札幌市中央区', town: '北一条西' } };
      }
      queueMicrotask(() => { for (const listener of listeners) listener({ protocol: 4, type: 'response', requestId: message.requestId, ...response }); });
    },
  };
  dom.window.confirm = message => { confirmations++; assert.equal(message, 'iFakerX：このフォームの空欄にダミーデータを入力しますか？'); return true; };
  document.addEventListener('submit', event => { submissions++; event.preventDefault(); });
  dom.window.browser = { i18n: { getUILanguage: () => 'ja' }, runtime: { id: 'production-fixture',
    getURL: name => `safari-web-extension://production-fixture/${name}`,
    connect: ({ name }) => { assert.equal(name, 'ifakerx-page-v4'); return port; },
    onMessage: { addListener() {}, removeListener() {} },
  } };
  dom.window.eval(script);
  if (phoneInput) await phoneInput;
  await settle();
  const expectedIds = Object.keys(scenario.expect.values).filter(identifier => {
    const control = document.getElementById(identifier);
    return control && control.type !== 'submit' && scenario.expect.values[identifier] !== '';
  });
  assert.equal(confirmations, scenario.expect.scan.ok ? 1 : 0);
  assert.equal(addressRequests, scenario.id.includes('uniqlo') ? 1 : 0);
  for (const [control, before] of original) {
    if (expectedIds.includes(control.id)) assert.notEqual(control.value, '', control.id);
    else assert.equal(control.value, before.value, control.id);
    assert.equal(control.checked, before.checked, control.id);
  }
  if (scenario.id.includes('utme')) {
    assert.match(document.getElementById('username').value, /^[a-z]+_[a-z0-9]{6}$/);
    assert.match(document.getElementById('password').value, /^[A-Za-z0-9]{20}$/);
    assert.equal(document.getElementById('password-confirm').value, document.getElementById('password').value);
  }
  if (scenario === phoneScenario) {
    const value = document.getElementById('tel').value;
    assert.match(value, /^070[1-9][0-9]{7}$/);
    assert.ok(JSON.parse(PHONE_DATA.payload).prefixes.includes(value.slice(0, 6)));
  }
  assert.equal(submissions, 0);
  assert.doesNotMatch(JSON.stringify(requests), /generationOptions|formEvidenceKey|passwordStyle|usernameSeparator/);
  assert.equal(dom.window.localStorage.length, 0);
  assert.equal(dom.window.sessionStorage.length, 0);
});
