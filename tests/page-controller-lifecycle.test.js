import test from 'node:test';
import assert from 'node:assert/strict';
import * as analyzer from '../extension/src/analyzer.ts';
import { generateCandidate, NAME_STYLES } from '../extension/src/generator.ts';
import { origin, MARKUP, settle, basePolicy, allowed, stubAnalyzer, deferred, features, open, stubSession, connectedPage, install, trustedPageTouch } from './helpers/page-controller.js';

for (const moment of ['generation', 'scan', 'fill']) test(`manual ${moment} rejects a changed semantic evidence key`, async context => {
  const address = deferred();
  let key = 'form-a';
  let fills = 0;
  const page = await open(context, { session: () => ({ authorize: async () => allowed(basePolicy()),
    requestAddress: () => moment === 'generation' ? address.promise : Promise.resolve({}), close() {} }),
    loadFeatures: () => features({ analyzer: stubAnalyzer({ inspectDocument: document => ({ ...analyzer.inspectDocument(document),
      formEvidenceKey: key, generationOptions: Object.freeze({}) }),
    fillScanned: () => { fills++; return { ok: true, filled: [] }; } }) }) });
  const generating = page.run('generate');
  await settle();
  if (moment === 'generation') { key = 'form-b'; address.resolve({}); }
  const generated = await generating;
  if (moment === 'generation') assert.deepEqual(generated, { ok: false, reason: 'stale' });
  else {
    assert.equal(generated.ok, true);
    if (moment === 'scan') key = 'form-b';
    const scanned = await page.run('scan');
    if (moment === 'scan') assert.deepEqual(scanned, { ok: false, reason: 'stale' });
    else { assert.equal(scanned.ok, true); key = 'form-b'; }
    assert.deepEqual(await page.run('fill'), { ok: false, reason: 'stale' });
  }
  assert.equal(fills, 0);
});

test('popup epoch mismatch, legacy protocol and extra fields cannot scan, generate or fill', async context => {
  let scans = 0;
  let fills = 0;
  let generated = 0;
  const page = await open(context, { html: '<form></form>', session: stubSession(),
    loadFeatures: () => features({ generateCandidate: () => { generated += 1; return {}; },
      analyzer: stubAnalyzer({ scanDocument: () => { scans += 1; return { ok: true, fields: [], skipped: [] }; }, fillScanned: () => { fills += 1; return { ok: true, filled: [] }; } }) }) });
  for (const action of ['generate', 'scan', 'fill', 'state']) {
    assert.equal((await page.run(action, {}, 'epoch-2')).reason, 'stale-document');
    assert.equal((await page.run(action, {}, null)).ok, false);
    assert.equal((await page.run(action, {}, 'epoch-1', { extra: true })).ok, false);
  }
  assert.equal((await page.onMessage.call({ protocol: 2, type: 'page-action', action: 'scan', args: {} }, page.sender)).ok, false);
  assert.equal((await page.onMessage.call({ protocol: 4, type: 'page-action', action: 'scan', args: {}, documentEpoch: 'epoch-1' }, { ...page.sender, id: 'other' })).ok, false);
  assert.equal((await page.onMessage.call({ protocol: 4, type: 'page-action', action: 'scan', args: {}, documentEpoch: 'epoch-1' }, { ...page.sender, url: 'http://localhost:8769/popup.html' })).ok, false);
  assert.equal((await page.run('scan', { other: 1 })).ok, false);
  assert.deepEqual([scans, fills, generated], [0, 0, 0]);
  assert.equal((await page.run('state')).ok, true);
});

test('a later response that changes the document epoch stops the page and discards the manual candidate', async context => {
  let epoch = 'epoch-1';
  let closed = 0;
  let fills = 0;
  const page = await open(context, { html: '<form></form>',
    session: () => ({ authorize: async () => allowed(basePolicy(), epoch), requestAddress: async () => ({}), close() { closed += 1; } }),
    loadFeatures: () => features({ analyzer: stubAnalyzer({ scanDocument: () => ({ ok: true, fields: [], skipped: [] }), fillScanned: () => { fills += 1; return { ok: true, filled: [] }; } }) }) });
  assert.equal((await page.run('generate')).ok, true);
  assert.equal((await page.run('scan')).ok, true);
  epoch = 'epoch-2';
  assert.equal((await page.run('fill')).reason, 'stale-document');
  assert.equal(fills, 0);
  assert.equal(closed, 1);
  assert.equal(page.onMessage.registered, false);
});

