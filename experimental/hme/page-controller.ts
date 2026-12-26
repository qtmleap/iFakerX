import { createEmailSession, inspectEmailForm } from './email-analyzer.ts';
import { createRegistrationAdapter } from './registration-adapter.ts';
import type { FillResult } from '../../extension/src/analyzer-types.ts';
import type { PortLike, Untrusted } from '../../extension/src/browser-types.ts';
import type { BrokerReplies, BrokerRequestType, CreationPageOptions, EmailFillResult, EmailSession, HmePage, HmeResponse,
  PendingRequest, RegistrationCapture } from './types.ts';

type Reply<Type extends BrokerRequestType> = HmeResponse<BrokerReplies[Type]> | { ok: false };
type Binding = Extract<HmeResponse<BrokerReplies['eligibility']>, { ok: true }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const exact = (value: unknown, keys: string[]) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const BASE = ['protocol', 'type', 'requestId', 'ok'];
const deadline = (value: unknown) => Number.isSafeInteger(value) && (value as number) > 0;

export function installHmePage({ document, browserApi, inspectRegistration, confirmUse, pollIntervalMs = 400, now = Date.now }: CreationPageOptions): HmePage {
  const window = document.defaultView!;
  const registration = createRegistrationAdapter({ document, inspectRegistration });
  const confirm = confirmUse || ((message: string) => window.confirm(message));
  let live = !!window && window.top === window && document.location.protocol === 'https:';
  let port: PortLike | undefined, pending: PendingRequest<BrokerRequestType, Reply<BrokerRequestType>> | undefined;
  let binding: Binding | undefined, emailSession: EmailSession | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  let nextId = 0, generation = 0;
  let token: string | undefined, waiting = false, started = false, working = false;
  let expiresAt = 0, approvedUse = false, declinedUse = false, creationAnswered = false;
  let fillResult: EmailFillResult | undefined;
  const japanese = (() => { try { return /^ja(?:-|$)/i.test(browserApi.i18n?.getUILanguage?.() || window?.navigator.language || ''); } catch { return false; } })();
  const visible = () => live && document.visibilityState === 'visible';
  const invalidateEmail = () => { emailSession?.destroy(); emailSession = undefined; };
  const clearTimer = () => { if (timer) clearTimeout(timer); timer = undefined; };
  const closePort = () => {
    const previous = port;
    port = undefined; binding = undefined;
    pending?.finish({ ok: false }); pending = undefined;
    try { previous?.disconnect(); } catch {}
  };
  const destroy = () => {
    if (!live) return;
    live = false; generation++;
    clearTimer(); invalidateEmail(); closePort(); registration.clear(); token = undefined;
    window.removeEventListener('pagehide', destroy);
    document.removeEventListener('visibilitychange', visibility);
  };
  function request<Type extends BrokerRequestType>(type: Type, fields: { token?: string } = {}): Promise<Reply<Type>> {
    if (!live || !port || pending) return Promise.resolve({ ok: false });
    return new Promise<Reply<Type>>(resolve => {
      const requestId = ++nextId;
      const timeout = setTimeout(() => { pending?.finish({ ok: false }); closePort(); }, 10000);
      pending = { requestId, type, finish: value => { clearTimeout(timeout); pending = undefined; resolve(value as Reply<Type>); } };
      try { port!.postMessage({ protocol: 1, type, requestId, ...fields }); }
      catch { pending?.finish({ ok: false }); closePort(); }
    });
  }
  function receive(message: Untrusted) {
    const expected = pending;
    if (!expected) return;
    const invalid = () => { expected.finish({ ok: false }); closePort(); };
    if (message?.protocol !== 1 || message.type !== 'response' || message.requestId !== expected.requestId || typeof message.ok !== 'boolean') { invalid(); return; }
    if (!message.ok) {
      if (!exact(message, [...BASE, 'reason']) || typeof message.reason !== 'string' || !/^[a-z-]{1,64}$/.test(message.reason)) { invalid(); return; }
      expected.finish({ ok: false }); return;
    }
    let valid: unknown = false;
    if (expected.type === 'eligibility') valid = ['source', 'broker'].includes(message.role as string) &&
      exact(message, [...BASE, 'role', 'documentEpoch', 'revision', ...(message.role === 'broker' ? ['origin', 'expiresAt'] : [])]) &&
      typeof message.documentEpoch === 'string' && message.documentEpoch.length > 0 && message.documentEpoch.length <= 128 && UUID.test(message.revision as string) &&
      (message.role !== 'broker' || deadline(message.expiresAt) && (() => { try { return new URL(message.origin as string).origin === message.origin && (message.origin as string).startsWith('https://'); } catch { return false; } })());
    else if (expected.type === 'begin') valid = exact(message, [...BASE, 'phase', ...(binding?.role === 'source' ? ['token', 'expiresAt'] : [])]) && message.phase === 'pending' &&
      (binding?.role !== 'source' || UUID.test(message.token as string) && deadline(message.expiresAt));
    else if (expected.type === 'approve-create') valid = binding?.role === 'broker' && exact(message, [...BASE, 'phase']) && message.phase === 'pending';
    else if (expected.type === 'poll' || expected.type === 'cancel') valid = exact(message, [...BASE, 'phase']) && ['pending', 'needs-creation', 'ready', 'failed'].includes(message.phase as string);
    else if (expected.type === 'fresh-fill') valid = exact(message, [...BASE, 'alias', 'documentEpoch', 'revision']) && message.documentEpoch === binding?.documentEpoch && message.revision === binding?.revision &&
      typeof message.alias === 'string' && message.alias.length <= 254 && /^[a-zA-Z0-9._+-]+@(icloud\.com|private\.icloud\.com|privaterelay\.appleid\.com)$/.test(message.alias);
    if (!valid) { invalid(); return; }
    expected.finish(message as unknown as Reply<BrokerRequestType>);
  }
  async function connect(): Promise<boolean> {
    closePort();
    try {
      port = browserApi.runtime.connect({ name: 'ifakerx-hme-v1' });
      const currentPort = port;
      port.onMessage.addListener(message => { if (port === currentPort) receive(message); });
      port.onDisconnect.addListener(() => { if (port === currentPort) { port = undefined; binding = undefined; pending?.finish({ ok: false }); } });
      const result = await request('eligibility');
      if (port !== currentPort) return false;
      if (result.ok) binding = result;
      else closePort();
      return result.ok;
    } catch { closePort(); return false; }
  }
  const later = (callback: () => unknown) => {
    clearTimer();
    timer = setTimeout(() => { timer = undefined; void callback(); }, pollIntervalMs);
  };
  async function beginSource() {
    if (!visible() || !binding || binding.role !== 'source' || !waiting || started || working) return;
    if (!inspectEmailForm(document, { inspectRegistration: registration.inspect }).ok) return;
    if (declinedUse) return;
    if (!approvedUse) {
      let approved = false;
      try { approved = confirm(japanese ? '匿名メールアドレスを使用しますか？' : 'Use a Hide My Email address for this sign-up?') === true; } catch {}
      if (!live || !visible()) return;
      if (!approved) { declinedUse = true; return; }
      approvedUse = true;
    }
    if (!inspectEmailForm(document, { inspectRegistration: registration.inspect }).ok) return;
    working = true; started = true;
    const captured = generation;
    try {
      const result = await request('begin');
      if (live && result.ok) { token = result.token; expiresAt = result.expiresAt!; }
    } finally {
      working = false;
      if (visible() && captured !== generation && token) void initialize();
    }
  }
  async function pollSource(captured: number): Promise<void> {
    if (!visible() || captured !== generation || !token || binding?.role !== 'source') return;
    if (now() >= expiresAt) { const previous = token; token = undefined; await request('cancel', { token: previous }); return; }
    if (!registration.inspect(document).ok) { token = undefined; return; }
    const reply = await request('poll', { token });
    if (!visible() || captured !== generation || !reply.ok) return;
    if (reply.phase === 'pending' || reply.phase === 'needs-creation') { later(() => pollSource(captured)); return; }
    if (reply.phase !== 'ready') { token = undefined; return; }
    if (!inspectEmailForm(document, { inspectRegistration: registration.inspect }).ok) return;
    let approved = false;
    try { approved = confirm(japanese ? '匿名メールアドレスを入力しますか？' : 'Fill with your Hide My Email address?') === true; } catch {}
    if (!approved) { const previous = token; token = undefined; await request('cancel', { token: previous }); return; }
    if (!visible() || captured !== generation) return;
    invalidateEmail();
    emailSession = createEmailSession({ document, inspectRegistration: registration.inspect, withOwnEvent: registration.withOwnEvent });
    const scanned = emailSession.scan();
    if (!scanned.ok) { invalidateEmail(); return; }
    const session = emailSession;
    const filled = await request('fresh-fill', { token });
    if (visible() && captured === generation && now() < expiresAt && filled.ok && session === emailSession) {
      fillResult = Object.freeze(session.fill(filled.alias, scanned));
      if (!fillResult.ok) window.console.warn('iFakerX: anonymous email input incomplete. Check the form.');
    }
    invalidateEmail(); token = undefined;
  }
  async function pollBroker(captured: number): Promise<void> {
    if (!visible() || captured !== generation || binding?.role !== 'broker') return;
    if (now() >= binding.expiresAt) { await request('cancel'); return; }
    const reply = await request('poll');
    if (!visible() || captured !== generation || !reply.ok) return;
    if (reply.phase === 'needs-creation' && !creationAnswered) {
      creationAnswered = true;
      const origin = binding.origin;
      let approved = false;
      try { approved = confirm(japanese ? `${origin} 用の匿名メールアドレスを発行しますか？\n発行したアドレスはAppleに保存されます。` : `Create a Hide My Email address for ${origin}?\nApple will retain the address.`) === true; } catch {}
      if (!visible() || captured !== generation) { creationAnswered = false; return; }
      if (!approved) { await request('cancel'); return; }
      const answer = await request('approve-create');
      if (!answer.ok || !visible() || captured !== generation) return;
      later(() => pollBroker(captured));
      return;
    }
    if (reply.phase === 'pending' || reply.phase === 'needs-creation') later(() => pollBroker(captured));
  }
  async function beginBroker(captured: number) {
    const reply = await request('begin');
    if (reply.ok && visible() && captured === generation) await pollBroker(captured);
  }
  async function initialize() {
    const captured = generation;
    if (!visible() || working || !await connect() || !visible() || captured !== generation) return;
    if (binding!.role === 'broker') await beginBroker(captured);
    else if (token) await pollSource(captured);
    else await beginSource();
  }
  function visibility() {
    generation++; clearTimer(); invalidateEmail();
    if (visible()) void initialize();
  }
  if (live) {
    window.addEventListener('pagehide', destroy);
    document.addEventListener('visibilitychange', visibility);
    void initialize();
  }
  return Object.freeze({
    captureRegistration: registration.capture,
    notifyStandardFill: (captured: RegistrationCapture | null, result: FillResult) => {
      if (!live || started || !registration.commit(captured, result)) return;
      waiting = true;
      queueMicrotask(() => { void beginSource(); });
    },
    destroy,
    get fillResult() { return fillResult; },
  });
}
