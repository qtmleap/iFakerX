// Faults between the real production inline bundle (ordinary fill plus the HME add-on) and its HME port.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { defaultSettings } from '../extension/src/site-settings.ts';
import { buildHmeScripts } from '../experimental/hme/build.ts';
import { installHmeBackground } from '../experimental/hme/selected-background.ts';
import { installHmePage } from '../experimental/hme/selected-page.ts';
import { nameReply } from './helpers/name-reply.js';
import { recordNotices } from './helpers/notices.js';

const profile = { kind: 'permission-scoped-https' };
const script = new vm.Script(buildHmeScripts({ profile }).inline);
const origin = 'https://signup.example.org';
const alias = 'fixture.alias@icloud.com';
const ORDINARY = 'iFakerX: Fill the empty fields of this form with dummy data?';
const DISCLOSED = 'iFakerX: Fill the empty fields of this form with dummy data and your selected anonymous email address?';
const BINDING = { documentEpoch: 'hme-epoch', revision: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  policyRevision: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', catalogRevision: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' };
const policy = { origin, enabled: true, excluded: false, trigger: 'load', autoApproved: false, nameStyle: 'any', fillPassword: true, fillTel: false };

const eligible = (message, changes = {}) => ({ protocol: 1, type: 'response', requestId: message.requestId, ok: true, ...BINDING, ...changes });
const filled = (message, changes = {}) => eligible(message, { alias, ...changes });
const without = (value, key) => Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));
const settle = async () => { for (let turn = 0; turn < 30; turn += 1) await new Promise(resolve => setImmediate(resolve)); };
const event = () => {
  const listeners = new Set();
  return { addListener: listener => listeners.add(listener), removeListener: listener => listeners.delete(listener),
    emit: (...values) => [...listeners].map(listener => listener(...values)) };
};
// Only the timeout clock is mocked, so settle() keeps using the real event loop.
const holdClock = context => context.mock.timers.enable({ apis: ['setTimeout'] });

// `answer` returns a reply for an HME request, or undefined to leave it unanswered.
async function mount(context, { mode = 'confirm', answer = () => undefined, connectHme, onWindow } = {}) {
  const dom = new JSDOM('<!doctype html><title>Create account</title><form><h1>Create account</h1><input id=email type=email>' +
    '<input id=name autocomplete=name><input id=password type=password autocomplete=new-password><button>Create account</button></form>',
  { url: origin + '/register', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  window.setTimeout = (...args) => setTimeout(...args);
  window.clearTimeout = timer => clearTimeout(timer);
  window.HTMLElement.prototype.getClientRects = () => [{ x: 0, y: 0, width: 120, height: 24 }];
  window.HTMLElement.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, left: 0, right: 120, bottom: 24, width: 120, height: 24 });
  const asked = [], confirmations = [], events = [], ports = [], notices = recordNotices(window);
  const openPort = () => {
    const port = { onMessage: event(), onDisconnect: event(), disconnected: false, sent: [] };
    port.disconnect = () => { port.disconnected = true; };
    port.deliver = reply => port.onMessage.emit(reply);
    port.drop = () => { port.disconnected = true; port.onDisconnect.emit(); };
    ports.push(port);
    return port;
  };
  window.browser = { i18n: { getUILanguage: () => 'en' }, runtime: { id: 'unit', getURL: name => `safari-web-extension://unit/${name}`,
    onMessage: event(), connect: ({ name }) => {
      if (name === 'ifakerx-page-v4') {
        const port = openPort();
        port.postMessage = message => queueMicrotask(() => port.deliver({ protocol: 4, type: 'response', requestId: message.requestId, ok: true, origin,
          policy: { ...policy, mode, autoApproved: mode === 'auto' }, revision: 'policy-revision', documentEpoch: 'core-epoch',
          ...(message.type === 'name' ? nameReply(message) : {}) }));
        return port;
      }
      if (connectHme) return connectHme(openPort);
      const port = openPort();
      port.postMessage = message => {
        asked.push(message.type);
        port.sent.push(message);
        const reply = answer(message);
        if (reply !== undefined) queueMicrotask(() => { if (!port.disconnected) port.deliver(reply); });
      };
      page.hme = port;
      return port;
    } } };
  window.confirm = message => { confirmations.push(message); return true; };
  for (const element of window.document.querySelectorAll('input')) for (const type of ['input', 'change'])
    element.addEventListener(type, () => events.push(`${element.id}:${type}`));
  const value = id => window.document.getElementById(id).value;
  const page = { window, asked, confirmations, events, notices, hme: undefined, email: () => value('email'),
    assertOrdinaryFill(label) {
      assert.notEqual(value('name'), '', `${label}: name`);
      assert.notEqual(value('password'), '', `${label}: password`);
    },
    assertNothingFilled: () => assert.deepEqual([value('name'), value('password'), value('email')], ['', '', '']) };
  context.after(() => { window.dispatchEvent(new window.Event('pagehide')); window.close(); });
  onWindow?.(window);
  script.runInContext(dom.getInternalVMContext());
  await settle();
  return page;
}