test('a stop destroys the controller and analyzer work before the acknowledgement and rejects the confirmed fill', async context => {
  const page = connectedPage(context, { confirm: ({ emit }) => { emit({ protocol: 4, type: 'stop', stopId: 'epoch:stop:1' }); return true; } });
  const { destroyed } = await install(page);
  await settle();
  const order = page.log.filter(item => ['confirm', 'controller-destroy', 'stop-ack', 'disconnect'].includes(item));
  assert.deepEqual(order, ['confirm', 'controller-destroy', 'stop-ack']);
  assert.deepEqual(page.port.posted.at(-1), { protocol: 4, type: 'stop-ack', stopId: 'epoch:stop:1' });
  assert.equal(destroyed(), 1);
  assert.equal(page.writes.length, 0);
  assert.equal(page.log.filter(item => item === 'generate').length, 1);
  assert.ok([...page.document.querySelectorAll('input')].every(input => input.value === ''));
  assert.equal(page.log.includes('disconnect'), false);
});

test('an existing value survives teardown and a stop after fill never clears page input', async context => {
  const page = connectedPage(context);
  const { destroyed } = await install(page);
  await settle();
  assert.equal(page.document.querySelector('#family').value !== '', true);
  const filled = page.document.querySelector('#family').value;
  const writes = page.writes.length;
  page.emit({ protocol: 4, type: 'stop', stopId: 'epoch:stop:1' });
  assert.equal(page.document.querySelector('#family').value, filled);
  assert.equal(page.writes.length, writes);
  assert.ok(destroyed() >= 1);
});

test('an exclusion that arrives while authorization is held produces no generation, no fill and no new request', async context => {
  const page = connectedPage(context);
  page.port.hold = true;
  const installing = install(page);
  await settle();
  assert.equal(page.log.filter(item => item === 'generate').length, 0);
  page.emit({ protocol: 4, type: 'stop', stopId: 'epoch:stop:1' });
  for (const held of page.port.held.splice(0)) page.answer(held);
  await settle();
  assert.equal(page.log.filter(item => item === 'generate').length, 0);
  assert.equal(page.writes.length, 0);
  await installing;
  assert.equal(page.port.posted.filter(item => item.type === 'authorize').length, 1);
});

test('a stopped document cannot resume after a same-URL pageshow, a stray response or a reconnect attempt', async context => {
  const page = connectedPage(context, { policy: basePolicy() });
  await install(page);
  await settle();
  const connects = [];
  page.browserApi.runtime.connect = () => { connects.push(1); return page.port; };
  page.emit({ protocol: 4, type: 'stop', stopId: 'epoch:stop:1' });
  const posted = page.port.posted.length;
  page.dom.window.dispatchEvent(new page.dom.window.PageTransitionEvent('pageshow', { persisted: true }));
  page.dom.window.dispatchEvent(new page.dom.window.PageTransitionEvent('pagehide', { persisted: true }));
  page.emit({ protocol: 4, type: 'response', requestId: 1, ...allowed(basePolicy()) });
  assert.equal(page.port.posted.length, posted);
  assert.deepEqual(connects, []);
  assert.equal(page.browserApi.runtime.onMessage.registered, false);
});

test('a background disconnect and a pagehide tear down without any acknowledgement', async context => {
  for (const condition of ['disconnect', 'pagehide']) {
    const page = connectedPage(context, { policy: basePolicy() });
    const { destroyed } = await install(page);
    await settle();
    if (condition === 'disconnect') for (const listener of [...page.port.listeners.disconnect]) listener();
    else page.dom.window.dispatchEvent(new page.dom.window.PageTransitionEvent('pagehide', { persisted: true }));
    assert.equal(destroyed(), 1, condition);
    assert.equal(page.port.posted.some(message => message.type === 'stop-ack'), false, condition);
    assert.equal(page.browserApi.runtime.onMessage.registered, false, condition);
  }
});

