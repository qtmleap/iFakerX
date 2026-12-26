import assert from 'node:assert/strict';

export const module = await import('../../extension/src/site-permissions.ts').catch(() => ({}));

export const KEY = 'ifakerxSitePolicyV3';

export const LEGACY_KEY = 'ifakerxSiteSettings';

export const profile = { kind: 'debug-local' };

export const origin = 'http://localhost';

export const confirmed = (changes = {}) => ({ version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [], ...changes });

export const override = (changes = {}) => ({ origin, trigger: 'focus', mode: 'confirm', autoApproved: false,
  fillPassword: false, fillTel: false, nameStyle: 'any', ...changes });

export const settle = () => new Promise(resolve => setImmediate(resolve));

export const legacyValue = { version: 2, sites: [{ origin, enabled: true, trigger: 'load', mode: 'auto', autoApproved: true }] };

export function fixture({ stored = confirmed(), grants = [origin + '/*'], scripts = [], legacy = false } = {}) {
  let data = stored === null ? {} : { [KEY]: structuredClone(stored) };
  if (legacy) data[LEGACY_KEY] = structuredClone(legacyValue);
  const registered = new Map(scripts.map(script => [script.id, structuredClone(script)]));
  const tabs = new Map([[1, { id: 1, url: origin + '/signup', active: true }], [2, { id: 2, url: origin + '/other', active: true }]]);
  const flags = { failRead: false, failWrite: false, mismatchWrite: false, hold: null, contains: null, failUnregister: false,
    requests: 0, writes: 0, tabReads: 0 };
  const browserApi = {
    runtime: { id: 'unit-extension', getURL: filename => 'safari-web-extension://unit/' + filename },
    storage: { local: {
      get: async () => { if (flags.failRead) throw new Error('read-failure'); return structuredClone(data); },
      set: async value => {
        flags.writes += 1;
        if (flags.hold) await flags.hold;
        if (flags.failWrite) throw new Error('disk-failure');
        const next = structuredClone(value);
        if (flags.mismatchWrite) next[KEY].excludedOrigins = [];
        data = { ...data, ...next };
      },
    } },
    permissions: {
      contains: async ({ origins }) => flags.contains ? flags.contains(origins) : origins.every(pattern => grants.includes(pattern)),
      getAll: async () => assert.fail('getAll is never an authorization source'),
      request: async () => { flags.requests += 1; return true; },
    },
    tabs: { get: async id => { flags.tabReads += 1; const tab = tabs.get(id); if (!tab) throw new Error('no-tab'); return { ...tab }; } },
    scripting: {
      getRegisteredContentScripts: async () => [...registered.values()],
      unregisterContentScripts: async ({ ids }) => { if (flags.failUnregister) throw new Error('cleanup-failure'); for (const id of ids) registered.delete(id); },
      registerContentScripts: () => assert.fail('registration is retired'),
      executeScript: () => assert.fail('injection is never used'),
    },
  };
  let uuid = 0;
  const create = (extra = {}) => module.createSiteAuthority({ browserApi, profile, crypto: { randomUUID: () => 'id-' + (++uuid) },
    loadAddressCandidate: async () => ({ postalCode: '1000001', prefecture: '東京都', city: '千代田区', town: '千代田', secret: 'discard' }), ...extra });
  const authority = create();
  const ui = { id: 'unit-extension', url: browserApi.runtime.getURL('options.html') };
  const popup = { id: 'unit-extension', url: browserApi.runtime.getURL('popup.html') };
  const port = (tab = 1, url = origin + '/signup', documentId = 'document-' + tab) => ({ name: 'ifakerx-page-v4', closed: 0, messages: [],
    sender: { id: 'unit-extension', frameId: 0, tab: { id: tab }, url, documentId },
    postMessage(message) { this.messages.push(message); }, disconnect() { this.closed += 1; } });
  const bind = (tab = 1, url = origin + '/signup') => { const page = port(tab, url); return { page, context: authority.bindDocument(page) }; };
  const stopsOf = page => page.messages.filter(message => message.type === 'stop');
  const change = async (command, sender = ui) => authority.changePolicy({ ...command, expectedRevision: (await authority.getState()).revision }, sender);
  return { authority, create, browserApi, flags, tabs, registered, ui, popup, port, bind, stopsOf, change,
    read: () => data, replace: value => { data = value === undefined ? {} : { [KEY]: structuredClone(value) }; } };
}

export const defaultsFor = (changes = {}) => ({ trigger: 'focus', mode: 'auto', autoApproved: true, fillPassword: true, fillTel: true, nameStyle: 'neutral', ...changes });
