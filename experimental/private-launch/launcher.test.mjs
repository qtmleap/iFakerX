import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { launchOwnApp } from './launcher.mjs';

test('accepted native launch does not run URL fallback', async () => {
  const document = new JSDOM('<main></main>').window.document;
  let message;
  let fallbacks = 0;
  await launchOwnApp({ document, browser: { runtime: { sendNativeMessage: async (host, value) => {
    assert.equal(host, 'jp.qleap.ifakerx');
    message = value;
    return { accepted: true, stage: 'launch-returned' };
  } } }, fallback: () => { fallbacks += 1; } });
  assert.deepEqual(message, { channel: 'ifakerx-private-launch-probe', action: 'open-own-app', version: 1 });
  assert.equal(fallbacks, 0);
  assert.equal(document.documentElement.dataset.privateLaunch, 'launch-returned:true');
});

for (const outcome of ['rejected', 'disconnected', 'malformed']) {
  test(`${outcome} native launch uses the public scheme fallback`, async () => {
    const document = new JSDOM('<main></main>').window.document;
    const destinations = [];
    const browser = { runtime: { sendNativeMessage: async () => {
      if (outcome === 'disconnected') throw new Error('connection closed');
      return outcome === 'malformed' ? null : { accepted: false, stage: 'launch-returned' };
    } } };
    await launchOwnApp({ document, browser, fallback: value => destinations.push(value) });
    assert.deepEqual(destinations, ['jp.qleap.ifakerx://settings']);
  });
}