test('a held trusted focus never fills after the policy turns into an exclusion at the final check', async context => {
  const page = connectedPage(context, { policy: basePolicy({ trigger: 'load' }), confirm: ({ port }) => { port.excluded = true; return true; } });
  const originalPost = page.port.postMessage;
  page.port.postMessage = message => {
    if (page.port.excluded && message.type === 'authorize') {
      page.port.posted.push(message);
      queueMicrotask(() => page.emit({ protocol: 4, type: 'response', requestId: message.requestId, ok: false, reason: 'site-excluded' }));
      return;
    }
    originalPost(message);
  };
  await install(page);
  await settle();
  assert.equal(page.log.filter(item => item === 'confirm').length, 1);
  assert.equal(page.writes.length, 0);
});

for (const failure of ['origin', 'epoch']) test(`canceled begin response with wrong ${failure} cannot terminate the replacement gesture`, async context => {
  const page = connectedPage(context, { policy: basePolicy({ trigger: 'focus' }) });
  const { destroyed } = await install(page);
  const touch = async selector => {
    const target = page.document.querySelector(selector);
    for (const type of ['pointerdown', 'focusin']) {
      const event = new page.dom.window.Event(type, { bubbles: true });
      Object.defineProperty(event, 'testTrusted', { value: true });
      target.dispatchEvent(event);
      if (type === 'pointerdown') target.focus();
    }
    await settle();
  };
  page.port.hold = true;
  await touch('#family');
  const obsolete = page.port.held.shift();
  assert.ok(obsolete);
  page.dom.window.dispatchEvent(new page.dom.window.Event('blur'));
  await touch('#username');
  page.emit({ protocol: 4, type: 'response', requestId: obsolete.requestId,
    ...allowed(basePolicy({ trigger: 'focus' }), failure === 'epoch' ? 'obsolete-epoch' : 'epoch-1'),
    ...(failure === 'origin' ? { origin: 'https://other.example' } : {}) });
  await settle();
  assert.equal(destroyed(), 0);
  assert.equal(page.port.held.length, 1, 'replacement authorization is no longer blocked by canceled work');
  page.port.hold = false;
  page.answer(page.port.held.shift());
  await settle();
  assert.equal(page.document.querySelector('#family').value, '検証');
  assert.equal(page.log.filter(item => item === 'generate').length, 1);
});

for (const owner of ['inline', 'manual']) test(`hidden ${owner} address request cannot block fresh foreground policy`, async context => {
  const page = connectedPage(context, { policy: basePolicy({ trigger: 'focus' }),
    markup: MARKUP.replace('</form>', '<input id="postal" autocomplete="postal-code"></form>') });
  const { result, destroyed } = await install(page);
  context.after(() => result?.destroy());
  const post = page.port.postMessage;
  let obsolete;
  page.port.postMessage = message => {
    if (message.type === 'address' && !obsolete) {
      obsolete = message;
      page.port.posted.push(message);
      page.log.push('address');
      return;
    }
    post(message);
  };
  let generation;
  if (owner === 'inline') await trustedPageTouch(page, '#family');
  else generation = page.browserApi.runtime.onMessage.call({ protocol: 4, type: 'page-action', action: 'generate', args: {}, documentEpoch: 'epoch-1' },
    { id: 'unit', url: page.browserApi.runtime.getURL('popup.html') });
  await settle();
  assert.ok(obsolete);
  for (const state of ['hidden', 'visible']) {
    Object.defineProperty(page.document, 'visibilityState', { configurable: true, value: state });
    page.document.dispatchEvent(new page.dom.window.Event('visibilitychange'));
    await settle();
  }
  await trustedPageTouch(page, '#username');
  assert.equal(page.log.filter(item => item === 'generate').length, 2);
  assert.equal(page.document.querySelector('#family').value, '検証');
  if (generation) assert.deepEqual(await generation, { ok: false, reason: 'stale' });
  const writes = page.writes.length;
  page.emit({ protocol: 4, type: 'response', requestId: obsolete.requestId, ok: true,
    address: { postalCode: '9999999', prefecture: 'obsolete', city: 'obsolete', town: 'obsolete' } });
  await settle();
  assert.equal(page.writes.length, writes);
  assert.equal(page.document.querySelector('#postal').value, '');
  assert.equal(destroyed(), 0);
});