async function advance(milliseconds, context) {
  context.mock.timers.tick(milliseconds);
  await settle();
}

test('eligibility is awaited until 10,000 ms, then the ordinary wording and fill proceed without the address', async context => {
  holdClock(context);
  const page = await mount(context);
  const [request] = page.hme.sent;
  await advance(9999, context);
  assert.deepEqual([page.confirmations, page.hme.disconnected], [[], false]);
  page.assertNothingFilled();
  await advance(1, context);
  assert.deepEqual([page.confirmations, page.hme.disconnected], [[ORDINARY], true]);
  page.assertOrdinaryFill('after the timeout');
  const events = [...page.events];
  page.hme.deliver(eligible(request));
  await settle();
  assert.deepEqual([page.email(), page.asked, page.events], ['', ['eligibility'], events]);
});

test('an eligibility reply at 9,999 ms is still honored', async context => {
  holdClock(context);
  const page = await mount(context, { answer: message => message.type === 'selected-fill' ? filled(message) : undefined });
  await advance(9999, context);
  page.hme.deliver(eligible(page.hme.sent[0]));
  await settle();
  assert.deepEqual([page.confirmations, page.email()], [[DISCLOSED], alias]);
});

test('after an automatic fill, only an eligibility reply inside the window can add the address', async context => {
  holdClock(context);
  for (const [delay, expected] of [[9999, alias], [10000, '']]) {
    const page = await mount(context, { mode: 'auto', answer: message => message.type === 'selected-fill' ? filled(message) : undefined });
    page.assertOrdinaryFill('the ordinary fill never waits');
    assert.equal(page.email(), '');
    await advance(delay, context);
    page.hme.deliver(eligible(page.hme.sent[0]));
    await settle();
    assert.equal(page.email(), expected, `${delay} ms`);
    assert.deepEqual(page.asked, expected ? ['eligibility', 'selected-fill'] : ['eligibility']);
  }
});

test('an unanswered selected-fill is abandoned at 10,000 ms and its late address is ignored', async context => {
  holdClock(context);
  for (const [delay, expected] of [[9999, alias], [10000, '']]) {
    const page = await mount(context, { answer: message => message.type === 'eligibility' ? eligible(message) : undefined });
    assert.deepEqual(page.asked, ['eligibility', 'selected-fill']);
    page.assertOrdinaryFill('while the address is pending');
    await advance(delay, context);
    assert.equal(page.hme.disconnected, expected === '', `${delay} ms`);
    page.hme.deliver(filled(page.hme.sent[1]));
    await settle();
    assert.equal(page.email(), expected, `${delay} ms`);
  }
});

test('a dropped or unusable eligibility port falls back to the ordinary fill without waiting', async context => {
  holdClock(context);
  const unusable = {
    'connect throws': () => { throw new Error('no extension'); },
    'postMessage throws': openPort => Object.assign(openPort(), { postMessage: () => { throw new Error('closed'); } })
  };
  for (const mode of ['confirm', 'auto']) {
    const dropped = await mount(context, { mode });
    const [request] = dropped.hme.sent;
    dropped.hme.drop();
    await settle();
    dropped.hme.deliver(eligible(request));
    await settle();
    const pages = [['dropped', dropped]];
    for (const [name, connectHme] of Object.entries(unusable)) pages.push([name, await mount(context, { mode, connectHme })]);
    for (const [name, page] of pages) {
      assert.deepEqual(page.confirmations, mode === 'confirm' ? [ORDINARY] : [], `${mode}: ${name}`);
      page.assertOrdinaryFill(`${mode}: ${name}`);
      assert.equal(page.email(), '');
      assert.equal(page.asked.includes('selected-fill'), false);
    }
  }
});

const UNFILLED = 'iFakerX: Your selected anonymous email address could not be filled. Enter an email address yourself, or reload the page to try again.';
const PARTIAL = 'iFakerX: Some fields could not be filled. Check the form before you continue.';
const answerFill = reply => message => message.type === 'eligibility' ? eligible(message) : reply(message);

