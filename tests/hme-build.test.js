import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { buildInlineScript, buildBackgroundScript } from '../extension/build.ts';
import { buildHmeScripts } from '../experimental/hme/build.ts';

test('experimental scripts are standalone, explicit and never change standard builders', () => {
  const profile = { kind: 'permission-scoped-https' };
  const before = [buildInlineScript({ profile }), buildBackgroundScript({ profile })];
  const result = buildHmeScripts({ profile });
  assert.match(result.inline, /ifakerx-hme-v1/);
  assert.match(result.background, /ifakerx-hme/);
  assert.match(result.inline, /captureRegistration/);
  assert.match(result.inline, /notifyStandardFill/);
  for (const script of Object.values(result)) {
    assert.doesNotThrow(() => new vm.Script(script));
    assert.doesNotMatch(script, /^\s*(?:import|export)\s/m);
    assert.doesNotMatch(script, /http:\/\/localhost|127\.0\.0\.1|debug-lan|debug-local/);
  }
  assert.deepEqual([buildInlineScript({ profile }), buildBackgroundScript({ profile })], before);
});

const listen = listeners => ({ addListener: listener => listeners.push(listener), removeListener() {} });

test('the built page script installs the anonymous address at once, before the standard page', async context => {
  const dom = new JSDOM('<form><input type=email><input type=password autocomplete=new-password></form>',
    { url: 'https://signup.example.org/register', runScripts: 'outside-only', pretendToBeVisual: true });
  context.after(() => dom.window.close());
  const connected = [];
  const event = listen([]);
  dom.window.browser = { runtime: { id: 'unit', onMessage: event, connect: ({ name }) => {
    connected.push(name);
    return { onMessage: event, onDisconnect: event, postMessage() {}, disconnect() {} };
  } } };
  dom.window.eval(buildHmeScripts({ profile: { kind: 'permission-scoped-https' } }).inline);
  // Nothing was awaited: the address is not installed behind a promise of the standard page.
  assert.equal(connected[0], 'ifakerx-hme-v1');
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(connected, ['ifakerx-hme-v1', 'ifakerx-page-v4']);
});

test('the built background serves the anonymous address port beside the standard one', context => {
  const dom = new JSDOM('', { url: 'safari-web-extension://unit/background.html', runScripts: 'outside-only' });
  context.after(() => dom.window.close());
  const connections = [];
  const event = listen([]);
  dom.window.browser = { runtime: { id: 'unit', getURL: name => `safari-web-extension://unit/${name}`, onMessage: event,
    onConnect: listen(connections), onInstalled: event, onStartup: event, sendNativeMessage: async () => ({}) },
  storage: { onChanged: event, local: { get: async () => ({}) } }, permissions: { onAdded: event, onRemoved: event, contains: async () => true },
  tabs: { get: async id => ({ id }), onUpdated: event, onRemoved: event },
  scripting: { getRegisteredContentScripts: async () => [], unregisterContentScripts: async () => {} } };
  dom.window.eval(buildHmeScripts({ profile: { kind: 'permission-scoped-https' } }).background);
  // One listener of the browser routes both ports, the standard one through the address runtime.
  assert.equal(connections.length, 1);
  let closed = 0;
  connections[0]({ name: 'unknown', disconnect: () => { closed += 1; } });
  assert.equal(closed, 1);
});
