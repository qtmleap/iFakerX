import type { IcloudCommand, IcloudJobState, IcloudPhase, IcloudSnapshot, IcloudStage } from './types.ts';

/** An entry of the address list before it is checked. */
type ListedEmail = { label?: unknown; hme?: unknown; isActive?: unknown } | null;

// The background serializes this function into the iCloud page, so it must use nothing outside its own body.
export function icloudJob(command: IcloudCommand): IcloudSnapshot {
  const invalid = (): IcloudSnapshot => ({ ok: false, phase: 'failed', busy: false });
  const uuid = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
  const hash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  const epoch = (value: unknown) => typeof value === 'string' && value.length > 0 && value.length <= 128;
  const exactKeys = (value: unknown, required: string[], optional: string[] = []) => value && typeof value === 'object' && !Array.isArray(value)
    && required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => [...required, ...optional].includes(key));
  const visible = () => globalThis.location?.origin === 'https://www.icloud.com'
    && globalThis.top === globalThis.self && globalThis.document?.visibilityState === 'visible';
  const aliasValid = (value: unknown): value is string => typeof value === 'string' && value.length <= 254
    && /^[a-zA-Z0-9._+-]+@(icloud\.com|private\.icloud\.com|privaterelay\.appleid\.com)$/.test(value);
  if (!visible() || !command || typeof command !== 'object') return invalid();
  const key = '__ifakerxHmeDebugJobsV1';
  if (!Object.hasOwn(globalThis, key)) Object.defineProperty(globalThis, key, { value: new Map(), configurable: false });
  const jobs = globalThis[key];
  if (!(jobs instanceof Map)) return invalid();
  const clear = (state: IcloudJobState) => {
    state.candidate = undefined;
    state.busy = false;
    state.disposed = true;
    state.phase = 'failed';
  };
  const remove = (state: IcloudJobState) => {
    clear(state);
    clearTimeout(state.timer);
    if (jobs.get(state.operation.id) === state) jobs.delete(state.operation.id);
  };
  for (const state of jobs.values()) if (state.expiresAt <= Date.now()) remove(state);
  const snapshot = (state: IcloudJobState, ok = true): IcloudSnapshot => ({
    ok, phase: state.phase, busy: state.busy,
    ...(state.digest ? { digest: state.digest } : {}),
    ...(state.phase === 'verified' ? { alias: state.candidate } : {}),
  });
  if (command.type === 'start') {
    const operation = command.operation;
    if (!exactKeys(command, ['type', 'operation', 'documentEpoch', 'expiresAt'])
      || !exactKeys(operation, ['id', 'label', 'salt', 'phase'], ['digest']) || !uuid(operation.id)
      || typeof operation.label !== 'string' || !/^iFakerX-hme-v1-[a-f0-9]{64}-/.test(operation.label)
      || operation.label !== `iFakerX-hme-v1-${operation.label.slice(15, 79)}-${operation.id}` || !hash(operation.salt)
      || !epoch(command.documentEpoch) || !Number.isSafeInteger(command.expiresAt) || command.expiresAt <= Date.now()
      || !['prepared', 'confirmed', 'reserve-dispatched', 'needs-manual-review'].includes(operation.phase)
      || (operation.phase === 'prepared' ? operation.digest !== undefined : !hash(operation.digest))) return invalid();
    const existing = jobs.get(operation.id);
    if (existing) {
      if (existing.documentEpoch !== command.documentEpoch || existing.operation.label !== operation.label
        || existing.operation.salt !== operation.salt || existing.operation.phase !== operation.phase
        || existing.operation.digest !== operation.digest) return invalid();
      return snapshot(existing);
    }
    if (jobs.size >= 100) return invalid();
    const state: IcloudJobState = {
      operation: { ...operation }, documentEpoch: command.documentEpoch,
      expiresAt: Math.min(command.expiresAt, Date.now() + 120000), phase: 'new', busy: false,
      attempts: new Set(), permits: new Set(), disposed: false,
    };
    jobs.set(operation.id, state);
    state.timer = setTimeout(() => remove(state), Math.max(0, state.expiresAt - Date.now()));
    return snapshot(state);
  }
  if (!uuid(command.operationId) || !epoch(command.documentEpoch)) return invalid();
  const state = jobs.get(command.operationId);
  if (!state || state.documentEpoch !== command.documentEpoch) return invalid();
  if (command.type === 'read') return exactKeys(command, ['type', 'operationId', 'documentEpoch']) ? snapshot(state) : invalid();
  if (command.type === 'dispose') {
    if (!exactKeys(command, ['type', 'operationId', 'documentEpoch'])) return invalid();
    clear(state);
    return snapshot(state);
  }
  if (command.type !== 'advance' || !exactKeys(command, ['type', 'operationId', 'documentEpoch', 'stage'], ['permit'])
    || !['validate', 'list', 'generate', 'reserve', 'verify'].includes(command.stage) || state.disposed || state.phase === 'failed') return invalid();
  const stage = command.stage;
  const expected: Record<IcloudStage, IcloudPhase> = { validate: 'new', list: 'validated', generate: 'ready', reserve: 'generated', verify: 'reserved' };
  if (state.attempts.has(stage)) return snapshot(state);
  if (state.busy || state.phase !== expected[stage]) return snapshot(state, false);
  if (stage === 'generate' || stage === 'reserve') {
    const permission = command.permit!;
    if (state.operation.phase !== 'prepared' || !exactKeys(permission, ['id', 'stage', 'operationId', 'documentEpoch'])
      || !uuid(permission.id) || permission.stage !== stage || permission.operationId !== command.operationId
      || permission.documentEpoch !== command.documentEpoch || state.permits.has(permission.id)) return snapshot(state, false);
    state.permits.add(permission.id);
  } else if (Object.hasOwn(command, 'permit')) return snapshot(state, false);
  state.attempts.add(stage);
  state.busy = true;
  const active = () => visible() && !state.disposed && jobs.get(command.operationId) === state && Date.now() < state.expiresAt;
  const assertActive = () => { if (!active()) throw new Error(); };
  const request = async (url: string, method: string, body?: object) => {
    assertActive();
    const response = await fetch(url, {
      method, credentials: 'include', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    assertActive();
    if (!response.ok || response.redirected || !['basic', 'cors'].includes(response.type) || response.url !== url) throw new Error();
    const data = await response.json();
    assertActive();
    return data;
  };
  const saltedDigest = async (candidate: string) => {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${state.operation.salt}\0${candidate}`));
    assertActive();
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
  };
  const matching = (emails: ListedEmail[], candidate: string) => {
    const own = emails.filter(email => email?.label === state.operation.label);
    const same = emails.filter(email => email?.hme === candidate);
    return own.length === 1 && same.length === 1 && own[0] === same[0] && own[0]!.isActive === true;
  };
  const run = async () => {
    if (stage === 'validate') {
      const data = await request('https://setup.icloud.com/setup/ws/1/validate', 'POST');
      const service = data?.webservices?.premiummailsettings;
      if (service?.status !== 'active' || typeof service.url !== 'string') throw new Error();
      const address = new URL(service.url);
      if (address.protocol !== 'https:' || address.username || address.password || address.port
        || !/^p[0-9]+-maildomainws\.icloud\.com$/.test(address.hostname) || address.pathname !== '/' || address.search || address.hash) throw new Error();
      state.base = address.origin;
      state.phase = 'validated';
    } else if (stage === 'list' || stage === 'verify') {
      const data = await request(`${state.base}/v2/hme/list`, 'GET');
      if (data?.success !== true || !Array.isArray(data.result?.hmeEmails)) throw new Error();
      const emails: ListedEmail[] = data.result.hmeEmails;
      if (stage === 'list' && state.operation.phase === 'prepared') {
        if (emails.some(email => email?.label === state.operation.label)) throw new Error();
        state.phase = 'ready';
      } else {
        const own = emails.filter(email => email?.label === state.operation.label);
        const candidate = stage === 'verify' ? state.candidate : own[0]?.hme;
        if (!aliasValid(candidate) || !matching(emails, candidate)) throw new Error();
        const result = await saltedDigest(candidate);
        if (result !== (stage === 'verify' ? state.digest : state.operation.digest)) throw new Error();
        state.candidate = candidate;
        state.digest = result;
        state.phase = 'verified';
      }
    } else if (stage === 'generate') {
      const data = await request(`${state.base}/v1/hme/generate`, 'POST');
      const candidate = data?.success === true ? data.result?.hme : undefined;
      if (!aliasValid(candidate)) throw new Error();
      state.digest = await saltedDigest(candidate);
      state.candidate = candidate;
      state.phase = 'generated';
    } else {
      const data = await request(`${state.base}/v1/hme/reserve`, 'POST', {
        hme: state.candidate, label: state.operation.label, note: 'iFakerX experimental signup alias',
      });
      const result = data?.result?.hme;
      if (data?.success !== true || result?.hme !== state.candidate || result?.label !== state.operation.label || result?.isActive !== true) throw new Error();
      state.phase = 'reserved';
    }
    assertActive();
    state.busy = false;
  };
  run().catch(() => clear(state));
  return snapshot(state);
}
