import { validateSettings, canonicalJson } from './site-settings.ts';
import type { BrowserLike, Untrusted } from './browser-types.ts';
import type { LocationProfile, NativeError, NativeFailure, NativeReadResult, NativeSettings, NativeStageResult, SiteSettings } from './types.ts';

const PROTOCOL = 1;
const TIMEOUT_MS = 2000;
const APPLICATION = 'application.id';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HASH = /^[0-9a-f]{64}$/i;
const NATIVE_ERRORS: readonly NativeError[] = ['native-settings-absent', 'native-unavailable', 'native-invalid-settings', 'native-unsupported', 'native-invalid-request',
  'native-profile-unavailable', 'native-already-active', 'native-busy', 'migration-pending', 'migration-missing', 'migration-stale', 'stale-settings'];
const SNAPSHOT_KEYS = ['schemaVersion', 'revision', 'policy'];
const IMPORTED_KEYS = ['kind', 'candidateId', 'sourceProfile', 'hash'];
const TIMED_OUT: unique symbol = Symbol('native-timeout');

export interface NativeSettingsOptions {
  browserApi: { readonly runtime?: Partial<Pick<BrowserLike['runtime'], 'sendNativeMessage'>> };
  profile: LocationProfile | null;
  crypto?: Pick<Crypto, 'randomUUID'>;
  timeoutMs?: number;
}

type Exchange = { outcome: NativeFailure; requestId?: undefined; reply?: undefined } | { outcome?: undefined; requestId: string; reply: Untrusted };

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const hasExactKeys = (record: unknown, keys: readonly string[]) => isRecord(record) && Object.keys(record).length === keys.length && keys.every((key) => Object.hasOwn(record, key));
const failure = (state: NativeFailure): NativeReadResult => ({ state, settings: null, nativeRevision: null });

function validReceipt(receipt: unknown) {
  if (!isRecord(receipt)) return false;
  if (receipt.kind === 'fresh') return hasExactKeys(receipt, ['kind']);
  return receipt.kind === 'imported' && hasExactKeys(receipt, IMPORTED_KEYS) && typeof receipt.candidateId === 'string' && UUID.test(receipt.candidateId) &&
    typeof receipt.sourceProfile === 'string' && receipt.sourceProfile.length > 0 && receipt.sourceProfile.length <= 128 &&
    typeof receipt.hash === 'string' && HASH.test(receipt.hash);
}

function validateSnapshot(snapshot: unknown, profile: LocationProfile | null) {
  if (!isRecord(snapshot)) throw new Error('snapshot');
  const keys = Object.keys(snapshot);
  const allowed = [...SNAPSHOT_KEYS, 'migrationReceipt'];
  if (!SNAPSHOT_KEYS.every((key) => keys.includes(key)) || !keys.every((key) => allowed.includes(key))) throw new Error('snapshot');
  if (snapshot.schemaVersion !== 1 || typeof snapshot.revision !== 'string' || !UUID.test(snapshot.revision)) throw new Error('snapshot');
  if (Object.hasOwn(snapshot, 'migrationReceipt') && !validReceipt(snapshot.migrationReceipt)) throw new Error('receipt');
  const settings = validateSettings(snapshot.policy, profile);
  if (canonicalJson(settings) !== canonicalJson(snapshot.policy)) throw new Error('not-canonical');
  return { settings, nativeRevision: snapshot.revision };
}

export function createNativeSettings({ browserApi, profile, crypto = globalThis.crypto, timeoutMs = TIMEOUT_MS }: NativeSettingsOptions): NativeSettings {
  async function exchange(body: object): Promise<Exchange> {
    const runtime = browserApi?.runtime;
    if (typeof runtime?.sendNativeMessage !== 'function') return { outcome: 'native-unavailable' };
    const requestId = crypto.randomUUID();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<typeof TIMED_OUT>((resolve) => { timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs); });
    try {
      const sent = Promise.resolve().then(() => runtime.sendNativeMessage!(APPLICATION, { protocol: PROTOCOL, requestId, ...body }));
      const reply = await Promise.race([sent, expired]);
      if (reply === TIMED_OUT) return { outcome: 'native-timeout' };
      return { requestId, reply };
    } catch { return { outcome: 'native-unavailable' }; }
    finally { try { clearTimeout(timer); } catch {} }
  }

  function failureOf(requestId: string, reply: Untrusted, successKeys: readonly string[], optionalKeys: readonly string[] = []): NativeFailure | null {
    if (!isRecord(reply) || reply.protocol !== PROTOCOL || reply.requestId !== requestId) return 'native-invalid-settings';
    if (Object.hasOwn(reply, 'error')) {
      return hasExactKeys(reply, ['protocol', 'requestId', 'error']) && NATIVE_ERRORS.includes(reply.error as NativeError) ? reply.error as NativeError : 'native-invalid-settings';
    }
    const present = optionalKeys.filter((key) => Object.hasOwn(reply, key));
    return hasExactKeys(reply, ['protocol', 'requestId', ...successKeys, ...present]) ? null : 'native-invalid-settings';
  }

  async function read(): Promise<NativeReadResult> {
    const { outcome, requestId, reply } = await exchange({ operation: 'get-settings' });
    if (outcome) return failure(outcome);
    const rejected = failureOf(requestId, reply, ['snapshot'], ['canStageLegacy']);
    if (rejected) return failure(rejected);
    const offer = Object.hasOwn(reply!, 'canStageLegacy') ? reply!.canStageLegacy : false;
    if (typeof offer !== 'boolean') return failure('native-invalid-settings');
    try { return { state: 'ok', ...validateSnapshot(reply!.snapshot, profile), ...(offer ? { canStageLegacy: true } : {}) }; }
    catch { return failure('native-invalid-settings'); }
  }

  async function stageImport(policy: SiteSettings): Promise<NativeStageResult> {
    const { outcome, requestId, reply } = await exchange({ operation: 'stage-import', policy });
    if (outcome) return { state: outcome };
    const rejected = failureOf(requestId, reply, ['candidateId', 'candidateHash']);
    if (rejected) return { state: rejected };
    const { candidateId, candidateHash } = reply!;
    if (typeof candidateId !== 'string' || !UUID.test(candidateId) || typeof candidateHash !== 'string' || !HASH.test(candidateHash)) {
      return { state: 'native-invalid-settings' };
    }
    return { state: 'ok', candidateId, candidateHash };
  }

  return { read, stageImport };
}