test('an approved address that times out, is refused, malformed or dropped is reported once and then disappears', async context => {
  holdClock(context);
  const refusal = message => ({ protocol: 1, type: 'response', requestId: message.requestId, ok: false, reason: 'selected-address-unavailable' });
  for (const mode of ['confirm', 'auto']) for (const [name, reply, act] of [['timeout', () => undefined, () => advance(10000, context)],
    ['refusal', refusal], ['malformed', message => ({ ...filled(message), alias: null })], ['dropped', () => undefined, page => { page.hme.drop(); return settle(); }]]) {
    const page = await mount(context, { mode, answer: answerFill(reply) }), label = `${mode}: ${name}`;
    if (act) assert.deepEqual(page.notices.shown, [], `${label}, while pending`);
    const events = [...page.events];
    await act?.(page);
    assert.deepEqual([page.notices.shown, page.email(), page.events], [[UNFILLED], '', events], label);
    assert.equal(page.window.document.documentElement.outerHTML.includes(UNFILLED), false, label);
    page.assertOrdinaryFill(label);
    await advance(8000, context);
    assert.deepEqual(page.notices.shown, [], label);
  }
});

test('no notice without consent for the address, after a complete fill, or once the user typed an address', async context => {
  holdClock(context);
  const complete = await mount(context, { answer: answerFill(filled) });
  assert.deepEqual([complete.email(), complete.notices.roots], [alias, []]);
  for (const mode of ['confirm', 'auto']) {
    const silent = await mount(context, { mode });
    await advance(10000, context);
    assert.deepEqual([silent.asked, silent.notices.roots], [['eligibility'], []], `${mode}: no eligibility`);
  }
  const typed = await mount(context, { answer: answerFill(() => undefined) });
  typed.window.document.querySelector('#email').value = 'user@example.org';
  await advance(10000, context);
  const hidden = await mount(context, { answer: answerFill(() => undefined) });
  Object.defineProperty(hidden.window.document, 'visibilityState', { configurable: true, value: 'hidden' });
  hidden.window.document.dispatchEvent(new hidden.window.Event('visibilitychange'));
  await advance(10000, context);
  assert.deepEqual([typed.email(), typed.notices.roots, hidden.notices.roots], ['user@example.org', [], []]);
});

test('the notice of a partial ordinary fill does not keep the address from being filled', async context => {
  const page = await mount(context, { answer: answerFill(filled), onWindow: window => {
    const name = window.document.querySelector('#name');
    name.addEventListener('input', () => { name.value = ''; });
  } });
  assert.deepEqual([page.notices.shown, page.email()], [[PARTIAL], alias]);
});

test('a port dropped while the address is pending ignores the late reply', async context => {
  holdClock(context);
  const page = await mount(context, { answer: message => message.type === 'eligibility' ? eligible(message) : undefined });
  page.hme.drop();
  page.hme.deliver(filled(page.hme.sent[1]));
  await settle();
  page.assertOrdinaryFill('dropped during selected-fill');
  assert.equal(page.email(), '');
});

const MALFORMED = {
  'null': () => null, 'a string': () => 'ok',
  'another protocol': reply => ({ ...reply, protocol: 2 }),
  'another type': reply => ({ ...reply, type: 'stop' }),
  'another requestId': reply => ({ ...reply, requestId: reply.requestId + 1 }),
  'a textual ok': reply => ({ ...reply, ok: 'true' }),
  'an extra key': reply => ({ ...reply, extra: true }),
  'a missing policy revision': reply => without(reply, 'policyRevision'),
  'a non-UUID catalog revision': reply => ({ ...reply, catalogRevision: 'catalog' }),
  'an empty epoch': reply => ({ ...reply, documentEpoch: '' }),
  'an oversized epoch': reply => ({ ...reply, documentEpoch: 'e'.repeat(129) }),
  'a numeric epoch': reply => ({ ...reply, documentEpoch: 1 }),
  'a refusal without a reason': reply => ({ protocol: 1, type: 'response', requestId: reply.requestId, ok: false }),
  'a refusal with a free-text reason': reply => ({ protocol: 1, type: 'response', requestId: reply.requestId, ok: false, reason: 'Not Allowed!' })
};

test('malformed eligibility replies close the port and leave the ordinary fill intact', async context => {
  holdClock(context);
  const matrix = { ...MALFORMED, 'an address before consent': reply => ({ ...reply, alias }) };
  for (const [name, forge] of Object.entries(matrix)) {
    const page = await mount(context, { answer: message => forge(eligible(message)) });
    assert.equal(page.hme.disconnected, true, name);
    assert.deepEqual([page.confirmations, page.asked, page.email()], [[ORDINARY], ['eligibility'], ''], name);
    page.assertOrdinaryFill(name);
  }
});

