import assert from 'node:assert/strict';

export const nativeModule = await import('../../extension/src/native-settings.ts').catch(() => ({}));
export const permissions = await import('../../extension/src/site-permissions.ts').catch(() => ({}));
export const background = await import('../../extension/src/background.ts').catch(() => ({}));
export const sessionModule = await import('../../extension/src/page-session.ts').catch(() => ({}));
export const { initializeOptions } = await import('../../extension/src/options.ts');

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const origin = 'https://example.org';
export const production = { kind: 'permission-scoped-https' };
export const POLICY_KEY = 'ifakerxSitePolicyV3';
export const LEGACY_KEY = 'ifakerxSiteSettings';
export const R1 = '11111111-1111-4111-8111-111111111111';
export const R2 = '22222222-2222-4222-8222-222222222222';
export const confirmed = (changes = {}) => ({ version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [], ...changes });
export const unconfirmed = () => confirmed({ scopeConfirmed: false });
export const settle = () => new Promise(resolve => setImmediate(resolve));
export const message = args => args[args.length - 1];
export const okReply = (request, settings = confirmed(), revision = R1) =>
  ({ protocol: 1, requestId: request.requestId, snapshot: { schemaVersion: 1, revision, policy: settings } });
// The source maps a validated snapshot to {state:'ok',settings,nativeRevision}.

export function env({ native, stored = {}, grants = [origin + '/*'] } = {}) {
  const calls = [];
  const data = structuredClone(stored);
  const reads = [];
  const browserApi = {
    runtime: { id: 'unit', getURL: name => 'safari-web-extension://unit/' + name,
      sendNativeMessage: native ? async (...args) => { calls.push(message(args)); return native(message(args), calls.length); } : undefined },
    storage: { local: {
      get: async keys => { reads.push(keys); return structuredClone(data); },
      set: async () => assert.fail('production must not write browser storage'),
    } },
    permissions: { contains: async ({ origins }) => origins.every(pattern => grants.includes(pattern)) },
    tabs: { get: async id => ({ id, url: origin + '/signup', active: true }) },
    scripting: { getRegisteredContentScripts: async () => [], unregisterContentScripts: async () => {} },
  };
  let n = 0;
  const authority = permissions.createSiteAuthority?.({ browserApi, profile: production, crypto: { randomUUID: () => 'id-' + (++n) },
    loadAddressCandidate: async () => ({ postalCode: '1000001', prefecture: '東京都', city: '千代田区', town: '千代田' }) });
  const port = (name = 'ifakerx-page-v4') => ({ name, messages: [], closed: 0,
    sender: { id: 'unit', frameId: 0, tab: { id: 1 }, url: origin + '/signup', documentId: 'd1' },
    postMessage(m) { this.messages.push(m); }, disconnect() { this.closed += 1; } });
  return { browserApi, authority, calls, reads, port };
}

export function cancellablePageSession(context) {
  const listeners = new Set();
  const posted = [];
  let invalidations = 0;
  const port = { onMessage: { addListener: listener => listeners.add(listener), removeListener: listener => listeners.delete(listener) },
    onDisconnect: { addListener() {}, removeListener() {} }, postMessage: request => posted.push(request), disconnect() {} };
  const session = sessionModule.createPageSession({ browserApi: { runtime: { connect: () => port } }, location: new URL(origin + '/signup'),
    onInvalidate: () => { invalidations++; } });
  context.after(() => session.close());
  const respond = (requestId, extra = {}) => {
    for (const listener of [...listeners]) listener({ protocol: 4, type: 'response', requestId, ok: true,
      origin, revision: 'revision-1', documentEpoch: 'epoch-1', policy: {}, ...extra });
  };
  return { session, posted, respond, get invalidations() { return invalidations; } };
}
