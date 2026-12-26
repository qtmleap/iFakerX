import { PROFILE } from '../../release/location-profile.ts';
import { createNativeSettings } from '../../extension/src/native-settings.ts';
import { createHmeNativeClient } from './native-client.ts';
import { createHmeAuthority } from './authority.ts';
import { icloudJob } from './icloud-job.ts';
import { BEFORE_RESERVE, close, CORE_PORT, exact, HASH, HME_PORT, HOLD_MAX, HOLD_MS, HOLD_QUEUE_MAX, ICLOUD, originOf, reasonOf,
  TTL_MS, TYPES, UUID } from './protocol.ts';
import type { ConnectListener, PortLike, PortMessageListener } from '../../extension/src/browser-types.ts';
import type { BrokerJob, BrokerPhase, BrokerRequestType, ClaimStage, HeldPort, HmeAuthorizeOptions, HmeBackgroundOptions,
  HmeDocumentContext, HmeNativeClient, HmeRequest, IcloudCommand, IcloudPhase, IcloudSnapshot, IcloudStage, JournalOperation,
  JournalPhase, JournalReply } from './types.ts';

type Role = 'source' | 'broker';
type BrokerMessage = HmeRequest<BrokerRequestType> & { token?: string };

export function installHmeBackground({ browserApi = globalThis.browser!, installStandard, profile = PROFILE,
  nativeClient = createHmeNativeClient({ browserApi }), nativeSettings = createNativeSettings({ browserApi, profile }) }: HmeBackgroundOptions<HmeNativeClient> = {}) {
  const standard: ConnectListener[] = [];
  const runtime = new Proxy(browserApi.runtime, { get: (target: any, key) => key === 'onConnect' ? { addListener: (listener: ConnectListener) => { standard.push(listener); } }
    : typeof target[key] === 'function' ? target[key].bind(target) : target[key] });
  const facade = new Proxy(browserApi, { get: (target: any, key) => key === 'runtime' ? runtime : target[key] });
  const result = installStandard?.(facade);
  const authority = createHmeAuthority({ browserApi, profile, readPreferences: () => nativeClient.readPreferences(), readPolicy: () => nativeSettings.read() });
  const byTab = new Map<number, BrokerJob>(), tokens = new Map<string, BrokerJob>(), brokers = new Map<number, BrokerJob>();
  const locks = new Map<string, BrokerJob>(), held = new Set<HeldPort>();
  let creating = 0;

  const need = async (context: HmeDocumentContext, options?: HmeAuthorizeOptions) => { const auth = await authority.authorize(context, options); if (!auth.ok) throw new Error(auth.reason); return auth; };
  const publicPhase = (job: BrokerJob): BrokerPhase => job.phase === 'ready' || job.phase === 'failed' ? job.phase : job.awaiting ? 'needs-creation' : 'pending';
  const pendingJob = (job: BrokerJob) => job.phase === 'pending' && tokens.get(job.token) === job && byTab.get(job.sourceTabId) === job && Date.now() < job.expires;
  const ensurePending = (job: BrokerJob) => { if (!pendingJob(job)) throw new Error('expired'); };
  const brokerTab = async (job: BrokerJob, allowPending = false) => {
    const tab = await browserApi.tabs.get(job.brokerTabId!);
    const root = (value: string | undefined) => typeof value === 'string' && value.split('#')[0] === ICLOUD + '/';
    const blank = tab?.url === '' || tab?.url === 'about:blank';
    return tab?.id === job.brokerTabId && tab.incognito === false && (root(tab.url) || allowPending && blank && root(tab.pendingUrl)) ? tab : null;
  };
  const refocus = async (job: BrokerJob) => {
    const tab = await browserApi.tabs.get(job.sourceTabId);
    if (tab?.id !== job.sourceTabId || tab.incognito !== false || tab.url?.split('#')[0] !== job.sourceUrl.split('#')[0]) return;
    const broker = await brokerTab(job);
    if (broker?.active === true && job.phase === 'ready' && tokens.get(job.token) === job && Date.now() < job.expires) await browserApi.tabs.update(job.sourceTabId, { active: true });
  };
  const removeBroker = (job: BrokerJob, attempt = 0) => {
    if (!Number.isInteger(job.brokerTabId) || job.brokerClosed || job.brokerClosing || job.cleanupTimer) return;
    job.brokerClosing = true;
    (async () => {
      const tab = await brokerTab(job, true);
      if (!tab) {
        const current = await browserApi.tabs.get(job.brokerTabId!);
        if (attempt < 3 && current?.id === job.brokerTabId && current.incognito === false && (current.url === '' || current.url === 'about:blank')) {
          job.cleanupTimer = setTimeout(() => { job.cleanupTimer = undefined; removeBroker(job, attempt + 1); }, 150);
          job.cleanupTimer.unref?.();
        }
        return;
      }
      job.brokerClosed = true;
      await browserApi.tabs.remove(job.brokerTabId!);
    })().catch(() => {}).finally(() => { job.brokerClosing = false; });
  };

  async function main(job: BrokerJob, command: IcloudCommand) {
    const results = await browserApi.scripting.executeScript({ target: { tabId: job.brokerTabId!, frameIds: [0] }, world: 'MAIN', func: icloudJob, args: [command] });
    const entry = Array.isArray(results) && results.length === 1 ? results[0] : null;
    if (!entry || (entry.frameId !== undefined && entry.frameId !== 0) || (entry.documentId !== undefined && entry.documentId !== job.brokerCtx?.documentId) ||
        !entry.result || typeof entry.result !== 'object') throw new Error('broker-unavailable');
    return entry.result;
  }

  function fail(job: BrokerJob) {
    if (job.phase === 'failed') return;
    const uncertain = job.uncertain ?? [];
    job.phase = 'failed'; job.alias = undefined; job.uncertain = null; job.awaiting = false;
    if (job.started) main(job, { type: 'dispose', operationId: job.operation!.id, documentEpoch: job.brokerCtx!.documentEpoch }).catch(() => {});
    (async () => { for (const stage of uncertain) { try { await nativeClient.markUncertain(job.operation!.id, stage); } catch {} } })();
    removeBroker(job);
  }
  function drop(job: BrokerJob) {
    fail(job); clearTimeout(job.timer); tokens.delete(job.token);
    if (locks.get(job.lockKey) === job) locks.delete(job.lockKey);
    if (byTab.get(job.sourceTabId) === job) byTab.delete(job.sourceTabId);
    if (brokers.get(job.brokerTabId!) === job) brokers.delete(job.brokerTabId!);
    removeBroker(job);
  }

  async function prepare(job: BrokerJob, ctx: HmeDocumentContext) {
    const nativeOperation = async (call: () => Promise<JournalReply>) => {
      const reply = await call();
      if (reply.context.profileId !== job.profileId) throw new Error('profile-mismatch');
      return reply.operation;
    };
    let operation = await nativeOperation(() => nativeClient.begin(job.origin));
    for (const other of tokens.values()) if (other !== job && other.operation?.id === operation.id) throw new Error('invalid-request');
    if (operation.phase === 'reserve-dispatched') operation = await nativeOperation(() => nativeClient.markUncertain(operation.id, 'reserve'));
    if (['generate-dispatched', 'generated'].includes(operation.phase)) operation = await nativeOperation(() => nativeClient.markUncertain(operation.id, 'generate'));
    const prepared = operation.phase === 'prepared';
    if (!prepared && !(['confirmed', 'needs-manual-review'].includes(operation.phase) && operation.digest)) throw new Error('unsupported-operation');
    job.operation = operation; job.plan = prepared ? BEFORE_RESERVE : ['validate', 'list']; job.index = 0; job.awaiting = false; job.approved = false;
    await need(ctx, { active: true, revision: job.revision, profileId: job.profileId });
    ensurePending(job);
    creating++;
    try {
      const tab = await browserApi.tabs.create({ url: ICLOUD + '/', active: true });
      if (!Number.isSafeInteger(tab?.id)) throw new Error('broker-unavailable');
      job.brokerTabId = tab.id;
      if (!pendingJob(job)) { removeBroker(job); throw new Error('expired'); }
      brokers.set(tab.id!, job);
    } finally { creating--; release(); }
  }

  async function sourceBegin(ctx: HmeDocumentContext) {
    const auth = await need(ctx, { active: true });
    const previous = byTab.get(ctx.tabId);
    if (previous?.sourceCtx === ctx && previous.phase !== 'failed') return { token: previous.token, phase: publicPhase(previous), expiresAt: previous.expires };
    if (previous) drop(previous);
    const lockKey = `${auth.profileId}\0${ctx.origin}`;
    if (locks.has(lockKey)) throw new Error('invalid-request');
    const job: BrokerJob = { lockKey, sourceCtx: ctx, sourceTabId: ctx.tabId, sourceUrl: ctx.url, sourceDocumentId: ctx.documentId, origin: ctx.origin, profileId: auth.profileId, revision: auth.preferences.revision,
      token: crypto.randomUUID(), phase: 'pending', expires: Date.now() + TTL_MS, confirmed: false, started: false, sent: false, working: false };
    byTab.set(ctx.tabId, job); tokens.set(job.token, job); locks.set(lockKey, job);
    job.timer = setTimeout(() => drop(job), TTL_MS); job.timer.unref?.();
    try { await prepare(job, ctx); } catch (error) { drop(job); throw error; }
    return { token: job.token, phase: 'pending', expiresAt: job.expires };
  }

  function sourceJob(token: string, ctx: HmeDocumentContext) {
    const job = tokens.get(token);
    if (!job || job.sourceTabId !== ctx.tabId || job.sourceUrl !== ctx.url || job.sourceDocumentId !== ctx.documentId) throw new Error('invalid-token');
    if (Date.now() >= job.expires) { drop(job); throw new Error('expired'); }
    return job;
  }

  async function advance(job: BrokerJob) {
    const operation = job.operation!, epoch = job.brokerCtx!.documentEpoch, scope = { revision: job.revision, profileId: job.profileId };
    const nativeOperation = async (call: () => Promise<JournalReply>, expectedPhase: JournalPhase, expectedDigest?: string): Promise<JournalOperation> => {
      const reply = await call();
      if (reply.context.profileId !== job.profileId || reply.operation.id !== operation.id || reply.operation.origin !== job.origin) throw new Error('profile-mismatch');
      if (reply.operation.phase !== expectedPhase || expectedDigest && reply.operation.digest !== expectedDigest) throw new Error('invalid-transition');
      return reply.operation;
    };
    ensurePending(job);
    await need(job.brokerCtx!, { ...scope, active: true });
    ensurePending(job);
    await need(job.sourceCtx, scope);
    ensurePending(job);
    if (!job.started) {
      const { id, label, salt, phase, digest } = operation;
      const result = await main(job, { type: 'start', operation: { id, label, salt, phase, ...(digest ? { digest } : {}) }, documentEpoch: epoch, expiresAt: job.expires });
      if (!result.ok) return fail(job);
      ensurePending(job);
      job.started = true; return;
    }
    const stage = job.plan![job.index!];
    if (!job.sent) {
      const command: Extract<IcloudCommand, { type: 'advance' }> = { type: 'advance', operationId: operation.id, documentEpoch: epoch, stage };
      if (stage === 'generate' || stage === 'reserve') {
        if (!job.approved) throw new Error('invalid-transition');
        job.uncertain = stage === 'reserve' ? ['generate', 'reserve'] : ['generate'];
        await nativeOperation(async () => {
          try { return await nativeClient.claim(operation.id, stage); } catch (error) { if ((error as Error | undefined)?.message === 'invalid-transition') job.uncertain = null; throw error; }
        }, stage + '-dispatched' as JournalPhase);
        job.uncertain = stage === 'reserve' ? ['reserve'] : ['generate'];
        if (!pendingJob(job)) { try { await nativeClient.markUncertain(operation.id, stage); } catch {} ensurePending(job); }
        await need(job.sourceCtx, scope);
        ensurePending(job);
        await need(job.brokerCtx!, { ...scope, active: true });
        ensurePending(job);
        command.permit = { id: crypto.randomUUID(), stage, operationId: operation.id, documentEpoch: epoch };
      }
      job.sent = true;
      ensurePending(job);
      let result: IcloudSnapshot | null = null;
      try { result = await main(job, command); } catch {}
      if (!result?.ok) fail(job);
      return;
    }
    const result = await main(job, { type: 'read', operationId: operation.id, documentEpoch: epoch });
    ensurePending(job);
    if (result.busy === true && result.ok) return;
    const verified = stage === 'verify' || (stage === 'list' && operation.phase !== 'prepared');
    const expected = ({ validate: 'validated', list: verified ? 'verified' : 'ready', generate: 'generated', reserve: 'reserved', verify: 'verified' } satisfies Record<IcloudStage, IcloudPhase>)[stage];
    if (!result.ok || result.phase !== expected) return fail(job);
    if (stage === 'generate') {
      if (!HASH.test(result.digest!)) return fail(job);
      await nativeOperation(() => nativeClient.recordCandidate(operation.id, result.digest!), 'generated', result.digest);
      ensurePending(job);
    }
    if (verified) {
      if (!HASH.test(result.digest!) || typeof result.alias !== 'string' || result.alias.length > 254 ||
          !/^[a-zA-Z0-9._+-]+@(icloud\.com|private\.icloud\.com|privaterelay\.appleid\.com)$/.test(result.alias) ||
          (operation.digest && result.digest !== operation.digest)) return fail(job);
      const digestBytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${operation.salt}\0${result.alias}`));
      if (Array.from(new Uint8Array(digestBytes), value => value.toString(16).padStart(2, '0')).join('') !== result.digest) return fail(job);
      ensurePending(job);
      await nativeOperation(() => nativeClient.markConfirmed(operation.id, result.digest!), 'confirmed', result.digest);
      ensurePending(job);
      job.uncertain = null;
      await need(job.sourceCtx, scope);
      ensurePending(job);
      await main(job, { type: 'dispose', operationId: operation.id, documentEpoch: epoch }).catch(() => {});
      ensurePending(job);
      job.alias = result.alias; job.digest = result.digest; job.phase = 'ready';
      await refocus(job);
      return;
    }
    job.index!++; job.sent = false;
    if (stage === 'list' && operation.phase === 'prepared') job.awaiting = true;
  }

  async function approveCreate(job: BrokerJob, ctx: HmeDocumentContext) {
    const scope = { revision: job.revision, profileId: job.profileId };
    const exactState = () => pendingJob(job) && brokers.get(ctx.tabId) === job && job.brokerCtx === ctx && job.awaiting === true && !job.approved && !job.working && !job.sent &&
      job.started && job.operation!.phase === 'prepared' && job.index === 2 && job.plan![job.index] === 'generate';
    const check = () => { if (!exactState()) throw new Error('invalid-transition'); };
    check();
    await need(ctx, { ...scope, active: true });
    check();
    await need(job.sourceCtx, scope);
    check();
    job.awaiting = false; job.approved = true;
  }

  async function step(job: BrokerJob) {
    if (job.phase !== 'pending' || job.working || !job.confirmed || job.awaiting) return;
    job.working = true;
    try { await advance(job); } catch (error) { fail(job); throw error; } finally { job.working = false; }
  }

  async function handle(role: Role, ctx: HmeDocumentContext, message: BrokerMessage): Promise<object> {
    const { type } = message;
    if (role === 'source') {
      if (type === 'eligibility') return { role, documentEpoch: ctx.documentEpoch, revision: (await need(ctx)).preferences.revision };
      if (type === 'begin') return sourceBegin(ctx);
      if (type === 'fresh-fill' || type === 'poll' || type === 'cancel') {
        const job = sourceJob(message.token!, ctx);
        if (type === 'cancel') { drop(job); return { phase: 'failed' }; }
        const scope = { revision: job.revision, profileId: job.profileId };
        if (type === 'poll') { await need(ctx, scope); job.sourceCtx = ctx; return { phase: publicPhase(job) }; }
        const alias = job.alias;
        const deliverable = () => job.phase === 'ready' && tokens.get(job.token) === job && byTab.get(job.sourceTabId) === job && job.sourceCtx === ctx &&
          job.sourceDocumentId === ctx.documentId && Date.now() < job.expires;
        if (!deliverable() || typeof alias !== 'string') throw new Error('not-ready');
        job.alias = undefined;
        try {
          await need(ctx, { ...scope, active: true });
          if (!deliverable()) throw new Error('expired');
          const persisted = await nativeClient.readOperation(job.operation!.id);
          if (!deliverable()) throw new Error('expired');
          if (persisted.context.profileId !== job.profileId || persisted.operation.phase !== 'confirmed' || persisted.operation.digest !== job.digest ||
              persisted.operation.origin !== job.origin || persisted.operation.id !== job.operation!.id) throw new Error('invalid-transition');
          const auth = await need(ctx, { ...scope, active: true });
          if (!deliverable()) throw new Error('expired');
          return { alias, documentEpoch: ctx.documentEpoch, revision: auth.preferences.revision };
        } finally { drop(job); }
      }
      throw new Error('invalid-request');
    }
    const job = brokers.get(ctx.tabId);
    if (!job || job.brokerCtx !== ctx || job.phase === 'failed' || type === 'fresh-fill') throw new Error('invalid-request');
    const scope = { revision: job.revision, profileId: job.profileId };
    try {
      await need(ctx, scope); await need(job.sourceCtx, scope);
      if (type === 'eligibility') return { role, documentEpoch: ctx.documentEpoch, revision: job.revision, origin: job.origin, expiresAt: job.expires };
      if (type === 'cancel') { drop(job); return { phase: 'failed' }; }
      if (type === 'begin') { job.confirmed = true; return { phase: 'pending' }; }
      if (type === 'approve-create') { await approveCreate(job, ctx); return { phase: 'pending' }; }
      await step(job);
      return { phase: publicPhase(job) };
    } catch (error) { fail(job); throw error; }
  }

  function hmePort(port: PortLike) {
    const ctx = authority.bindDocument(port);
    if (!ctx) return close(port);
    const job = brokers.get(ctx.tabId);
    const role: Role = job ? 'broker' : 'source';
    const fatal = () => { authority.invalidateDocument(ctx); close(port); };
    if ((role === 'broker') !== (ctx.origin === ICLOUD) || (job && (job.brokerCtx || job.phase === 'failed'))) {
      if (job) fail(job);
      return fatal();
    }
    if (job) job.brokerCtx = ctx;
    const gone = () => {
      authority.invalidateDocument(ctx);
      const owner = job ?? byTab.get(ctx.tabId);
      if (owner && (job ? owner.brokerCtx : owner.sourceCtx) === ctx && owner.phase === 'pending') fail(owner);
    };
    let busy = false;
    port.onDisconnect.addListener(gone);
    port.onMessage.addListener(async message => {
      const tokened = role === 'source' && ['poll', 'fresh-fill', 'cancel'].includes(message?.type as string);
      if (busy || message?.protocol !== 1 || !TYPES.includes(message.type as BrokerRequestType) || !Number.isSafeInteger(message.requestId) || (message.requestId as number) < 1 ||
          !exact(message, tokened ? ['protocol', 'type', 'requestId', 'token'] : ['protocol', 'type', 'requestId']) || (tokened && !UUID.test(message.token as string))) {
        gone(); close(port); return;
      }
      busy = true;
      let response: object;
      try { response = { ok: true, ...await handle(role, ctx, message as unknown as BrokerMessage) }; } catch (error) { response = { ok: false, reason: reasonOf(error) }; }
      try { port.postMessage({ protocol: 1, type: 'response', requestId: message.requestId, ...response }); } catch {}
      busy = false;
    });
  }

  const toCore = (port: PortLike) => { for (const listener of standard) listener(port); };
  function release() {
    for (const entry of [...held]) {
      const tabId = entry.port.sender!.tab!.id!;
      if (!brokers.has(tabId) && creating > 0) continue;
      held.delete(entry); clearTimeout(entry.timer);
      if (entry.dead) continue;
      entry.done = true;
      const listeners: PortMessageListener[] = [], events = entry.port.onMessage;
      const messages = {
        addListener(listener: PortMessageListener) { listeners.push(listener); events.addListener(listener); },
        removeListener(listener: PortMessageListener) { const index = listeners.indexOf(listener); if (index >= 0) listeners.splice(index, 1); events.removeListener?.(listener); },
        hasListener(listener: PortMessageListener) { return listeners.includes(listener); }
      };
      const routed = new Proxy({} as PortLike, { get: (target, key) => {
        if (key === 'onMessage') return messages;
        const value = (entry.port as unknown as Record<PropertyKey, unknown>)[key];
        return typeof value === 'function' ? value.bind(entry.port) : value;
      } });
      entry.go(routed);
      if (entry.queue.length && !listeners.length) { close(entry.port); continue; }
      (async () => { for (const message of entry.queue) for (const listener of listeners) { try { await listener(message, entry.port); } catch {} } })();
    }
  }
  function route(port: PortLike, go: (port: PortLike) => unknown) {
    const sender = port.sender;
    if (!(sender?.frameId === 0 && Number.isSafeInteger(sender.tab?.id) && originOf(sender.url) === ICLOUD)) return go(port);
    if (brokers.has(sender.tab!.id!) || creating === 0) return go(port);
    if (held.size >= HOLD_MAX) return close(port);
    const entry: HeldPort = { port, go, queue: [], done: false, dead: false, timer: setTimeout(() => { held.delete(entry); entry.dead = true; close(port); }, HOLD_MS) };
    const stop = () => { held.delete(entry); clearTimeout(entry.timer); entry.dead = true; };
    port.onMessage.addListener(message => {
      if (entry.done || entry.dead) return;
      if (entry.queue.length >= HOLD_QUEUE_MAX) { stop(); close(port); return; }
      entry.queue.push(message);
    });
    port.onDisconnect.addListener(() => { if (!entry.done) stop(); });
    held.add(entry);
  }
  browserApi.runtime.onConnect.addListener(port => {
    if (port?.name === HME_PORT) return route(port, hmePort);
    if (port?.name === CORE_PORT) return route(port, p => (p.sender?.tab && brokers.has(p.sender.tab.id!)) ? close(p) : toCore(p));
    close(port);
  });
  browserApi.tabs?.onUpdated?.addListener(authority.tabChanged);
  browserApi.tabs?.onRemoved?.addListener(tabId => {
    authority.tabRemoved(tabId);
    const source = byTab.get(tabId), broker = brokers.get(tabId);
    if (source) drop(source);
    if (broker) { brokers.delete(tabId); drop(broker); }
  });
  return result;
}
