import test from 'node:test';
import assert from 'node:assert/strict';

test('native HME client validates the independent envelope and never retries a timed-out claim', async () => {
  const { createHmeNativeClient } = await import('../experimental/hme/native-client.ts');
  let calls = 0;
  const profileId = crypto.randomUUID();
  const preferences = { schemaVersion: 1, revision: crypto.randomUUID(), enabled: false };
  const browserApi = { runtime: { sendNativeMessage: async (app, body) => { calls++; return { ok: true, protocol: 1, requestId: body.requestId, context: { profileId }, preferences }; } } };
  const client = createHmeNativeClient({ browserApi });
  assert.deepEqual((await client.readPreferences()).preferences, preferences);
  browserApi.runtime.sendNativeMessage = async () => { calls++; return new Promise(() => {}); };
  await assert.rejects(createHmeNativeClient({ browserApi, timeoutMs: 10 }).claim(crypto.randomUUID(), 'generate'), /native-timeout/);
  assert.equal(calls, 2);
  browserApi.runtime.sendNativeMessage = async (app, body) => ({ ok: true, protocol: 1, requestId: body.requestId, context: { profileId: 'default' }, preferences });
  assert.equal((await client.readPreferences()).context.profileId, 'default');
  for (const invalid of ['DEFAULT', '', 'missing', null, 1]) {
    browserApi.runtime.sendNativeMessage = async (app, body) => ({ ok: true, protocol: 1, requestId: body.requestId, context: { profileId: invalid }, preferences });
    await assert.rejects(client.readPreferences(), /invalid-reply/);
  }
});
