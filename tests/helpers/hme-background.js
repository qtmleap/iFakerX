import assert from 'node:assert/strict';
import { webcrypto, createHash } from 'node:crypto';
import { defaultSettings } from '../../extension/src/site-settings.ts';

export const SRC = 'https://signup.example.org/register';

export const ICLOUD = 'https://www.icloud.com/';

export const PROFILE_ID = crypto.randomUUID();

export const hex = c => c.repeat(64);

export const aliasDigest = address => createHash('sha256').update(`${hex('a')}\0${address}`).digest('hex');

export function rig({ enabled = true, claimFails = null, mainFails = null, hold = false, strict = false, confirmed = false } = {}) {
  const log = [], listeners = [], standard = [], removed = [], coreMessages = [];
  const siteRules = { schemaVersion: 1, revision: crypto.randomUUID(), excludedOrigins: [] };
  const prefs = { schemaVersion: 1, revision: crypto.randomUUID(), enabled };
  const tabs = new Map([[5, { id: 5, url: SRC, incognito: false, active: true }], [6, { id: 6, url: SRC, incognito: false, active: true }]]);
  let operation = { id: crypto.randomUUID(), origin: 'https://signup.example.org', label: '', salt: hex('a'), phase: confirmed ? 'confirmed' : 'prepared', ...(confirmed ? { digest: aliasDigest('x@icloud.com') } : {}) };
  operation.label = `iFakerX-hme-v1-${hex('b')}-${operation.id}`;
  const reply = () => ({ ok: true, protocol: 1, context: { profileId: PROFILE_ID }, operation: { ...operation } });
  const nativeClient = {
    readPreferences: async () => ({ context: { profileId: PROFILE_ID }, preferences: { ...prefs }, siteRules }),
    begin: async origin => { log.push('begin'); assert.equal(origin, operation.origin); return reply(); },
    claim: async (id, stage) => { log.push('claim:' + stage); if (claimFails === stage || (strict && !['prepared', 'generated'].includes(operation.phase))) throw new Error('invalid-transition'); operation.phase = stage === 'generate' ? 'generate-dispatched' : 'reserve-dispatched'; return reply(); },
    recordCandidate: async (id, digest) => { log.push('record'); operation.digest = digest; operation.phase = 'generated'; return reply(); },
    markUncertain: async (id, stage) => { log.push('uncertain:' + stage); operation.phase = 'needs-manual-review'; return reply(); },
    markConfirmed: async () => { log.push('confirmed'); operation.phase = 'confirmed'; return reply(); },
    readOperation: async () => { log.push('read-operation'); return reply(); }
  };
  const job = { phase: 'new', busy: false };
  const browserApi = {
    runtime: { id: 'ours', onConnect: { addListener: l => listeners.push(l) } },
    tabs: {
      get: async id => ({ ...tabs.get(id) }),
      create: async details => { log.push('create'); assert.deepEqual(details, { url: ICLOUD, active: true }); if (hold) await new Promise(r => setTimeout(r, 30)); tabs.set(9, { id: 9, url: ICLOUD, incognito: false, active: true }); return { id: 9 }; },
      remove: async id => { log.push('remove:' + id); tabs.delete(id); },
      update: async (id, props) => { log.push('update:' + id); Object.assign(tabs.get(id), props); },
      onUpdated: { addListener() {} }, onRemoved: { addListener: l => removed.push(l) }
    },
    permissions: { contains: async () => true },
    scripting: {
      executeScript: async ({ target, world, args: [command] }) => {
        assert.deepEqual(target, { tabId: 9, frameIds: [0] }); assert.equal(world, 'MAIN');
        log.push('main:' + (command.stage ?? command.type));
        if (mainFails === (command.stage ?? command.type)) throw new Error('boom');
        if (command.type === 'start') job.started = command.operation.phase;
        if (command.type === 'advance' && command.stage === 'list' && job.started === 'confirmed') { job.phase = 'verified'; job.digest = aliasDigest('x@icloud.com'); job.alias = 'x@icloud.com'; }
        else {
        const next = { validate: 'validated', list: 'ready', generate: 'generated', reserve: 'reserved', verify: 'verified' };
        if (command.type === 'advance') { job.phase = next[command.stage]; if (command.stage === 'generate') job.digest = aliasDigest('x@icloud.com'); if (command.stage === 'verify') job.alias = 'x@icloud.com'; }
        }
        return [{ frameId: 0, result: { ok: true, phase: job.phase, busy: false, ...(job.digest ? { digest: job.digest } : {}), ...(job.phase === 'verified' ? { alias: job.alias } : {}) } }];
      }
    }
  };
  const settings = defaultSettings();
  return { log, listeners, standard, removed, coreMessages, prefs, tabs, operation: () => operation, browserApi, nativeClient, nativeSettings: { read: async () => ({ state: 'ok', settings }) } };
}

export async function install(r) {
  const { installHmeBackground } = await import('../../experimental/hme/background.ts');
  installHmeBackground({ browserApi: r.browserApi, nativeClient: r.nativeClient, nativeSettings: r.nativeSettings,
    installStandard: api => { api.runtime.onConnect.addListener(port => { r.standard.push(port); port.onMessage.addListener(message => r.coreMessages.push(message)); }); } });
}

export function connect(r, { name = 'ifakerx-hme-v1', tab = 5, url = SRC, readOnlyEvents = false } = {}) {
  const messageListeners = [], disconnects = [], sent = [];
  const port = { name, sender: { id: 'ours', frameId: 0, url, tab: { id: tab } }, closed: false,
    disconnect() { this.closed = true; }, postMessage: m => sent.push(m),
    onMessage: { addListener: l => messageListeners.push(l) }, onDisconnect: { addListener: l => disconnects.push(l) } };
  if (readOnlyEvents) Object.freeze(port.onMessage);
  for (const l of r.listeners) l(port);
  let id = 0;
  port.call = async (type, extra = {}) => { const before = sent.length; id++; for (const l of messageListeners) await l({ protocol: 1, type, requestId: id, ...extra }); await new Promise(r => setTimeout(r, 0)); return sent[before]; };
  port.raw = async m => { for (const l of messageListeners) await l(m); };
  port.sent = sent; port.drop = () => disconnects.forEach(l => l());
  return port;
}

export async function settleTo(broker, phases) {
  let state;
  for (let i = 0; i < 30 && !phases.includes(state?.phase) && state?.ok !== false; i++) state = await broker.call('poll');
  return state;
}

export async function ready(r, { approve = true } = {}) {
  const source = connect(r);
  const begin = await source.call('begin');
  const broker = connect(r, { tab: 9, url: ICLOUD });
  await broker.call('begin');
  let state = await settleTo(broker, ['needs-creation', 'ready', 'failed']);
  if (approve && state?.phase === 'needs-creation') { await broker.call('approve-create'); state = await settleTo(broker, ['ready', 'failed']); }
  return { source, broker, token: begin.token, state };
}