test('drifted bindings and malformed selected-fill replies never write an address', async context => {
  holdClock(context);
  const drifted = Object.fromEntries(Object.keys(BINDING).map(key => [`a drifted ${key}`,
    reply => ({ ...reply, [key]: key === 'documentEpoch' ? 'other-epoch' : 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' })]));
  const matrix = { ...MALFORMED, ...drifted,
    'a missing address': reply => without(reply, 'alias'),
    'a null address': reply => ({ ...reply, alias: null }),
    'an uppercase address': reply => ({ ...reply, alias: 'Fixture.alias@icloud.com' }),
    'a padded address': reply => ({ ...reply, alias: `${alias} ` }),
    'another domain': reply => ({ ...reply, alias: 'fixture@example.org' }) };
  for (const [name, forge] of Object.entries(matrix)) {
    const page = await mount(context, { answer: message => message.type === 'eligibility' ? eligible(message) : forge(filled(message)) });
    assert.deepEqual([page.asked, page.hme.disconnected], [['eligibility', 'selected-fill'], true], name);
    assert.deepEqual([page.confirmations, page.email()], [[DISCLOSED], ''], name);
    page.assertOrdinaryFill(name);
  }
});

test('a well-formed refusal keeps the port open and uses the ordinary wording', async context => {
  holdClock(context);
  const page = await mount(context, { answer: message => ({ protocol: 1, type: 'response', requestId: message.requestId, ok: false, reason: 'hme-disabled' }) });
  assert.deepEqual([page.hme.disconnected, page.confirmations, page.email()], [false, [ORDINARY], '']);
  page.assertOrdinaryFill('refused');
});

test('a subframe or non-HTTPS document never opens an HME port', async () => {
  const documentFor = ({ top, protocol }) => {
    const view = { addEventListener() {}, removeEventListener() {} };
    view.top = top ? view : {};
    return { defaultView: view, location: { protocol }, visibilityState: 'visible', addEventListener() {}, removeEventListener() {} };
  };
  for (const [name, options, connections] of [['top HTTPS', { top: true, protocol: 'https:' }, 1],
    ['subframe', { top: false, protocol: 'https:' }, 0], ['HTTP', { top: true, protocol: 'http:' }, 0]]) {
    let connects = 0;
    const controller = installHmePage({ document: documentFor(options), inspectRegistration: () => ({ ok: false }),
      browserApi: { runtime: { connect: () => {
        connects += 1;
        return { onMessage: event(), onDisconnect: event(), postMessage: () => {}, disconnect: () => {} };
      } } } });
    assert.equal(connects, connections, name);
    assert.equal(await controller.prepareConfirm({ language: 'en', defaultMessage: ORDINARY }), ORDINARY, name);
    controller.destroy();
  }
});

test('the real background refuses a sender from another origin without blocking the ordinary fill', async context => {
  holdClock(context);
  for (const [senderOrigin, expected] of [[origin, alias], ['https://other.example.org', '']]) {
    let disclosures = 0;
    const tab = { id: 1, url: origin + '/register', active: true, incognito: false };
    const preferences = { schemaVersion: 1, revision: BINDING.revision, enabled: true };
    const siteRules = { schemaVersion: 1, revision: crypto.randomUUID(), excludedOrigins: [] };
    const background = { runtime: { id: 'unit', onConnect: event() }, permissions: { contains: async () => true },
      tabs: { get: async () => ({ ...tab }), onUpdated: event(), onRemoved: event() } };
    installHmeBackground({ browserApi: background, profile, nativeClient: {
      readPreferences: async () => ({ context: { profileId: 'default' }, preferences, siteRules }),
      readSelected: async pinned => {
        if (pinned) disclosures += 1;
        return { context: { profileId: 'default' }, selection: { revision: BINDING.catalogRevision, preferences, siteRules, alias } };
      }
    }, nativeSettings: { read: async () => ({ state: 'ok', settings: defaultSettings(), nativeRevision: BINDING.policyRevision }) } });
    const connectHme = openPort => {
      const near = openPort();
      const far = { name: 'ifakerx-hme-v1', sender: { id: 'unit', frameId: 0, tab: { id: 1 }, url: senderOrigin + '/register' },
        onMessage: event(), onDisconnect: event(), disconnect: () => near.drop(), postMessage: reply => queueMicrotask(() => near.deliver(reply)) };
      near.postMessage = message => { far.onMessage.emit(message); };
      background.runtime.onConnect.emit(far);
      return near;
    };
    const page = await mount(context, { connectHme });
    assert.deepEqual([page.confirmations, page.email()], [[expected ? DISCLOSED : ORDINARY], expected], senderOrigin);
    assert.equal(disclosures, expected ? 1 : 0, senderOrigin);
    page.assertOrdinaryFill(senderOrigin);
  }
});
