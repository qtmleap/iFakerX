// The native messages behind one anonymous email, through the real clients: how many there are, and that a change before any of them is noticed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings } from '../extension/src/site-settings.ts';
import { installHmeBackground } from '../experimental/hme/selected-background.ts';

const origin = 'https://signup.example.org';
const alias = 'fixture.alias@icloud.com', other = 'other.alias@icloud.com';
const event = () => {
  const listeners = [];
  return { addListener: listener => listeners.push(listener), emit: (...values) => Promise.all(listeners.map(listener => listener(...values))) };
};
const ELIGIBILITY = ['get-preferences', 'get-settings', 'get-selected', 'get-settings'];
const FILL = ['get-preferences', 'get-settings', 'get-selected pinned'];
const SEQUENCE = [...ELIGIBILITY, ...FILL];

// Answers like the native stores do: a selection is one transaction, and one with pinned revisions is refused when any has moved.
async function attempt({ at = 0, change = () => {}, pins = true } = {}) {
  const revision = () => crypto.randomUUID();
  const state = { profileId: 'default', enabled: true, preferences: revision(), catalog: revision(), alias, rules: revision(), excluded: [],
    policy: revision(), settings: defaultSettings(), granted: true, tab: { id: 1, url: origin + '/register', active: true, incognito: false } };
  const sent = [];
  const sendNativeMessage = async (application, message) => {
    const pinned = Object.hasOwn(message, 'catalogRevision');
    sent.push(message.operation + (pinned ? ' pinned' : ''));
    if (sent.length === at) change(state, revision);
    const { requestId, operation } = message;
    if (operation === 'get-settings') return { protocol: 1, requestId, snapshot: { schemaVersion: 1, revision: state.policy, policy: structuredClone(state.settings) } };
    const reply = { protocol: 1, requestId, ok: true, context: { profileId: state.profileId } };
    const preferences = { schemaVersion: 1, revision: state.preferences, enabled: state.enabled };
    const siteRules = { schemaVersion: 1, revision: state.rules, excludedOrigins: [...state.excluded] };
    if (operation === 'get-preferences') return { ...reply, preferences, siteRules };
    if (pins && pinned && (message.catalogRevision !== state.catalog || message.preferencesRevision !== state.preferences || message.siteRulesRevision !== state.rules))
      return { protocol: 1, requestId, ok: false, reason: 'settings-changed' };
    return { ...reply, selection: { revision: state.catalog, preferences, siteRules, alias: state.enabled ? state.alias : null } };
  };
  const browserApi = { runtime: { id: 'ours', onConnect: event(), sendNativeMessage }, permissions: { contains: async () => state.granted },
    tabs: { get: async () => ({ ...state.tab }), onUpdated: event(), onRemoved: event() } };
  installHmeBackground({ browserApi, profile: { kind: 'permission-scoped-https' } });
  const posted = [];
  const port = { name: 'ifakerx-hme-v1', sender: { id: 'ours', frameId: 0, tab: { id: 1 }, url: origin + '/register' },
    onMessage: event(), onDisconnect: event(), postMessage: value => posted.push(value), disconnect() {} };
  await browserApi.runtime.onConnect.emit(port);
  await port.onMessage.emit({ protocol: 1, type: 'eligibility', requestId: 1 });
  await port.onMessage.emit({ protocol: 1, type: 'selected-fill', requestId: 2 });
  return { sent, posted, disclosed: posted.some(reply => 'alias' in reply), text: JSON.stringify(posted) };
}

test('one anonymous email takes seven native messages and ends with the pinned one', async () => {
  const { sent, posted } = await attempt();
  assert.deepEqual(sent, SEQUENCE);
  assert.deepEqual([posted[0].ok, 'alias' in posted[0], posted[1].alias], [true, false, alias]);
});

// `since` is the first message after the one that first showed the value. Before that, the change is simply the state that was found.
const CHANGES = {
  'the address': { since: 4, change: (state, revision) => { state.alias = other; state.catalog = revision(); } },
  'the catalog alone': { since: 4, change: (state, revision) => { state.catalog = revision(); } },
  'the preferences': { since: 2, change: (state, revision) => { state.preferences = revision(); } },
  'the site rules': { since: 2, change: (state, revision) => { state.rules = revision(); } },
  'the profile': { since: 2, change: state => { state.profileId = crypto.randomUUID(); } },
  'switching off': { since: 1, change: (state, revision) => { state.enabled = false; state.preferences = revision(); } },
  'excluding the site': { since: 1, change: (state, revision) => { state.excluded = [origin]; state.rules = revision(); } },
  'excluding the site under the old revision': { since: 1, change: state => { state.excluded = [origin]; } },
  // The disclosing message is the last one, so the policy is read right before it.
  'the policy': { since: 3, until: 6, change: (state, revision) => { state.policy = revision(); } },
  'excluding the site in the policy': { since: 1, until: 6, change: (state, revision) => { state.settings.excludedOrigins = [origin]; state.policy = revision(); } },
  'withdrawing the permission': { since: 1, until: 6, change: state => { state.granted = false; } },
  'leaving the tab': { since: 1, until: 6, change: state => { state.tab.active = false; } },
};

test('a change before any native message of the sequence never discloses the address', async () => {
  for (const [name, { since, until = SEQUENCE.length, change }] of Object.entries(CHANGES)) {
    for (let at = since; at <= until; at++) {
      const { disclosed, text, sent } = await attempt({ at, change });
      assert.ok(sent.length >= at, `${name}, message ${at}: the change happened`);
      assert.deepEqual([disclosed, text.includes(alias), text.includes(other)], [false, false, false], `${name}, message ${at}`);
    }
  }
});

test('the background compares the disclosing reply itself, even if the native store ignored the pins', async () => {
  for (const name of ['the address', 'the catalog alone', 'the preferences', 'the site rules', 'the profile', 'switching off', 'excluding the site', 'excluding the site under the old revision']) {
    const { disclosed, sent } = await attempt({ at: SEQUENCE.length, change: CHANGES[name].change, pins: false });
    assert.deepEqual([disclosed, sent.length], [false, SEQUENCE.length], name);
  }
});

test('a refused fill never reaches the disclosing message', async () => {
  for (const name of ['the preferences', 'the policy', 'excluding the site', 'withdrawing the permission'])
    assert.equal((await attempt({ at: 5, change: CHANGES[name].change })).sent.includes('get-selected pinned'), false, name);
});