for (const failure of ['origin', 'epoch']) test(`canceled startup ${failure} response cannot close the renewed real session`, async context => {
  const page = connectedPage(context, { policy: basePolicy({ trigger: 'focus' }) });
  page.port.hold = true;
  const installing = install(page);
  await settle();
  const obsolete = page.port.held.shift();
  assert.equal(obsolete.requestId, 1);
  for (const state of ['hidden', 'visible']) {
    Object.defineProperty(page.document, 'visibilityState', { configurable: true, value: state });
    page.document.dispatchEvent(new page.dom.window.Event('visibilitychange'));
    await settle();
  }
  page.emit({ protocol: 4, type: 'response', requestId: obsolete.requestId,
    ...allowed(basePolicy({ trigger: 'focus' })),
    ...(failure === 'origin' ? { origin: 'https://other.example' } : { documentEpoch: '' }) });
  await settle();
  assert.equal(page.log.includes('disconnect'), false);
  assert.equal(page.port.held.length, 1, 'foreground startup has its own unblocked request');
  assert.equal(page.port.held[0].requestId, 2);
  page.port.hold = false;
  page.answer(page.port.held.shift());
  const { result } = await installing;
  context.after(() => result?.destroy());
  assert.equal(page.browserApi.runtime.onMessage.registered, true);
  await trustedPageTouch(page, '#family');
  assert.equal(page.document.querySelector('#family').value, '検証');
});

for (const failure of ['origin', 'epoch']) test(`current startup ${failure} response still closes the real session`, async context => {
  const page = connectedPage(context, { policy: basePolicy({ trigger: 'focus' }) });
  page.port.hold = true;
  const installing = install(page);
  await settle();
  const request = page.port.held.shift();
  page.emit({ protocol: 4, type: 'response', requestId: request.requestId,
    ...allowed(basePolicy({ trigger: 'focus' })),
    ...(failure === 'origin' ? { origin: 'https://other.example' } : { documentEpoch: '' }) });
  const { result } = await installing;
  assert.equal(result, undefined);
  assert.equal(page.browserApi.runtime.onMessage.registered, false);
  assert.equal(page.log.includes('disconnect'), true);
  assert.equal(page.log.includes('generate'), false);
});

for (const stage of ['initial', 'fresh']) for (const failure of ['origin', 'epoch']) {
  test(`canceled manual ${stage} ${failure} response cannot close renewed inline work`, async context => {
    const page = connectedPage(context, { policy: basePolicy({ trigger: 'focus' }) });
    const { result, destroyed } = await install(page);
    context.after(() => result?.destroy());
    let authorizations = 0;
    page.port.holdRequest = request => request.type === 'authorize' && ++authorizations === (stage === 'initial' ? 1 : 2);
    const generation = page.browserApi.runtime.onMessage.call({ protocol: 4, type: 'page-action', action: 'generate', args: {}, documentEpoch: 'epoch-1' },
      { id: 'unit', url: page.browserApi.runtime.getURL('popup.html') });
    await settle();
    const obsolete = page.port.held.shift();
    assert.ok(obsolete);
    for (const state of ['hidden', 'visible']) {
      Object.defineProperty(page.document, 'visibilityState', { configurable: true, value: state });
      page.document.dispatchEvent(new page.dom.window.Event('visibilitychange'));
      await settle();
    }
    page.emit({ protocol: 4, type: 'response', requestId: obsolete.requestId,
      ...allowed(basePolicy({ trigger: 'focus' })),
      ...(failure === 'origin' ? { origin: 'https://other.example' } : { documentEpoch: '' }) });
    await settle();
    assert.equal(page.log.includes('disconnect'), false);
    assert.equal(destroyed(), 0);
    assert.equal((await generation).ok, false);
    await trustedPageTouch(page, '#family');
    assert.equal(page.document.querySelector('#family').value, '検証');
    assert.equal(page.log.filter(item => item === 'generate').length, stage === 'initial' ? 1 : 2);
  });
}

