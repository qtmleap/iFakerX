(() => {
'use strict';
const locationProfile = (() => {
const PROFILE = Object.freeze({"kind":"debug-local"});

function normalizeSiteOrigin(input, profile = PROFILE) {
  if (typeof input !== 'string') throw new Error('HTTPS の URL を入力してください。');
  const value = input.trim();
  const authority = /^https?:\/\/([^/?#]+)/i.exec(value)?.[1];
  if (!authority || /[\s\\*]/.test(value) || authority.includes('@')) throw new Error('ユーザー情報やワイルドカードのない URL を入力してください。');
  const location = new URL(value);
  if (location.username || location.password || location.hostname.endsWith('.')) throw new Error('末尾ドットやユーザー情報は使用できません。');
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  if (profile?.kind === 'debug-local' && location.protocol === 'http:' && loopback) return location.origin;
  if (profile?.kind === 'debug-lan' && location.protocol === 'http:' && (loopback || location.origin === profile.origin)) return location.origin;
  if (!['debug-local', 'debug-lan', 'permission-scoped-https'].includes(profile?.kind) || location.protocol !== 'https:' ||
      !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(location.hostname) ||
      /^[\d.]+$/.test(location.hostname) || /(?:^|\.)(?:localhost|local|internal|home|lan)$/.test(location.hostname)) {
    throw new Error('公開HTTPSサイトの URL を入力してください。');
  }
  return location.origin;
}

function isProfileLocation(location, profile = PROFILE) {
  try {
    normalizeSiteOrigin(location?.href, profile);
    if (profile.kind === 'permission-scoped-https') return location.protocol === 'https:';
    return location.protocol === 'http:' && (['localhost', '127.0.0.1'].includes(location.hostname) ||
      (profile.kind === 'debug-lan' && location.origin === profile.origin));
  } catch {
    return false;
  }
}

return Object.freeze({PROFILE, normalizeSiteOrigin, isProfileLocation});
})();
const generator = (() => {
const NAME_STYLES = Object.freeze(['any', 'male', 'female', 'neutral']);

function randomInt(upperBound, source = globalThis.crypto) {
  if (!Number.isInteger(upperBound) || upperBound < 1 || upperBound > 0x100000000) throw new RangeError('bad range');
  const limit = 0x100000000 - (0x100000000 % upperBound);
  const buffer = new Uint32Array(1);
  for (;;) {
    source.getRandomValues(buffer);
    if (buffer[0] < limit) return buffer[0] % upperBound;
  }
}

const PASSWORD_LENGTH_RANGE = Object.freeze({ minimum: 8, maximum: 128 });
const PASSWORD_CLASSES = Object.freeze(['digits', 'lowercase', 'uppercase', 'symbols']);
const DEFAULT_PASSWORD_POLICY = Object.freeze({ length: 32, digits: true, lowercase: true, uppercase: true, symbols: true });

function normalizePasswordPolicy(value) {
  const keys = value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value) : null;
  if (!keys || keys.length !== 5 || !['length', ...PASSWORD_CLASSES].every((key) => Object.prototype.hasOwnProperty.call(value, key)) ||
      !Number.isInteger(value.length) || value.length < PASSWORD_LENGTH_RANGE.minimum || value.length > PASSWORD_LENGTH_RANGE.maximum ||
      PASSWORD_CLASSES.some((key) => typeof value[key] !== 'boolean') || !PASSWORD_CLASSES.some((key) => value[key])) {
    throw new Error('パスワード設定の形式が不正です。');
  }
  return { length: value.length, digits: value.digits, lowercase: value.lowercase, uppercase: value.uppercase, symbols: value.symbols };
}

return Object.freeze({randomInt, NAME_STYLES, DEFAULT_PASSWORD_POLICY, normalizePasswordPolicy});
})();
const settings = ((NAME_STYLES, normalizePasswordPolicy, DEFAULT_PASSWORD_POLICY, normalizeSiteOrigin, PROFILE) => {


const SETTINGS_KEY = 'ifakerxSitePolicyV3';
const LEGACY_SETTINGS_KEY = 'ifakerxSiteSettings';
const MAX_ENTRIES = 100;
const SETTINGS_FIELDS = ['version', 'scopeConfirmed', 'excludedOrigins', 'siteOverrides'];
const BEHAVIOR_FIELD = 'defaultBehavior';
const POLICY_FIELD = 'passwordPolicy';
const BEHAVIOR_FIELDS = ['trigger', 'mode', 'autoApproved', 'fillPassword', 'fillTel', 'nameStyle'];
const OVERRIDE_FIELDS = ['origin', 'trigger', 'mode', 'autoApproved', 'fillPassword', 'fillTel', 'nameStyle'];
const OVERRIDE_FLAGS = ['autoApproved', 'fillPassword', 'fillTel'];

const hasOwn = (record, key) => Object.prototype.hasOwnProperty.call(record, key);
const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const hasExactFields = (record, fields) => {
  const keys = Object.keys(record).filter((key) => key !== POLICY_FIELD);
  return keys.length === fields.length && fields.every((field) => hasOwn(record, field));
};
const withPolicy = (source, result) => {
  if (hasOwn(source, POLICY_FIELD)) result[POLICY_FIELD] = normalizePasswordPolicy(source[POLICY_FIELD]);
  return result;
};
const behaviorDefaults = () => ({
  trigger: 'load', mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any',
});

const hasSettingsFields = (record) => {
  const keys = Object.keys(record);
  return SETTINGS_FIELDS.every((field) => hasOwn(record, field)) &&
    keys.every((key) => SETTINGS_FIELDS.includes(key) || key === BEHAVIOR_FIELD);
};
const unarmed = (behavior) => ({ ...behavior, mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false });

function normalizeOrigin(input, profile = PROFILE) {
  return normalizeSiteOrigin(input, profile);
}

function defaultSettings() {
  return { version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [] };
}

function validateExcludedOrigins(list, profile) {
  const origins = [];
  for (const entry of list) {
    const origin = normalizeOrigin(entry, profile);
    if (origins.includes(origin)) throw new Error('同じ origin が重複しています。');
    origins.push(origin);
  }
  return origins;
}

function validateOverride(record, profile) {
  if (!isRecord(record) || !hasExactFields(record, OVERRIDE_FIELDS) ||
      OVERRIDE_FLAGS.some((flag) => typeof record[flag] !== 'boolean') ||
      !['manual', 'focus', 'load'].includes(record.trigger) || !['confirm', 'auto'].includes(record.mode)) {
    throw new Error('サイト設定の形式が不正です。');
  }
  if (!NAME_STYLES.includes(record.nameStyle)) throw new Error('名前の候補の形式が不正です。');
  const mode = record.trigger === 'manual' ? 'confirm' : record.mode;
  if (mode === 'auto' && record.autoApproved !== true) throw new Error('自動入力には明示的な許可が必要です。');
  return withPolicy(record, {
    origin: normalizeOrigin(record.origin, profile), trigger: record.trigger, mode,
    autoApproved: mode === 'auto', fillPassword: record.fillPassword, fillTel: record.fillTel, nameStyle: record.nameStyle,
  });
}

function validateDefaultBehavior(record) {
  if (!isRecord(record) || !hasExactFields(record, BEHAVIOR_FIELDS) ||
      OVERRIDE_FLAGS.some((flag) => typeof record[flag] !== 'boolean') ||
      !['focus', 'load'].includes(record.trigger) || !['confirm', 'auto'].includes(record.mode)) {
    throw new Error('初期設定の形式が不正です。');
  }
  if (!NAME_STYLES.includes(record.nameStyle)) throw new Error('名前の候補の形式が不正です。');
  if (record.mode === 'auto' && record.autoApproved !== true) throw new Error('自動入力には明示的な許可が必要です。');
  return withPolicy(record, {
    trigger: record.trigger, mode: record.mode, autoApproved: record.mode === 'auto',
    fillPassword: record.fillPassword, fillTel: record.fillTel, nameStyle: record.nameStyle,
  });
}

function validateSettings(input, profile = PROFILE) {
  if (!isRecord(input) || !hasSettingsFields(input) || input.version !== 3 ||
      typeof input.scopeConfirmed !== 'boolean' || !Array.isArray(input.excludedOrigins) ||
      !Array.isArray(input.siteOverrides) || input.excludedOrigins.length > MAX_ENTRIES ||
      input.siteOverrides.length > MAX_ENTRIES) {
    throw new Error('設定の形式が不正です。');
  }
  const excludedOrigins = validateExcludedOrigins(input.excludedOrigins, profile);
  const siteOverrides = input.siteOverrides.map((record) => validateOverride(record, profile));
  if (new Set(siteOverrides.map((record) => record.origin)).size !== siteOverrides.length) {
    throw new Error('同じ origin が重複しています。');
  }
  const result = { version: 3, scopeConfirmed: input.scopeConfirmed, excludedOrigins, siteOverrides };
  if (hasOwn(input, BEHAVIOR_FIELD)) result[BEHAVIOR_FIELD] = validateDefaultBehavior(input[BEHAVIOR_FIELD]);
  return result;
}

function resolvePolicy(settings, url, profile = PROFILE) {
  let origin = null;
  try {
    origin = normalizeOrigin(typeof url === 'string' ? url : url?.href, profile);
  } catch {}
  const disabled = { origin, enabled: false, excluded: false, ...behaviorDefaults(), passwordPolicy: { ...DEFAULT_PASSWORD_POLICY } };
  if (!origin || settings === null || settings === undefined) return disabled;
  let validated;
  try {
    validated = validateSettings(settings, profile);
  } catch {
    return disabled;
  }
  if (validated.excludedOrigins.includes(origin)) return { ...disabled, excluded: true };
  const override = validated.siteOverrides.find((record) => record.origin === origin);
  const effectivePolicy = { ...(validated.defaultBehavior?.passwordPolicy ?? DEFAULT_PASSWORD_POLICY) };
  if (!override) {
    const saved = validated.defaultBehavior ?? behaviorDefaults();
    return { ...disabled, enabled: true, ...(validated.scopeConfirmed ? saved : unarmed(saved)), passwordPolicy: effectivePolicy };
  }
  const { origin: overrideOrigin, passwordPolicy: sitePolicy, ...stored } = override;
  const behavior = validated.scopeConfirmed ? stored
    : { ...stored, mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false };
  return { origin: overrideOrigin, enabled: true, excluded: false, ...behavior, passwordPolicy: sitePolicy ? { ...sitePolicy } : effectivePolicy };
}

async function readSettings(storage, profile = PROFILE) {
  const unreadable = { state: 'unreadable', settings: null, legacyPresent: false };
  let stored;
  try {
    stored = await storage.get([SETTINGS_KEY, LEGACY_SETTINGS_KEY]);
  } catch {
    return unreadable;
  }
  if (!isRecord(stored)) return unreadable;
  const legacyPresent = hasOwn(stored, LEGACY_SETTINGS_KEY);
  if (!hasOwn(stored, SETTINGS_KEY)) return { state: 'absent', settings: defaultSettings(), legacyPresent };
  try {
    return { state: 'ok', settings: validateSettings(stored[SETTINGS_KEY], profile), legacyPresent };
  } catch {
    return { state: 'invalid', settings: null, legacyPresent };
  }
}

async function saveSettings(settings, storage, profile = PROFILE) {
  const validated = validateSettings(settings, profile);
  await storage.set({ [SETTINGS_KEY]: validated });
  return validated;
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

return Object.freeze({defaultSettings, normalizeOrigin, readSettings, resolvePolicy, saveSettings, validateSettings, canonicalJson});
})(generator.NAME_STYLES, generator.normalizePasswordPolicy, generator.DEFAULT_PASSWORD_POLICY, locationProfile.normalizeSiteOrigin, locationProfile.PROFILE);
const nativeSettings = ((validateSettings, canonicalJson) => {

const PROTOCOL = 1;
const TIMEOUT_MS = 2000;
const APPLICATION = 'application.id';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HASH = /^[0-9a-f]{64}$/i;
const NATIVE_ERRORS = ['native-settings-absent', 'native-unavailable', 'native-invalid-settings', 'native-unsupported', 'native-invalid-request',
  'native-profile-unavailable', 'native-already-active', 'native-busy', 'migration-pending', 'migration-missing', 'migration-stale', 'stale-settings'];
const SNAPSHOT_KEYS = ['schemaVersion', 'revision', 'policy'];
const IMPORTED_KEYS = ['kind', 'candidateId', 'sourceProfile', 'hash'];
const TIMED_OUT = Symbol('native-timeout');

const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const hasExactKeys = (record, keys) => isRecord(record) && Object.keys(record).length === keys.length && keys.every((key) => Object.hasOwn(record, key));
const failure = (state) => ({ state, settings: null, nativeRevision: null });

function validReceipt(receipt) {
  if (!isRecord(receipt)) return false;
  if (receipt.kind === 'fresh') return hasExactKeys(receipt, ['kind']);
  return receipt.kind === 'imported' && hasExactKeys(receipt, IMPORTED_KEYS) && typeof receipt.candidateId === 'string' && UUID.test(receipt.candidateId) &&
    typeof receipt.sourceProfile === 'string' && receipt.sourceProfile.length > 0 && receipt.sourceProfile.length <= 128 &&
    typeof receipt.hash === 'string' && HASH.test(receipt.hash);
}

function validateSnapshot(snapshot, profile) {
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

function createNativeSettings({ browserApi, profile, crypto = globalThis.crypto, timeoutMs = TIMEOUT_MS }) {
  async function exchange(body) {
    const runtime = browserApi?.runtime;
    if (typeof runtime?.sendNativeMessage !== 'function') return { outcome: 'native-unavailable' };
    const requestId = crypto.randomUUID();
    let timer;
    const expired = new Promise((resolve) => { timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs); });
    try {
      const sent = Promise.resolve().then(() => runtime.sendNativeMessage(APPLICATION, { protocol: PROTOCOL, requestId, ...body }));
      const reply = await Promise.race([sent, expired]);
      if (reply === TIMED_OUT) return { outcome: 'native-timeout' };
      return { requestId, reply };
    } catch { return { outcome: 'native-unavailable' }; }
    finally { try { clearTimeout(timer); } catch {} }
  }

  function failureOf(requestId, reply, successKeys) {
    if (!isRecord(reply) || reply.protocol !== PROTOCOL || reply.requestId !== requestId) return 'native-invalid-settings';
    if (Object.hasOwn(reply, 'error')) {
      return hasExactKeys(reply, ['protocol', 'requestId', 'error']) && NATIVE_ERRORS.includes(reply.error) ? reply.error : 'native-invalid-settings';
    }
    return hasExactKeys(reply, ['protocol', 'requestId', ...successKeys]) ? null : 'native-invalid-settings';
  }

  async function read() {
    const { outcome, requestId, reply } = await exchange({ operation: 'get-settings' });
    if (outcome) return failure(outcome);
    const rejected = failureOf(requestId, reply, ['snapshot']);
    if (rejected) return failure(rejected);
    try { return { state: 'ok', ...validateSnapshot(reply.snapshot, profile) }; }
    catch { return failure('native-invalid-settings'); }
  }

  async function stageImport(policy) {
    const { outcome, requestId, reply } = await exchange({ operation: 'stage-import', policy });
    if (outcome) return { state: outcome };
    const rejected = failureOf(requestId, reply, ['candidateId', 'candidateHash']);
    if (rejected) return { state: rejected };
    if (typeof reply.candidateId !== 'string' || !UUID.test(reply.candidateId) || typeof reply.candidateHash !== 'string' || !HASH.test(reply.candidateHash)) {
      return { state: 'native-invalid-settings' };
    }
    return { state: 'ok', candidateId: reply.candidateId, candidateHash: reply.candidateHash };
  }

  return { read, stageImport };
}

return Object.freeze({createNativeSettings});
})(settings.validateSettings, settings.canonicalJson);
const addresses = ((randomInt) => {

const SHARD_PATH = /^data\/addresses-[0-9]{2}\.json$/;
const POSTAL_CODE = /^[0-9]{7}$/;
const MAX_CACHED_SHARDS = 12;

let cachedIndex = null;
const cachedShards = new Map();

function resetAddressCache() {
  cachedIndex = null;
  cachedShards.clear();
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function validateIndex(index) {
  const valid = index && typeof index === 'object'
    && index.version === 1
    && Array.isArray(index.files)
    && index.files.length > 0
    && index.files.every((file) => file && SHARD_PATH.test(file.path) && nonEmptyString(file.prefecture)
      && Number.isInteger(file.count) && file.count > 0)
    && new Set(index.files.map((file) => file.path)).size === index.files.length
    && index.total === index.files.reduce((sum, file) => sum + file.count, 0);
  if (!valid) throw new Error('invalid address index');
  return index;
}

function validateShard(shard, file) {
  const valid = shard && typeof shard === 'object'
    && shard.prefecture === file.prefecture
    && Array.isArray(shard.rows)
    && shard.rows.length === file.count
    && shard.rows.every((row) => Array.isArray(row) && row.length === 3
      && typeof row[0] === 'string' && POSTAL_CODE.test(row[0]) && nonEmptyString(row[1]) && nonEmptyString(row[2]));
  if (!valid) throw new Error(`invalid address shard ${file.path}`);
  return shard;
}

function selectFile(index, offset) {
  let remaining = offset;
  for (const file of index.files) {
    if (remaining < file.count) return { file, rowIndex: remaining };
    remaining -= file.count;
  }
  throw new RangeError('offset outside index');
}

async function readJson(url, fetchImpl) {
  const response = await fetchImpl(url);
  if (!response || !response.ok) throw new Error(`address data read failed: ${url}`);
  return response.json();
}

// Map iteration order is insertion order, so re-inserting on every use keeps the least recently used shard first.
async function loadShard(file, runtime, fetchImpl) {
  const shard = cachedShards.get(file.path)
    ?? validateShard(await readJson(runtime.getURL(file.path), fetchImpl), file);
  cachedShards.delete(file.path);
  cachedShards.set(file.path, shard);
  if (cachedShards.size > MAX_CACHED_SHARDS) cachedShards.delete(cachedShards.keys().next().value);
  return shard;
}

async function loadAddressCandidate({
  crypto = globalThis.crypto,
  runtime = globalThis.browser?.runtime,
  fetchImpl = globalThis.fetch?.bind(globalThis),
} = {}) {
  if (!runtime || typeof runtime.getURL !== 'function' || typeof fetchImpl !== 'function') {
    throw new Error('address data unavailable');
  }
  if (!cachedIndex) cachedIndex = validateIndex(await readJson(runtime.getURL('data/index.json'), fetchImpl));
  const { file, rowIndex } = selectFile(cachedIndex, randomInt(cachedIndex.total, crypto));
  const [postalCode, city, town] = (await loadShard(file, runtime, fetchImpl)).rows[rowIndex];
  return { postalCode, prefecture: file.prefecture, city, town };
}

return Object.freeze({loadAddressCandidate});
})(generator.randomInt);
const permissionChanges = ((defaultSettings, validateSettings) => {

const COMMAND_KEYS = {
  reset: [], 'exclude-add': ['origin'], 'exclude-remove': ['origin'],
  'override-set': ['record'], 'override-remove': ['origin'],
};

function nextSettings(type, command, origin, stored, profile) {
  if (type === 'reset') return defaultSettings();
  if (stored.state !== 'ok' && stored.state !== 'absent') throw new Error('settings-unavailable');
  const loaded = stored.state === 'ok' ? stored.settings : defaultSettings();
  const unarm = item => ({ ...item, mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false });
  const base = loaded.scopeConfirmed ? loaded : { ...loaded, siteOverrides: loaded.siteOverrides.map(unarm),
    ...(Object.hasOwn(loaded, 'defaultBehavior') ? { defaultBehavior: unarm(loaded.defaultBehavior) } : {}) };
  const { excludedOrigins, siteOverrides } = base;
  let next;
  if (type === 'exclude-add') {
    if (excludedOrigins.includes(origin)) throw new Error('site-conflict');
    next = { ...base, scopeConfirmed: true, excludedOrigins: [...excludedOrigins, origin] };
  } else if (type === 'exclude-remove') {
    if (!excludedOrigins.includes(origin)) throw new Error('site-conflict');
    next = { ...base, scopeConfirmed: true, excludedOrigins: excludedOrigins.filter(item => item !== origin) };
  } else if (type === 'override-set') {
    const record = { ...command.record, origin };
    next = { ...base, scopeConfirmed: true, siteOverrides: [...siteOverrides.filter(item => item.origin !== origin), record] };
  } else {
    if (!siteOverrides.some(item => item.origin === origin)) throw new Error('site-conflict');
    next = { ...base, scopeConfirmed: true, siteOverrides: siteOverrides.filter(item => item.origin !== origin) };
  }
  try { return validateSettings(next, profile); }
  catch { throw new Error('invalid-change'); }
}

return Object.freeze({COMMAND_KEYS, nextSettings});
})(settings.defaultSettings, settings.validateSettings);
const permissions = ((PROFILE, isProfileLocation, COMMAND_KEYS, nextSettings, normalizeOrigin, readSettings, resolvePolicy, saveSettings, validateSettings, createNativeSettings) => {




const POLICY_KEY = 'ifakerxSitePolicyV3';
const OLD_SCRIPT_PREFIX = 'ifakerx-v2-';
const PAGE_PORT = 'ifakerx-page-v4';
const PROTOCOL = 4;
const PRODUCTION = 'permission-scoped-https';
const NATIVE_REASONS = ['native-timeout', 'native-unavailable', 'native-invalid-settings', 'native-settings-absent'];
const OPERATIONS = ['scan', 'generate', 'fill'];
const ALL_ORIGINS = '*';
const CLOSING_TYPES = ['exclude-add', 'override-set', 'override-remove'];
const UNREADABLE = Object.freeze({ state: 'unreadable', settings: null, legacyPresent: false });

function createSiteAuthority({ browserApi, profile = PROFILE, loadAddressCandidate,
  crypto = globalThis.crypto, stopTimeoutMs = 2000, nativeTimeoutMs }) {
  const production = profile?.kind === PRODUCTION;
  const native = production ? createNativeSettings({ browserApi, profile, ...(nativeTimeoutMs === undefined ? {} : { timeoutMs: nativeTimeoutMs }) }) : null;
  let stageAttempted = false;
  const epoch = crypto.randomUUID();
  let counter = 0;
  let stopCounter = 0;
  let queue = Promise.resolve();
  let initialized = false;
  let cleanupComplete = false;
  let activeMutations = 0;
  let state = UNREADABLE;
  let expectedWrite = null;
  const stopTotals = { acknowledged: 0, reloadNeeded: 0 };
  const contexts = new Set();
  const documents = new Map();
  const closing = new Map();
  const revision = () => `${epoch}:${counter}`;
  const signature = (value) => JSON.stringify(value ?? null);
  const snapshot = (value) => signature({ state: value.state, settings: value.settings, nativeRevision: value.nativeRevision ?? null });
  const originOf = (url) => normalizeOrigin(url, profile);
  const hostPattern = (origin) => { const location = new URL(origin); return `${location.protocol}//${location.hostname}/*`; };
  const documentUrl = (url) => { const location = new URL(url); location.hash = ''; return location.href; };
  const isClosed = (origin) => closing.has(ALL_ORIGINS) || closing.has(origin);
  const summarize = (outcomes) => ({ acknowledged: outcomes.filter(outcome => outcome === 'acknowledged').length,
    reloadNeeded: outcomes.filter(outcome => outcome === 'reload-needed').length });
  const settingsReason = (stored) => {
    if (production && stored.state !== 'ok') return NATIVE_REASONS.includes(stored.state) ? stored.state : 'native-unavailable';
    return 'settings-unavailable';
  };

  const usable = (stored) => stored.state === 'ok' || (!production && stored.state === 'absent');

  function enqueue(action) {
    const pending = queue.then(action);
    queue = pending.catch(() => {});
    return pending;
  }

  function closeScope(scope) {
    closing.set(scope, (closing.get(scope) ?? 0) + 1);
    return () => {
      const remaining = closing.get(scope) - 1;
      if (remaining > 0) closing.set(scope, remaining); else closing.delete(scope);
    };
  }

  function closePort(context) {
    try { context.port.disconnect(); } catch {}
  }

  function settleStop(context, stopId, outcome) {
    const record = context.stops.get(stopId);
    if (!record) return false;
    clearTimeout(record.timer);
    context.stops.delete(stopId);
    stopTotals[outcome === 'acknowledged' ? 'acknowledged' : 'reloadNeeded'] += 1;
    record.resolve(outcome);
    return true;
  }

  function startStop(context) {
    return new Promise(resolve => {
      stopCounter += 1;
      const stopId = `${epoch}:stop:${stopCounter}`;
      const timer = setTimeout(() => { if (settleStop(context, stopId, 'reload-needed')) closePort(context); }, stopTimeoutMs);
      timer?.unref?.();
      context.stops.set(stopId, { resolve, timer });
      try { context.port.postMessage({ protocol: PROTOCOL, type: 'stop', stopId }); }
      catch { settleStop(context, stopId, 'reload-needed'); }
    });
  }

  function acknowledgeStop(context, stopId) {
    if (!(context?.stops instanceof Map) || typeof stopId !== 'string' || !settleStop(context, stopId, 'acknowledged')) return false;
    closePort(context);
    return true;
  }

  function invalidateDocument(context, { disconnected = false } = {}) {
    if (!(context?.stops instanceof Map)) return Promise.resolve('closed');
    if (disconnected) for (const stopId of [...context.stops.keys()]) settleStop(context, stopId, 'reload-needed');
    if (!context.live) return Promise.resolve('closed');
    context.live = false;
    contexts.delete(context);
    if (documents.get(context.tabId) === context) documents.delete(context.tabId);
    return disconnected ? Promise.resolve('closed') : startStop(context);
  }

  function stopContexts(matches) {
    return Promise.all([...contexts].filter(matches).map(context => invalidateDocument(context)));
  }

  function invalidateAll() {
    counter += 1;
    return stopContexts(() => true);
  }

  async function stopOrigin(origin) {
    return summarize(await stopContexts(context => context.origin === origin));
  }

  async function readNative() {
    const closed = (reason) => ({ state: reason, settings: null, nativeRevision: null, legacyPresent: false });
    try {
      const result = await native.read();
      if (result.state === 'ok') return { state: 'ok', settings: result.settings, nativeRevision: result.nativeRevision, legacyPresent: false };
      return closed(NATIVE_REASONS.includes(result.state) ? result.state : 'native-unavailable');
    } catch { return closed('native-unavailable'); }
  }

  async function readFresh() {
    if (production) return readNative();
    try { return await readSettings(browserApi?.storage?.local, profile); }
    catch { return UNREADABLE; }
  }

  async function stageLegacy(current) {
    if (!production || stageAttempted || current.state !== 'native-settings-absent') return;
    stageAttempted = true;
    try {
      const stored = await browserApi.storage.local.get(POLICY_KEY);
      if (!stored || typeof stored !== 'object' || !Object.hasOwn(stored, POLICY_KEY)) return;
      await native.stageImport(validateSettings(stored[POLICY_KEY], profile));
    } catch {}
  }

  async function refresh() {
    const next = await readFresh();
    const changed = initialized && snapshot(next) !== snapshot(state);
    state = next;
    if (changed) invalidateAll();
    return next;
  }

  async function retireOldRegistrations() {
    try {
      const scripting = browserApi?.scripting;
      if (!scripting?.getRegisteredContentScripts || !scripting?.unregisterContentScripts) return false;
      const owned = (script) => typeof script?.id === 'string' && script.id.startsWith(OLD_SCRIPT_PREFIX);
      const stale = (await scripting.getRegisteredContentScripts()).filter(owned).map(script => script.id);
      if (!stale.length) return true;
      await scripting.unregisterContentScripts({ ids: stale });
      return !(await scripting.getRegisteredContentScripts()).some(owned);
    } catch { return false; }
  }

  async function reconcileInternal() {
    await refresh();
    cleanupComplete = await retireOldRegistrations();
    initialized = true;
    await stageLegacy(state);
    return cleanupComplete;
  }

  const ready = enqueue(reconcileInternal);

  function senderPage(sender, filenames) {
    if (!sender || sender.id !== browserApi?.runtime?.id || typeof sender.url !== 'string') return false;
    try {
      const actual = new URL(sender.url);
      return filenames.some(filename => {
        const expected = new URL(browserApi.runtime.getURL(filename));
        return actual.protocol === expected.protocol && actual.host === expected.host && actual.pathname === expected.pathname &&
          !actual.username && !actual.password;
      });
    } catch { return false; }
  }

  const isUiSender = (sender) => senderPage(sender, ['options.html', 'popup.html']);

  function bindDocument(port) {
    const sender = port?.sender;
    if (port?.name !== PAGE_PORT || sender?.id !== browserApi?.runtime?.id || sender.frameId !== 0 ||
      !Number.isInteger(sender.tab?.id) || sender.tab.id < 0) return null;
    let origin;
    let url;
    try {
      if (!isProfileLocation(new URL(sender.url), profile)) return null;
      origin = originOf(sender.url);
      url = documentUrl(sender.url);
    } catch { return null; }
    const previous = documents.get(sender.tab.id);
    if (previous) void invalidateDocument(previous);
    const context = { port, tabId: sender.tab.id, origin, url, live: true, revoked: false, documentEpoch: crypto.randomUUID(),
      documentId: sender.documentId ?? null, stops: new Map() };
    contexts.add(context);
    documents.set(context.tabId, context);
    return context;
  }

  async function granted(pattern) {
    return await browserApi.permissions.contains({ origins: [pattern] }) === true;
  }

  async function authorize(context, operation) {
    const denied = (reason) => ({ ok: false, reason });
    const revoked = (reason) => { context.revoked = true; return denied(reason); };
    try {
      await ready;
      if (!contexts.has(context) || !context.live || context.revoked || !OPERATIONS.includes(operation)) return denied('invalid-document');
      if (!cleanupComplete) { void enqueue(reconcileInternal); return denied('not-ready'); }
      if (isClosed(context.origin) || activeMutations > 0) return denied('policy-changing');
      await queue;
      if (!contexts.has(context) || !context.live) return denied('invalid-document');
      if (isClosed(context.origin) || activeMutations > 0) return denied('policy-changing');
      const captured = revision();
      const current = () => contexts.has(context) && context.live && documents.get(context.tabId) === context &&
        captured === revision() && !isClosed(context.origin);
      const stored = await readFresh();
      if (!current()) return denied('stale');
      if (snapshot(stored) !== snapshot(state)) {
        if (activeMutations > 0) return denied('policy-changing');
        invalidateAll();
        void enqueue(reconcileInternal);
        return denied('policy-changed');
      }
      if (!usable(stored)) return denied(settingsReason(stored));
      const policy = resolvePolicy(stored.settings, context.origin, profile);
      if (policy.excluded) return revoked('site-excluded');
      if (!policy.enabled || policy.origin !== context.origin) return denied('site-not-allowed');
      const tab = await browserApi.tabs.get(context.tabId);
      if (!current()) return denied('stale');
      if (tab?.id !== context.tabId || documentUrl(tab.url) !== context.url) return revoked('stale-document');
      const permitted = await granted(hostPattern(context.origin));
      if (!current()) return denied('stale');
      if (!permitted) return revoked('needs-permission');
      return { ok: true, revision: captured, origin: context.origin, documentEpoch: context.documentEpoch, policy: { ...policy } };
    } catch { return denied('authorization-unavailable'); }
  }

  async function explainMissing(tabId) {
    try {
      const tab = await browserApi.tabs.get(tabId);
      const stored = await readFresh();
      if (!usable(stored)) return settingsReason(stored);
      return resolvePolicy(stored.settings, tab.url, profile).excluded ? 'site-excluded' : 'no-live-document';
    } catch { return 'no-live-document'; }
  }

  async function targetFor(tabId, sender) {
    const denied = (reason) => ({ ok: false, reason });
    try {
      await ready;
      if (!senderPage(sender, ['popup.html'])) return denied('invalid-ui-sender');
      if (!Number.isInteger(tabId) || tabId < 0) return denied('invalid-request');
      const context = documents.get(tabId);
      if (!context?.live) return denied(await explainMissing(tabId));
      const tab = await browserApi.tabs.get(tabId);
      if (tab?.id !== tabId || tab.active === false || documentUrl(tab.url) !== context.url) return denied('stale-document');
      const approved = await authorize(context, 'scan');
      if (!approved.ok) return denied(approved.reason);
      return contexts.has(context) && context.live ? { ok: true, documentEpoch: context.documentEpoch } : denied('stale-document');
    } catch { return denied('authorization-unavailable'); }
  }

  async function getAddress(context) {
    const initial = await authorize(context, 'generate');
    if (!initial.ok) throw Object.assign(new Error('site-not-allowed'), { reason: initial.reason });
    const result = await loadAddressCandidate();
    const final = await authorize(context, 'generate');
    if (!final.ok || final.revision !== initial.revision || final.documentEpoch !== initial.documentEpoch) {
      throw Object.assign(new Error('stale'), { reason: final.reason });
    }
    if (!/^[0-9]{7}$/.test(result?.postalCode) || ['prefecture', 'city', 'town'].some(key => typeof result[key] !== 'string' || !result[key] || result[key].length > 150)) throw new Error('invalid-address');
    return { postalCode: result.postalCode, prefecture: result.prefecture, city: result.city, town: result.town };
  }

  async function persist(next) {
    expectedWrite = signature(next);
    try {
      await saveSettings(next, browserApi.storage.local, profile);
      const readback = await readFresh();
      if (readback.state !== 'ok' || signature(readback.settings) !== expectedWrite) throw new Error('persistence-failed');
      state = readback;
      counter += 1;
    } catch {
      await refresh();
      throw new Error('persistence-failed');
    } finally { expectedWrite = null; }
  }


  function prepareChange(command, sender) {
    if (!isUiSender(sender)) throw new Error('invalid-ui-sender');
    const type = command?.type;
    if (!command || typeof command !== 'object' || Array.isArray(command) || typeof type !== 'string' ||
      !Object.hasOwn(COMMAND_KEYS, type) ||
      Object.keys(command).sort().join() !== ['expectedRevision', 'type', ...COMMAND_KEYS[type]].sort().join()) throw new Error('invalid-change');
    let origin = null;
    try {
      if (COMMAND_KEYS[type].includes('origin')) origin = originOf(command.origin);
      if (type === 'override-set') origin = originOf(command.record?.origin);
    } catch { throw new Error('invalid-change'); }
    if (command.expectedRevision !== revision()) throw new Error('stale-settings');
    return { type, origin };
  }

  function changePolicy(command, sender) {
    if (production) return Promise.reject(new Error('read-only'));
    let prepared;
    try { prepared = prepareChange(command, sender); }
    catch (error) { return Promise.reject(error); }
    const { type, origin } = prepared;
    const scope = type === 'reset' ? ALL_ORIGINS : CLOSING_TYPES.includes(type) ? origin : null;
    const release = scope === null ? () => {} : closeScope(scope);
    const stops = scope === null ? Promise.resolve([]) : stopContexts(context => scope === ALL_ORIGINS || context.origin === scope);
    const saved = enqueue(async () => {
      activeMutations += 1;
      try {
        const stored = await refresh();
        if (command.expectedRevision !== revision()) throw new Error('stale-settings');
        await persist(nextSettings(type, command, origin, stored, profile));
        return revision();
      } finally {
        activeMutations -= 1;
        release();
      }
    });
    return saved.then(async committed => ({ ok: true, revision: committed, saved: true, stop: summarize(await stops) }));
  }

  async function getState() {
    await enqueue(reconcileInternal);
    const reported = !production || state.state === 'ok' ? state.state : state.state === 'native-settings-absent' ? 'absent' : 'unreadable';
    return { revision: revision(), state: reported, readOnly: production, source: production ? 'native' : 'local',
      ...(production && state.state !== 'ok' ? { nativeError: state.state } : {}),
      settings: state.settings ? validateSettings(state.settings, profile) : null,
      legacyPresent: state.legacyPresent === true, stops: { ...stopTotals } };
  }

  function storageChanged(changes, area) {
    if (production) return;
    if (area !== undefined && area !== 'local') return;
    if (changes && typeof changes === 'object' && !Object.hasOwn(changes, POLICY_KEY)) return;
    const incoming = signature(changes?.[POLICY_KEY]?.newValue);
    if (changes?.[POLICY_KEY] && (incoming === expectedWrite || (state.state === 'ok' && incoming === signature(state.settings)))) return;
    invalidateAll();
    void enqueue(reconcileInternal);
  }

  function permissionsChanged() {
    invalidateAll();
    void enqueue(reconcileInternal);
  }

  function tabChanged(tabId, changeInfo) {
    const context = documents.get(tabId);
    if (!context || typeof changeInfo?.url !== 'string') return;
    let same = false;
    try { same = documentUrl(changeInfo.url) === context.url; } catch {}
    if (!same) void invalidateDocument(context);
  }

  function tabRemoved(tabId) {
    const context = documents.get(tabId);
    if (context) void invalidateDocument(context, { disconnected: true });
  }

  return { getState, changePolicy, bindDocument, authorize, getAddress, targetFor, stopOrigin, invalidateDocument,
    invalidateAll, acknowledgeStop, reconcile: () => enqueue(reconcileInternal), isUiSender, storageChanged,
    permissionsChanged, tabChanged, tabRemoved };
}

return Object.freeze({createSiteAuthority});
})(locationProfile.PROFILE, locationProfile.isProfileLocation, permissionChanges.COMMAND_KEYS, permissionChanges.nextSettings, settings.normalizeOrigin, settings.readSettings, settings.resolvePolicy, settings.saveSettings, settings.validateSettings, nativeSettings.createNativeSettings);
const background = ((PROFILE, createSiteAuthority, loadAddressCandidate) => {



const PROTOCOL = 4;
const PAGE_PORT = 'ifakerx-page-v4';
const MAX_IN_FLIGHT = 4;
const REQUEST_KEYS = ['protocol', 'type', 'requestId'];
const STOP_ACK_KEYS = ['protocol', 'type', 'stopId'];
const REVOKING_REASONS = ['site-excluded', 'needs-permission', 'stale-document'];
const KNOWN_ERRORS = ['stale-settings', 'invalid-ui-sender', 'invalid-change', 'site-conflict', 'settings-unavailable', 'persistence-failed'];

const hasExactKeys = (message, keys) => !!message && typeof message === 'object' && !Array.isArray(message) &&
  Object.keys(message).length === keys.length && keys.every(key => Object.hasOwn(message, key));

function installBackground({ browserApi = globalThis.browser, profile = PROFILE, stopTimeoutMs,
  loadAddressCandidate: addressLoader = loadAddressCandidate } = {}) {
  const production = profile?.kind === 'permission-scoped-https';
  const authority = createSiteAuthority({ browserApi, profile, stopTimeoutMs,
    loadAddressCandidate: () => addressLoader({ runtime: browserApi.runtime }) });
  browserApi.runtime.onConnect.addListener((port) => {
    const binding = port.name === PAGE_PORT ? authority.bindDocument(port) : null;
    if (!binding) { try { port.disconnect(); } catch {} return; }
    let inFlight = 0;
    let lastRequestId = 0;
    let chain = Promise.resolve();
    async function respond(message) {
      if (!binding.live) return;
      let response;
      try {
        if (message.type === 'authorize') response = await authority.authorize(binding, message.operation);
        else response = { ok: true, address: await authority.getAddress(binding) };
      } catch (error) {
        // A revoking denial keeps its reason, so an address request also invalidates the queue behind it.
        response = { ok: false, reason: REVOKING_REASONS.includes(error?.reason) ? error.reason : 'request-denied' };
      }
      try { port.postMessage({ ...response, protocol: PROTOCOL, type: 'response', requestId: message.requestId }); } catch {}
      if (response.ok === false && REVOKING_REASONS.includes(response.reason)) void authority.invalidateDocument(binding);
    }
    port.onDisconnect.addListener(() => { void authority.invalidateDocument(binding, { disconnected: true }); });
    port.onMessage.addListener((message) => {
      if (message?.protocol === PROTOCOL && message.type === 'stop-ack') {
        if (!hasExactKeys(message, STOP_ACK_KEYS) || !authority.acknowledgeStop(binding, message.stopId)) void authority.invalidateDocument(binding);
        return;
      }
      const keys = message?.type === 'authorize' ? [...REQUEST_KEYS, 'operation'] : REQUEST_KEYS;
      if (message?.protocol !== PROTOCOL || !['authorize', 'address'].includes(message.type) || !hasExactKeys(message, keys) ||
        !Number.isSafeInteger(message.requestId) || message.requestId <= lastRequestId || inFlight >= MAX_IN_FLIGHT) {
        void authority.invalidateDocument(binding);
        return;
      }
      lastRequestId = message.requestId;
      inFlight += 1;
      // A page may cancel a request and send the next one before this one settles, so requests queue instead of overlapping.
      chain = chain.then(() => respond(message)).finally(() => { inFlight -= 1; });
    });
  });
  browserApi.runtime.onMessage.addListener(async (message, sender) => {
    if (message?.protocol !== PROTOCOL || !authority.isUiSender(sender)) return { ok: false, reason: 'invalid-ui-sender' };
    try {
      if (message.type === 'ui-state' && hasExactKeys(message, ['protocol', 'type'])) return { ok: true, ...await authority.getState() };
      if (message.type === 'ui-change' && hasExactKeys(message, ['protocol', 'type', 'command'])) {
        if (production) return { ok: false, reason: 'read-only' };
        return await authority.changePolicy(message.command, sender);
      }
      if (message.type === 'popup-target' && hasExactKeys(message, ['protocol', 'type', 'tabId'])) return await authority.targetFor(message.tabId, sender);
      return { ok: false, reason: 'invalid-request' };
    } catch (error) {
      return { ok: false, reason: KNOWN_ERRORS.includes(error?.message) ? error.message : 'change-failed' };
    }
  });
  for (const changed of [browserApi.runtime.onInstalled, browserApi.runtime.onStartup]) changed?.addListener(() => { void authority.reconcile(); });
  browserApi.storage?.onChanged?.addListener(authority.storageChanged);
  browserApi.permissions?.onAdded?.addListener(() => { void authority.reconcile(); });
  browserApi.permissions?.onRemoved?.addListener(authority.permissionsChanged);
  browserApi.tabs?.onUpdated?.addListener(authority.tabChanged);
  browserApi.tabs?.onRemoved?.addListener(authority.tabRemoved);
  return authority;
}

return Object.freeze({installBackground});
})(locationProfile.PROFILE, permissions.createSiteAuthority, addresses.loadAddressCandidate);
background.installBackground();
})();