test('manual generation passes the approved password policy after form hints', async () => {
  const requested = [];
  const passwordPolicy = { length: 12, digits: true, lowercase: false, uppercase: true, symbols: false };
  const page = await open({ after() {} }, { session: () => ({ authorize: async () => allowed(basePolicy({ passwordPolicy })),
    requestAddress: async () => ({}), close() {} }), loadFeatures: () => features({
    analyzer: stubAnalyzer({ inspectDocument: document => ({ ...analyzer.inspectDocument(document), formEvidenceKey: 'k',
      generationOptions: Object.freeze({ passwordPolicy: { length: 8 } }) }) }),
    generateCandidate: options => { requested.push(options); return { username: 'u', password: 'p' }; } }) });
  assert.equal((await page.run('generate')).ok, true);
  assert.deepEqual(requested, [{ nameStyle: 'any', passwordPolicy }]);
});

const show = async (page, state) => {
  Object.defineProperty(page.document, 'visibilityState', { configurable: true, value: state });
  page.document.dispatchEvent(new page.dom.window.Event('visibilitychange'));
  await settle();
};

for (const trigger of ['load', 'focus']) test(`a tab opened in the background starts its ${trigger} trigger once shown`, async context => {
  const page = connectedPage(context, { policy: basePolicy({ trigger }) });
  Object.defineProperty(page.document, 'visibilityState', { configurable: true, value: 'hidden' });
  const { result } = await install(page);
  context.after(() => result?.destroy());
  await settle();
  assert.deepEqual([page.log, page.browserApi.runtime.onMessage.registered], [[], false]);
  await show(page, 'visible');
  if (trigger === 'focus') await trustedPageTouch(page, '#family');
  assert.equal(page.document.querySelector('#family').value, '検証');
  await show(page, 'hidden');
  await show(page, 'visible');
  assert.equal(page.log.filter(item => item === 'generate').length, 1);
});

test('a tab hidden before its visibilitychange event is delivered waits instead of stopping', async context => {
  const page = connectedPage(context);
  page.port.hold = true;
  const installing = install(page);
  await settle();
  Object.defineProperty(page.document, 'visibilityState', { configurable: true, value: 'hidden' });
  page.port.hold = false;
  page.answer(page.port.held.shift());
  await settle();
  assert.deepEqual([page.log.includes('disconnect'), page.log.includes('generate')], [false, false]);
  await show(page, 'hidden');
  await show(page, 'visible');
  const { result } = await installing;
  context.after(() => result?.destroy());
  assert.equal(page.document.querySelector('#family').value, '検証');
});

for (const ending of ['stop', 'disconnect', 'pagehide', 'destroy']) test(`a background tab ended by ${ending} never starts when shown`, async context => {
  const page = connectedPage(context);
  Object.defineProperty(page.document, 'visibilityState', { configurable: true, value: 'hidden' });
  const { result } = await install(page);
  if (ending === 'stop') page.emit({ protocol: 4, type: 'stop', stopId: 'epoch:stop:1' });
  else if (ending === 'disconnect') for (const listener of [...page.port.listeners.disconnect]) listener();
  else if (ending === 'pagehide') page.dom.window.dispatchEvent(new page.dom.window.PageTransitionEvent('pagehide', { persisted: true }));
  else result.destroy();
  await show(page, 'visible');
  assert.equal(page.port.posted.some(message => message.type === 'authorize'), false);
  assert.equal(page.browserApi.runtime.onMessage.registered, false);
  assert.equal(page.writes.length, 0);
});
