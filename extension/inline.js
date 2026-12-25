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
const isAllowedLocation = location => locationProfile.isProfileLocation(location);
if (!document.defaultView || document.defaultView.top !== document.defaultView || !isAllowedLocation(new URL(document.location.href))) return;
if (globalThis.__iFakerXInlineStarted) return;
globalThis.__iFakerXInlineStarted = true;
const session = (() => {
const PROTOCOL = 4;
const PORT_NAME = 'ifakerx-page-v4';
const REQUEST_TIMEOUT_MS = 10000;
const MAX_WIRE_IN_FLIGHT = 3;

const hasExactKeys = (message, keys) => !!message && typeof message === 'object' && !Array.isArray(message) &&
  Object.keys(message).length === keys.length && keys.every(key => Object.hasOwn(message, key));

function createPageSession({ browserApi, location, onInvalidate = () => {} }) {
  let port = null;
  let stopped = false;
  let nextId = 0;
  let tail = Promise.resolve();
  const pending = new Map();
  const unanswered = new Set();
  const slotWaiters = [];

  function wakeWaiters() {
    for (const wake of slotWaiters.splice(0)) wake();
  }

  function shutdown(stopId) {
    if (stopped) return;
    stopped = true;
    for (const { resolve } of pending.values()) {
      resolve({ ok: false, reason: 'session-closed' });
    }
    pending.clear();
    unanswered.clear();
    wakeWaiters();
    if (port) {
      port.onMessage.removeListener(onMessage);
      port.onDisconnect.removeListener(close);
    }
    let tornDown = true;
    try { onInvalidate(); } catch { tornDown = false; }
    if (!port) return;
    if (stopId !== undefined && tornDown) {
      try { port.postMessage({ protocol: PROTOCOL, type: 'stop-ack', stopId }); } catch {}
    } else {
      try { port.disconnect(); } catch {}
    }
  }

  function close() { shutdown(); }

  function onMessage(message) {
    if (stopped) return;
    if (message?.protocol !== PROTOCOL) { shutdown(); return; }
    if (message.type === 'stop') {
      if (hasExactKeys(message, ['protocol', 'type', 'stopId']) && typeof message.stopId === 'string' && message.stopId !== '') shutdown(message.stopId);
      else shutdown();
      return;
    }
    if (message.type !== 'response') { shutdown(); return; }
    if (unanswered.delete(message.requestId)) wakeWaiters();
    const operation = pending.get(message.requestId);
    if (!operation) return;
    if (message.ok === true && operation.type === 'authorize' && (message.origin !== location.origin ||
      typeof message.revision !== 'string' || typeof message.documentEpoch !== 'string' || message.documentEpoch === '')) {
      shutdown();
      return;
    }
    operation.resolve(message);
  }

  try {
    port = browserApi.runtime.connect({ name: PORT_NAME });
    port.onMessage.addListener(onMessage);
    port.onDisconnect.addListener(close);
  } catch { stopped = true; }

  function send(type, fields, { signal } = {}) {
    if (signal?.aborted) return Promise.resolve({ ok: false, reason: 'cancelled' });
    let resolveRequest;
    let finished = false;
    let requestId = null;
    let timer = null;
    const request = new Promise(resolve => { resolveRequest = resolve; });
    function finish(response) {
      if (finished) return;
      finished = true;
      if (requestId !== null) pending.delete(requestId);
      if (timer !== null) clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      resolveRequest(response);
    }
    function abort() {
      finish({ ok: false, reason: 'cancelled' });
      wakeWaiters();
    }
    function restartTimer() {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(close, REQUEST_TIMEOUT_MS);
    }
    signal?.addEventListener('abort', abort, { once: true });
    const dispatched = tail.then(async () => {
      if (finished) return;
      if (signal?.aborted) { abort(); return; }
      while (!finished && !stopped && unanswered.size >= MAX_WIRE_IN_FLIGHT) {
        if (timer === null) restartTimer();
        await new Promise(resolve => { slotWaiters.push(resolve); });
      }
      if (finished) return;
      if (stopped || !port) { finish({ ok: false, reason: 'session-unavailable' }); return; }
      requestId = ++nextId;
      restartTimer();
      pending.set(requestId, { resolve: finish, type });
      unanswered.add(requestId);
      try { port.postMessage({ protocol: PROTOCOL, type, requestId, ...fields }); }
      catch { close(); }
      return request;
    });
    tail = dispatched.catch(() => {});
    return request;
  }

  return {
    authorize: (operation, options) => send('authorize', { operation }, options),
    requestAddress: async options => {
      const response = await send('address', {}, options);
      if (!response.ok) throw new Error('address-unavailable');
      return response.address;
    },
    requestName: async (nameStyle, options) => {
      const response = await send('name', { nameStyle }, options);
      if (!response.ok || !response.name) throw new Error('name-unavailable');
      return response.name;
    },
    close,
  };
}

return Object.freeze({createPageSession});
})();
const gesture = (() => {
function createGestureIntentRecorder({ document, isTrusted = event => event?.isTrusted === true }) {
  const window = document.defaultView;
  const listeners = [];
  let intent = null;
  let serial = 0;
  let navigationGeneration = 0;
  let destroyed = false;
  let handlers = {};

  function listen(target, type, listener) {
    target.addEventListener(type, listener, true);
    listeners.push(() => target.removeEventListener(type, listener, true));
  }

  function cancel(reason) {
    intent = null;
    handlers.onCancel?.(reason);
  }

  function dialogChanged(records) {
    return records.some(record => record.type === 'attributes' ? record.target.localName === 'dialog' :
      [...record.addedNodes, ...record.removedNodes].some(node => node.nodeType === 1 &&
        ((node.localName === 'dialog' && node.hasAttribute('open')) || node.querySelector?.('dialog[open]'))));
  }

  const observer = new window.MutationObserver(records => { if (dialogChanged(records)) cancel('dialog'); });
  observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });

  function flush() {
    if (dialogChanged(observer.takeRecords())) cancel('dialog');
  }

  function accepts() {
    return !destroyed && document.visibilityState === 'visible' && handlers.acceptsIntent?.() !== false;
  }

  function record(event, kind) {
    flush();
    if (!isTrusted(event) || !accepts()) return;
    intent = { kind, target: event.target, focusTarget: null, time: window.performance.now(), serial: ++serial,
      href: document.location.href, navigationGeneration,
      shiftKey: event.shiftKey === true, altKey: event.altKey === true, ctrlKey: event.ctrlKey === true, metaKey: event.metaKey === true };
    handlers.onIntent?.();
  }

  listen(document, 'pointerdown', event => record(event, 'pointer'));
  listen(document, 'keydown', event => {
    if (!isTrusted(event) || !accepts()) return;
    if ((event.key === 'Tab' || event.code === 'Tab') && !event.isComposing && event.keyCode !== 229 &&
      !event.altKey && !event.ctrlKey && !event.metaKey) record(event, 'tab');
    else cancel('key');
  });
  listen(document, 'focusin', event => {
    flush();
    if (!isTrusted(event) || !accepts() || !intent) return;
    intent.focusTarget = event.target;
    handlers.onIntent?.();
  });
  listen(document, 'focusout', event => {
    if (!intent || intent.focusTarget === event.target || (intent.kind === 'pointer' && intent.target === event.target)) cancel('focusout');
  });
  listen(window, 'blur', event => { if (event.target === window) cancel('blur'); });
  listen(document, 'visibilitychange', () => { if (document.visibilityState !== 'visible') cancel('visibility'); });
  function navigated(reason) { navigationGeneration++; cancel(reason); }
  for (const type of ['pagehide', 'hashchange', 'popstate']) listen(window, type, () => navigated(type));
  const navigation = window.navigation;
  if (typeof navigation?.addEventListener === 'function' && typeof navigation?.removeEventListener === 'function') {
    for (const type of ['navigate', 'currententrychange']) listen(navigation, type, () => navigated('navigation'));
  }

  return {
    setHandlers(value) { handlers = value; },
    peek() {
      flush();
      if (!intent) return null;
      if (intent.href !== document.location.href || intent.navigationGeneration !== navigationGeneration) { cancel('navigation'); return null; }
      const age = window.performance.now() - intent.time;
      if (age < 0 || age > 1000 || document.visibilityState !== 'visible') { intent = null; return null; }
      return intent;
    },
    clear() { intent = null; },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      intent = null;
      handlers = {};
      observer.disconnect();
      for (const remove of listeners.splice(0)) remove();
    }
  };
}

return Object.freeze({createGestureIntentRecorder});
})();
const loadFeatures = () => {
const generatorCore = (() => {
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

return Object.freeze({randomInt, NAME_STYLES, DEFAULT_PASSWORD_POLICY, normalizePasswordPolicy, PASSWORD_LENGTH_RANGE});
})();
const passwordCharacters = (() => {
const PASSWORD_CHARACTERS = Object.freeze({
  uppercase: 'ABCDEFGHJKLMNPQRSTUVWXYZ', lowercase: 'abcdefghijkmnopqrstuvwxyz',
  digits: '23456789', symbols: '!#$%&*+-=?@^_',
});
const PRINTABLE_ASCII = Array.from({ length: 95 }, (_, index) => String.fromCharCode(index + 32)).join('');
const uniqueCharacters = text => [...new Set(text)].join('');
const intersectCharacters = (left, right) => left === null ? right : right === null ? left : [...left].filter(character => right.includes(character)).join('');

function characterKind(character) {
  if (/[A-Z]/.test(character)) return 'uppercase';
  if (/[a-z]/.test(character)) return 'lowercase';
  if (/[0-9]/.test(character)) return 'digits';
  return 'symbols';
}

function characterToken(source, offset = 0) {
  const first = source[offset];
  if (!first) return null;
  if (first !== '\\') return first.charCodeAt(0) >= 32 && first.charCodeAt(0) <= 126 ? { text: first, end: offset + 1 } : null;
  const escaped = source[offset + 1];
  if (escaped === 'd') return { text: '0123456789', end: offset + 2 };
  if (escaped === 'w') return { text: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_', end: offset + 2 };
  if (escaped === 's') return { text: ' ', end: offset + 2 };
  return escaped && /[^A-Za-z0-9]/.test(escaped) ? { text: escaped, end: offset + 2 } : null;
}

function patternCharacterClass(source, offset = 0) {
  if (source[offset] !== '[') return characterToken(source, offset);
  let cursor = offset + 1;
  const negative = source[cursor] === '^';
  if (negative) cursor++;
  let characters = '';
  while (cursor < source.length && source[cursor] !== ']') {
    if (source.startsWith('&&', cursor) || source.startsWith('--', cursor) || source[cursor] === '[') return null;
    const token = characterToken(source, cursor);
    if (!token) return null;
    cursor = token.end;
    if (source[cursor] === '-' && source[cursor + 1] !== ']') {
      const last = characterToken(source, cursor + 1);
      if (!last || token.text.length !== 1 || last.text.length !== 1 || token.text > last.text) return null;
      for (let code = token.text.charCodeAt(0); code <= last.text.charCodeAt(0); code++) characters += String.fromCharCode(code);
      cursor = last.end;
    } else characters += token.text;
  }
  if (!characters || source[cursor] !== ']') return null;
  const unique = uniqueCharacters(characters);
  return { text: negative ? [...PRINTABLE_ASCII].filter(character => !unique.includes(character)).join('') : unique, end: cursor + 1 };
}

return Object.freeze({PASSWORD_CHARACTERS, PRINTABLE_ASCII, uniqueCharacters, intersectCharacters, characterKind, characterToken, patternCharacterClass});
})();
const passwordPattern = ((PRINTABLE_ASCII, patternCharacterClass) => {

function repetition(source) {
  if (source === '') return { minimum: 1, maximum: 1 };
  if (source === '+') return { minimum: 1, maximum: null };
  if (source === '*') return { minimum: 0, maximum: null };
  if (source === '?') return { minimum: 0, maximum: 1 };
  const match = /^\{(\d{1,6})(?:,(\d{0,6}))?\}$/.exec(source);
  if (!match) return null;
  return { minimum: Number(match[1]), maximum: match[2] === undefined ? Number(match[1]) : match[2] === '' ? null : Number(match[2]) };
}

function parsePasswordPattern(value) {
  if (typeof value !== 'string' || !value || value.length > 512) return null;
  let source = value.startsWith('^') ? value.slice(1) : value;
  if (source.endsWith('$') && !source.endsWith('\\$')) source = source.slice(0, -1);
  const required = [];
  let minimum = 0;
  let maximum = null;
  let clauses = 0;
  while (source.startsWith('(?=')) {
    if (++clauses > 16) return null;
    const length = /^\(\?=\.([+*?]|\{\d{1,6}(?:,\d{0,6})?\})(\$?)\)/.exec(source);
    if (length) {
      const bounds = repetition(length[1]);
      minimum = Math.max(minimum, bounds.minimum);
      if (bounds.maximum !== null && length[2] === '$') maximum = maximum === null ? bounds.maximum : Math.min(maximum, bounds.maximum);
      source = source.slice(length[0].length);
      continue;
    }
    if (!source.startsWith('(?=.*')) return null;
    const token = patternCharacterClass(source, 5);
    if (!token || source[token.end] !== ')') return null;
    required.push(token.text);
    source = source.slice(token.end + 1);
  }
  const token = source.startsWith('.') ? { text: PRINTABLE_ASCII, end: 1 } : patternCharacterClass(source);
  if (!token || (source[0] !== '[' && source[0] !== '\\' && source[0] !== '.')) return null;
  const bounds = repetition(source.slice(token.end));
  if (!bounds) return null;
  minimum = Math.max(minimum, bounds.minimum);
  if (bounds.maximum !== null) maximum = maximum === null ? bounds.maximum : Math.min(maximum, bounds.maximum);
  return { minimum, maximum, allowed: token.text, required };
}

return Object.freeze({parsePasswordPattern});
})(passwordCharacters.PRINTABLE_ASCII, passwordCharacters.patternCharacterClass);
const passwordRules = ((PRINTABLE_ASCII, characterKind, uniqueCharacters) => {

function splitClauses(source, separator) {
  const parts = [];
  let start = 0;
  let bracket = false;
  for (let cursor = 0; cursor < source.length; cursor++) {
    if (source[cursor] === '[') { if (bracket) return null; bracket = true; }
    else if (source[cursor] === ']') { if (!bracket) return null; bracket = false; }
    else if (!bracket && source[cursor] === separator) { parts.push(source.slice(start, cursor)); start = cursor + 1; }
  }
  if (bracket) return null;
  parts.push(source.slice(start));
  return parts;
}

function ruleCharacters(source) {
  const parts = splitClauses(source, ',');
  if (!parts || parts.length > 32) return null;
  let characters = '';
  for (const part of parts) {
    const token = part.trim().toLowerCase();
    if (token === 'ascii-printable' || token === 'unicode') characters += PRINTABLE_ASCII;
    else if (['upper', 'lower', 'digit', 'special'].includes(token)) {
      const kind = { upper: 'uppercase', lower: 'lowercase', digit: 'digits', special: 'symbols' }[token];
      characters += [...PRINTABLE_ASCII].filter(character => characterKind(character) === kind).join('');
    } else {
      const custom = part.trim();
      if (!custom.startsWith('[') || !custom.endsWith(']') || /[^\x20-\x7e]/.test(custom)) return null;
      characters += custom.slice(1, -1);
    }
  }
  return uniqueCharacters(characters);
}

function parsePasswordRules(value) {
  if (value === null || value === undefined || value.trim() === '') return null;
  const result = { minimum: 0, maximum: null, allowed: null, required: [], maxConsecutive: null, unsupported: false };
  if (value.length > 2048) return { ...result, unsupported: true };
  const clauses = splitClauses(value, ';');
  if (!clauses || clauses.length > 32) return { ...result, unsupported: true };
  let allowed = '';
  for (const clause of clauses) {
    if (!clause.trim()) continue;
    const boundary = clause.indexOf(':');
    if (boundary < 0) return { ...result, unsupported: true };
    const key = clause.slice(0, boundary).trim().toLowerCase();
    const text = clause.slice(boundary + 1).trim();
    if (!text) continue;
    if (['minlength', 'maxlength', 'max-consecutive'].includes(key)) {
      if (!/^\d{1,6}$/.test(text)) return { ...result, unsupported: true };
      const number = Number(text);
      if (key === 'minlength') result.minimum = Math.max(result.minimum, number);
      else {
        const property = key === 'maxlength' ? 'maximum' : 'maxConsecutive';
        result[property] = result[property] === null ? number : Math.min(result[property], number);
      }
    } else if (key === 'allowed' || key === 'required') {
      const characters = ruleCharacters(text);
      if (characters === null) return { ...result, unsupported: true };
      allowed += characters;
      if (key === 'required' && characters) result.required.push(characters);
    } else return { ...result, unsupported: true };
  }
  result.allowed = allowed ? uniqueCharacters(allowed) : PRINTABLE_ASCII;
  return result;
}

return Object.freeze({parsePasswordRules});
})(passwordCharacters.PRINTABLE_ASCII, passwordCharacters.characterKind, passwordCharacters.uniqueCharacters);
const passwordForm = ((normalizePasswordPolicy, randomInt, PASSWORD_LENGTH_RANGE, PASSWORD_CHARACTERS, PRINTABLE_ASCII, characterKind, intersectCharacters, uniqueCharacters, parsePasswordPattern, parsePasswordRules) => {




function passwordConstraintsFor(entries) {
  const result = { minimum: 0, maximum: null, allowed: null, required: [], maxConsecutive: null, unsupported: false };
  function merge(rule) {
    if (!rule) return;
    result.minimum = Math.max(result.minimum, rule.minimum ?? 0);
    if (rule.maximum !== null && rule.maximum !== undefined) result.maximum = result.maximum === null ? rule.maximum : Math.min(result.maximum, rule.maximum);
    if (rule.allowed !== undefined) result.allowed = intersectCharacters(result.allowed, rule.allowed);
    result.required.push(...(rule.required || []));
    if (rule.maxConsecutive !== null && rule.maxConsecutive !== undefined) result.maxConsecutive = result.maxConsecutive === null ? rule.maxConsecutive : Math.min(result.maxConsecutive, rule.maxConsecutive);
    if (rule.unsupported) result.unsupported = true;
  }
  for (const entry of entries) {
    if (!['newPassword', 'confirmPassword'].includes(entry.role)) continue;
    merge({ minimum: Math.max(0, entry.el.minLength), maximum: entry.el.maxLength >= 0 ? entry.el.maxLength : null });
    merge(parsePasswordPattern(entry.el.getAttribute('pattern')));
    merge(parsePasswordRules(entry.el.getAttribute('passwordrules')));
    if (entry.hintConstraint?.kind === 'password') merge({ ...entry.hintConstraint, allowed: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789' });
  }
  result.required = [...new Set(result.required)];
  return result.minimum === 0 && result.maximum === null && result.allowed === null && result.required.length === 0 &&
    result.maxConsecutive === null && !result.unsupported ? null : result;
}

function exceedsRunLimit(value, maximum) {
  if (maximum === null) return false;
  let run = 0;
  let previous = null;
  for (const character of value) {
    run = character === previous ? run + 1 : 1;
    if (run > maximum) return true;
    previous = character;
  }
  return false;
}

function matchesPasswordConstraints(value, rules) {
  if (rules.unsupported || value.length < rules.minimum || (rules.maximum !== null && value.length > rules.maximum)) return false;
  if (rules.allowed !== null && [...value].some(character => !rules.allowed.includes(character))) return false;
  if (rules.required.some(group => ![...value].some(character => group.includes(character)))) return false;
  return !exceedsRunLimit(value, rules.maxConsecutive);
}

function fitsDeclaredPasswordRules(element, value) {
  const rules = parsePasswordRules(element.getAttribute('passwordrules'));
  return !rules || matchesPasswordConstraints(value, rules);
}

function generateFormPassword(source, inputPolicy, constraints) {
  const policy = normalizePasswordPolicy(inputPolicy);
  const rules = constraints ?? { minimum: 0, maximum: null, allowed: null, required: [], maxConsecutive: null, unsupported: false };
  const minimum = Math.max(PASSWORD_LENGTH_RANGE.minimum, rules.minimum);
  const maximum = Math.min(PASSWORD_LENGTH_RANGE.maximum, rules.maximum ?? PASSWORD_LENGTH_RANGE.maximum);
  if (rules.unsupported || maximum < minimum || rules.required.length > 32 || rules.maxConsecutive === 0) return null;
  const length = Math.max(minimum, Math.min(policy.length, maximum));
  const groups = Object.entries(PASSWORD_CHARACTERS).filter(([kind]) => policy[kind]).map(([kind, alphabet]) =>
    rules.allowed === null ? alphabet : intersectCharacters(alphabet, rules.allowed) ||
      [...rules.allowed].filter(character => characterKind(character) === kind).join('')).filter(Boolean);
  for (const required of rules.required) {
    const allowed = intersectCharacters(required, rules.allowed);
    if (!allowed) return null;
    groups.push(intersectCharacters(allowed, Object.values(PASSWORD_CHARACTERS).join('')) || allowed.replaceAll(' ', '') || allowed);
  }
  const requirements = [...new Set(groups)].sort((left, right) => left.length - right.length);
  const alphabet = uniqueCharacters(requirements.join(''));
  if (alphabet.length < 2 || [...alphabet].some(character => !PRINTABLE_ASCII.includes(character))) return null;
  const pick = choices => choices[randomInt(choices.length, source)];
  const characters = [];
  for (const group of requirements) if (!characters.some(character => group.includes(character))) characters.push(pick(group));
  if (characters.length > length) return null;
  while (characters.length < length) {
    const previous = characters.at(-1);
    let run = 0;
    for (let position = characters.length - 1; position >= 0 && characters[position] === previous; position--) run++;
    const choices = rules.maxConsecutive !== null && run >= rules.maxConsecutive ? alphabet.replaceAll(previous, '') : alphabet;
    characters.push(pick(choices));
  }
  for (let position = characters.length - 1; position > 0; position--) {
    const other = randomInt(position + 1, source);
    [characters[position], characters[other]] = [characters[other], characters[position]];
    if (exceedsRunLimit(characters, rules.maxConsecutive)) [characters[position], characters[other]] = [characters[other], characters[position]];
  }
  const password = characters.join('');
  return matchesPasswordConstraints(password, rules) ? password : null;
}

return Object.freeze({passwordConstraintsFor, matchesPasswordConstraints, fitsDeclaredPasswordRules, generateFormPassword});
})(generatorCore.normalizePasswordPolicy, generatorCore.randomInt, generatorCore.PASSWORD_LENGTH_RANGE, passwordCharacters.PASSWORD_CHARACTERS, passwordCharacters.PRINTABLE_ASCII, passwordCharacters.characterKind, passwordCharacters.intersectCharacters, passwordCharacters.uniqueCharacters, passwordPattern.parsePasswordPattern, passwordRules.parsePasswordRules);
const phoneData = (() => {
const PHONE_DATA = {"payload":"{\"version\":1,\"asOf\":\"2026-12-01\",\"expiresAt\":\"2027-02-28T15:00:00.000Z\",\"prefixes\":[\"070500\",\"070580\",\"070637\",\"070638\",\"070639\",\"070686\",\"070687\",\"070688\",\"070689\",\"070967\",\"070968\",\"070969\",\"070980\",\"070981\",\"070982\",\"070983\",\"070984\",\"070985\",\"070986\",\"070987\",\"070988\",\"070989\",\"070990\",\"070991\",\"070992\",\"070993\",\"070994\",\"070995\",\"070996\",\"070997\",\"070998\",\"070999\"],\"sources\":[{\"url\":\"https://www.soumu.go.jp/main_sosiki/joho_tsusin/top/tel_number/number_shitei.html\",\"sha256\":\"e608e8810f37e15580b4e803be0bfbe451ccd20187c5fdf613e5ef903792752a\"},{\"url\":\"https://www.soumu.go.jp/main_content/001090878.xlsx\",\"sha256\":\"e26049bd8acbbffedce4087d42a516bcf3d301ef864ecfa369581b052c3ddc96\"}]}","sha256":"84a192d56ecf387c6acfde17597737db852887c44be3c1ad0435a42be74ea4b7"};

return Object.freeze({PHONE_DATA});
})();
const phone = ((PHONE_DATA, randomInt) => {


const PHONE_DATA_TTL_DAYS = 90;
const INDEX_URL = 'https://www.soumu.go.jp/main_sosiki/joho_tsusin/top/tel_number/number_shitei.html';
const DAY = 86_400_000;
let verified = null;

function exactKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...keys].sort());
}

function isCurrent(policy, now) {
  return typeof now === 'number' && Number.isFinite(now) && now >= policy.start && now < policy.deadline;
}

function inspection(status, { asOf = null, expiresAt = null, daysRemaining = null, policy = null } = {}) {
  return { status, asOf, expiresAt, daysRemaining, policy };
}

async function inspectPhoneData(data = PHONE_DATA, { now = Date.now(), crypto: source = globalThis.crypto } = {}) {
  try {
    if (!exactKeys(data, ['payload', 'sha256']) || typeof data.payload !== 'string' || data.payload.length > 100_000 ||
      !/^[a-f0-9]{64}$/.test(data.sha256) || typeof now !== 'number' || !Number.isFinite(now)) return inspection('invalid');
    const bytes = await source.subtle.digest('SHA-256', new TextEncoder().encode(data.payload));
    const digest = Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join('');
    if (digest !== data.sha256) return inspection('invalid');
    const payload = JSON.parse(data.payload);
    if (!exactKeys(payload, ['version', 'asOf', 'expiresAt', 'prefixes', 'sources']) || payload.version !== 1 ||
      typeof payload.asOf !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(payload.asOf)) return inspection('invalid');
    const start = Date.parse(payload.asOf + 'T00:00:00+09:00');
    const deadline = start + PHONE_DATA_TTL_DAYS * DAY;
    if (!Number.isFinite(start) || new Date(start + 9 * 3_600_000).toISOString().slice(0, 10) !== payload.asOf ||
      payload.expiresAt !== new Date(deadline).toISOString()) return inspection('invalid');
    if (!Array.isArray(payload.prefixes) || payload.prefixes.length > 900 ||
      payload.prefixes.some(prefix => typeof prefix !== 'string' || !/^070[1-9]\d{2}$/.test(prefix)) ||
      payload.prefixes.some((prefix, index) => index > 0 && payload.prefixes[index - 1] >= prefix)) return inspection('invalid');
    if (!Array.isArray(payload.sources) || payload.sources.length !== 2 || payload.sources.some(item =>
      !exactKeys(item, ['url', 'sha256']) || typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256)) ||
      payload.sources[0].url !== INDEX_URL || !/^https:\/\/www\.soumu\.go\.jp\/main_content\/[0-9]{9}\.xlsx$/.test(payload.sources[1].url)) return inspection('invalid');
    const { asOf, expiresAt } = payload;
    if (now < start) return inspection('not-yet-valid', { asOf, expiresAt });
    if (now >= deadline) return inspection('expired', { asOf, expiresAt, daysRemaining: 0 });
    const policy = Object.freeze({ start, deadline, prefixes: Object.freeze([...payload.prefixes]) });
    return inspection('valid', { asOf, expiresAt, daysRemaining: Math.ceil((deadline - now) / DAY), policy });
  } catch { return inspection('invalid'); }
}

async function validatePhoneData(data = PHONE_DATA, options = {}) {
  const result = await inspectPhoneData(data, options);
  return result.status === 'valid' ? result.policy : null;
}

async function generatePhoneCandidate({ data = PHONE_DATA, now = Date.now(), crypto: source = globalThis.crypto } = {}) {
  verified = null;
  try {
    const digestCrypto = source && 'subtle' in source ? source : globalThis.crypto;
    const policy = await validatePhoneData(data, { now, crypto: digestCrypto });
    if (!policy || policy.prefixes.length === 0) return null;
    const value = policy.prefixes[randomInt(policy.prefixes.length, source)] + String(randomInt(100_000, source)).padStart(5, '0');
    verified = { data, payload: data.payload, sha256: data.sha256, policy };
    return value;
  } catch { return null; }
}

function isPhoneCandidate(value, { data = PHONE_DATA, now = Date.now() } = {}) {
  if (!verified || verified.data !== data || verified.payload !== data.payload || verified.sha256 !== data.sha256 ||
    !isCurrent(verified.policy, now) || typeof value !== 'string') return false;
  const digits = /^070-\d{4}-\d{4}$/.test(value) ? value.replaceAll('-', '') : value;
  return /^070[1-9]\d{7}$/.test(digits) && verified.policy.prefixes.includes(digits.slice(0, 6));
}

return Object.freeze({validatePhoneData, generatePhoneCandidate, isPhoneCandidate});
})(phoneData.PHONE_DATA, generatorCore.randomInt);
const analyzerRoles = (() => {
const ROLE_TEXT = {
  family: '姓 氏 苗字 名字 姓(漢字) lastname familyname surname'.split(' '),
  given: '名 名(漢字) firstname givenname forename'.split(' '),
  fullName: '氏名 名前 お名前 氏名(漢字) お名前(漢字) fullname'.split(' '),
  familyKana: ('セイ せい ミョウジ みょうじ 姓(カナ) 姓(フリガナ) 姓(ふりがな) 姓カナ 姓フリガナ フリガナ(姓) ふりがな(姓) フリガナ(セイ) ふりがな(せい) カナ(セイ) 姓(セイ) 姓(せい) ' +
    'セイ(カナ) せい(ふりがな) lastnamekana familynamekana lastnamefurigana').split(' '),
  givenKana: ('メイ めい 名(カナ) 名(フリガナ) 名(ふりがな) 名カナ 名フリガナ フリガナ(名) ふりがな(名) フリガナ(メイ) ふりがな(めい) カナ(メイ) 名(メイ) 名(めい) メイ(カナ) ' +
    'めい(ふりがな) firstnamekana givennamekana firstnamefurigana').split(' '),
  fullKana: ('フリガナ ふりがな カナ 氏名(フリガナ) 氏名(ふりがな) 氏名(カナ) お名前(フリガナ) お名前(ふりがな) お名前(カナ) フリガナ(カナ) ふりがな(ふりがな) fullnamekana ' +
    'furigana kana').split(' '),
  username: 'ユーザー名 ユーザ名 ユーザーid ユーザid ログインid username userid loginid'.split(' '),
  postal: ['郵便番号', '〒'],
  prefecture: ['都道府県'],
  city: ['市区町村'],
  town: '町名 町域 大字'.split(' '),
  tel: '電話番号 お電話番号 携帯電話番号 携帯番号 携帯電話 tel'.split(' '),
  unsupported: '住所 住所1 住所2 ご住所 ご住所1 ご住所2'.split(' '),
};
const ATTR_ROLE = {
  family_name: 'family', last_name: 'family', lastname: 'family',
  given_name: 'given', first_name: 'given', firstname: 'given',
  family_kana: 'familyKana', given_kana: 'givenKana', username: 'username', user_name: 'username',
};
const AUTOCOMPLETE_ROLE = {
  'family-name': 'family', 'given-name': 'given', name: 'fullName', username: 'username',
  'postal-code': 'postal', 'address-level1': 'prefecture', 'address-level2': 'city', 'address-line1': 'town', tel: 'tel',
};
for (const field of ('street-address address-line2 address-line3 address-level3 address-level4 tel-national ' +
  'tel-area-code tel-local tel-local-prefix tel-local-suffix tel-country-code tel-extension').split(' ')) AUTOCOMPLETE_ROLE[field] = 'unsupported';
const AC_MODIFIERS = 'shipping billing home work mobile fax pager webauthn'.split(' ');
const SCOPE_MODIFIERS = AC_MODIFIERS.slice(0, 2);
const ROLE_ORDER = ('family given fullName familyKana givenKana fullKana username birthday tel town city prefecture ' +
  'postal newPassword confirmPassword').split(' ');
const KANA_ROLES = ['familyKana', 'givenKana', 'fullKana'];
const ADDRESS_ROLES = ['postal', 'prefecture', 'city', 'town'];
const ADDRESS_VALUE_KEYS = { postal: 'postalCode', prefecture: 'prefecture', city: 'city', town: 'town' };

const NEED = '(?:必須|任意)';
const HYPHEN = 'ハイフン(?:なし|無し|不要)';
const FORMAT_NOTE = new RegExp(`^(?:${NEED}[・、,/]?)?(?:全角(カタカナ|カナ|フリガナ|ひらがな|ふりがな|かな|漢字)?|半角(?:英数字?|英字|数字)?(?:[・、,/]?${HYPHEN})?|${HYPHEN})` +
  `(?:で)?(?:入力|のみ)?(?:[・、,/]?${NEED})?$`);
const SCRIPTS = { カタカナ: '(カナ)', カナ: '(カナ)', フリガナ: '(カナ)', ひらがな: '(ふりがな)', ふりがな: '(ふりがな)', かな: '(ふりがな)', 漢字: '(漢字)' };

const NECESSITY = /[(\[【]?\s*(必須|任意|required|optional)\s*[)\]】]?/g;

function textKey(text) {
  return String(text || '').normalize('NFKC').toLowerCase()
    .replace(/[(\[【]([^()[\]【】]*)[)\]】]/g, (whole, note) => {
      const match = FORMAT_NOTE.exec(note.replace(/[*※\s]/g, ''));
      return match ? SCRIPTS[match[1]] || '' : whole;
    })
    .replace(NECESSITY, '')
    .replace(/[*＊※:：\s]/g, '');
}
const TEXT_INDEX = new Map(Object.entries(ROLE_TEXT).flatMap(([role, texts]) => texts.map((text) => [textKey(text), role])));
const HALF_WIDTH_ROLES = ['username', 'postal', 'tel'];

function labelRole(text) {
  const role = TEXT_INDEX.get(textKey(text));
  if (!role || role === 'unsupported') return role;
  return String(text).normalize('NFKC').includes(HALF_WIDTH_ROLES.includes(role) ? '全角' : '半角') ? undefined : role;
}

function autocompleteTokens(el) {
  const autocomplete = el.getAttribute('autocomplete');
  if (autocomplete === null) return null;
  return autocomplete.toLowerCase().split(/\s+/).filter((token) => token && !token.startsWith('section-') && !AC_MODIFIERS.includes(token));
}

function autocompleteRole(el) {
  const tokens = autocompleteTokens(el);
  if (!tokens || !tokens.length) return undefined;
  const field = tokens[tokens.length - 1];
  if (field === 'on' || field === 'off') return undefined;
  return AUTOCOMPLETE_ROLE[field] || null;
}

const PARTY_NOUN = "(?:address(?:es)?|details|info(?:rmation)?|contact|name|first|last|e-?mail|phone|post(?:al| ?code)|country|zip|city)";
const JP_DESTINATION = '(?:緊急(?:時の?|の)?ご?連絡|配送|届け?|送[付り]|請求|勤務)先|受取人';
const JP_DATA = '(?:配送|請求)(?:情報|住所)';
const JP_KIN = '保護者|親権者|両親|家族|配偶者|子(?:供|ども|様|さ[まん])';
const JP_ALWAYS = new RegExp(`${JP_DESTINATION}|${JP_DATA}(?!(?:・[^()・、]{1,8})?(?:のご?(?:入力|登録))?[はの]?不要)|` +
  `(?:${JP_KIN})様?の(?:ご?(?:連絡先|住所|情報)|お?(?:氏名|名前|電話)|メール)`);
const OTHER_PARTY = new RegExp(`${JP_DESTINATION}|${JP_DATA}|${JP_KIN}`);
const PARTY = '(?:shipping|billing|delivery|recipient)';
const RELATIVE = '(?:(?:legal )?guardian|parent|child(?:ren)?|spouse)';
const OWNED = `\\b(?:${PARTY}|${RELATIVE})(?:['’]?s)? ${PARTY_NOUN}\\b|\\bemergency[- ]contacts?\\b`;
const OWNED_PHRASE = new RegExp(`${OWNED}|[-–—:(/] ?${PARTY}(?: ?(?:and|&|/) ?${PARTY})?[ *]*(?:[()]|$)`);
const PROMO = /\b(?:free|no|without|save) (?:shipping|billing|delivery)(?: (?:info|information|details|address(?:es)?))?\b/g;
const PARTY_PHRASE = new RegExp(`^(?:(?:your|the) )?(?:${PARTY}|${RELATIVE})\\b|\\b${PARTY}[^a-z]*$|` +
  `${OWNED}|(?:\\b(?:of|for)\\b|[(\\[【/:]|[-–—])\\s*(?:(?:your|the|an?)\\s+)?${RELATIVE}(?:['’]?s)?\\b`);
const PARTY_ATTRIBUTE = new RegExp(`(?:^|[^a-z0-9])(?:${PARTY}|guardian|parent|spouse|emergency|(?:ship|bill|child)(?:[^a-z0-9]|to))`);
const REGISTRATION_TITLE = /^(?:新規)?会員登録|^(?:(?:account|member|user) )?(?:sign[ -]?up|create (?:an? |your )?(?:account|profile)|(?:registration|register\b)(?![^(\-–—]*\b(?:shipping|billing|delivery|recipient|address|guardian|parent|child|spouse|emergency)))/;
const HEADINGS = 'h1, h2, h3, h4, h5, h6, [role=heading]';

const normalized = (text) => String(text || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const CAPTION_PREFIX = /^(?:step\s*\d+[:.)]?\s*|\(?\d+[.):]\s*|[*※・]+\s*)/;
function namesOtherParty(text) {
  const phrase = normalized(text);
  return OTHER_PARTY.test(phrase.replace(/ /g, '')) || PARTY_PHRASE.test(phrase.replace(CAPTION_PREFIX, ''));
}
const titlesOtherParty = (text) => {
  const phrase = normalized(text);
  const registers = REGISTRATION_TITLE.test(phrase.replace(CAPTION_PREFIX, ''));
  return JP_ALWAYS.test(phrase.replace(/ /g, '')) || OWNED_PHRASE.test(registers ? phrase.replace(PROMO, '') : phrase) ||
    (!registers && namesOtherParty(phrase));
};
const attributeOfOtherParty = (node) => ['name', 'id'].some((name) =>
  PARTY_ATTRIBUTE.test((node.getAttribute(name) || '').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()));

function underForeignHeading(el) {
  let scope = el.form;
  if (!scope) return false;
  for (let depth = 0, node; depth < 3 && (node = scope.parentElement) && !node.matches('body, html') &&
    node.querySelectorAll('form').length === 1; depth++) scope = node;
  const headings = [...scope.querySelectorAll(HEADINGS)];
  if (!headings.some((heading) => titlesOtherParty(heading.textContent))) return false;
  let rank = Infinity;
  for (const heading of headings.reverse()) {
    const own = Number(heading.getAttribute('aria-level') || /^h(\d)$/.exec(heading.localName)?.[1] || 2);
    if (own >= rank || !(heading.compareDocumentPosition(el) & 4) || hiddenReason(heading)) continue;
    let block = heading.parentElement;
    while (block !== scope && !block.querySelector('input:not([type=hidden]), select, textarea')) block = block.parentElement;
    if (!block.contains(el)) continue;
    if (titlesOtherParty(heading.textContent)) return true;
    rank = own;
  }
  return false;
}

function belongsToOtherParty(el) {
  if (attributeOfOtherParty(el) || labelTexts(el).some(namesOtherParty)) return true;
  if (el.form && (attributeOfOtherParty(el.form) || labelTexts(el.form, false).some(titlesOtherParty))) return true;
  for (let node = el.parentElement; node && node !== el.form; node = node.parentElement) {
    const caption = node.localName === 'tr' ? node.querySelector(':scope > th') :
      node.localName === 'dd' ? node.previousElementSibling : node.querySelector(':scope > legend');
    if ([...labelTexts(node, false), caption?.textContent].some(titlesOtherParty)) return true;
    if (node.localName === 'fieldset' && attributeOfOtherParty(node)) return true;
  }
  return underForeignHeading(el);
}

function autocompleteContext(el) {
  const tokens = (el.getAttribute('autocomplete') || '').toLowerCase().split(/\s+/).filter(Boolean);
  return {
    sections: tokens.filter((token) => token.startsWith('section-')).join(','),
    scoped: tokens.some((token) => SCOPE_MODIFIERS.includes(token)),
    foreign: belongsToOtherParty(el),
  };
}

function labelText(node) {
  if (!node.querySelector('select, datalist')) return node.textContent;
  const copy = node.cloneNode(true);
  for (const choices of copy.querySelectorAll('select, datalist')) choices.remove();
  return copy.textContent;
}

function labelTexts(el, includePlaceholder = true) {
  const doc = el.ownerDocument;
  const out = [];
  if (el.labels?.forEach) for (const label of el.labels) out.push(labelText(label));
  const aria = el.getAttribute('aria-label');
  if (aria) out.push(aria);
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) for (const id of labelledBy.split(/\s+/)) { const node = doc.getElementById(id); if (node) out.push(labelText(node)); }
  const placeholder = el.getAttribute('placeholder');
  if (includePlaceholder && placeholder) out.push(placeholder);
  return out;
}

function settledLabelText(node) {
  if (!node) return '';
  const copy = node.cloneNode(true);
  for (const message of copy.querySelectorAll('[role="alert"], [role="status"], [aria-live]')) message.remove();
  return copy.textContent.trim() ? copy.textContent : node.textContent;
}

function settledLabels(el) {
  return [...el.labels || []].map(settledLabelText).concat(el.getAttribute('aria-label') || '',
    (el.getAttribute('aria-labelledby') || '').split(/\s+/).map((id) => settledLabelText(el.ownerDocument.getElementById(id)))
  ).map(normalized).filter(Boolean);
}

const EMAIL_LABEL = new RegExp('^(?:confirm|repeat|re-?enter)?(?:e-?mail(?:address)?|メールアドレス|電子メール)' +
  '(?:[([【・]?(?:confirm(?:ation)?|repeat|again|re-?enter|確認(?:用|のため)?(?:再入力)?|再入力用?)[)\\]】]?)?$');
const isEmailLabel = (text) => EMAIL_LABEL.test(textKey(text));

const isTextInput = (el) => el.localName === 'input' && el.type === 'text';
const isEmailText = (el) => isTextInput(el) && settledLabels(el).some(isEmailLabel);

const CODE_TEXT = /verification|verify|otp|code|確認(?:コード|番号)|認証(?:コード|番号)|ワンタイムパスワード/;
const USER_NAME = /user ?name|user ?id|ユーザー? ?(?:名|id)/;
const USERNAME_TEXT = new RegExp(`${USER_NAME.source}|login ?id|ログイン ?id`);
const ALTERNATIVE_TEXT = /\bor\b|\/|または|もしくは/;
const unmarked = (text) => text.replace(NECESSITY, ' ').replace(/^[\s*※:・]+/, '');

const PURPOSE_NOTE = /^((?:e-?mail(?: address)?|メールアドレス|電子メール) ?)[(\[【]([^)\]】]*)[)\]】]/;
const withoutPurpose = (text) => unmarked(text).replace(PURPOSE_NOTE,
  (whole, heading, note) => ALTERNATIVE_TEXT.test(note) ? whole : heading);

function mentionsEmail(el) {
  const texts = labelTexts(el).map((text) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' '));
  return isTextInput(el) && texts.some((text) => /e-?mail|メール/.test(text)) &&
    !texts.some((text) => CODE_TEXT.test(text) || USER_NAME.test(withoutPurpose(text)));
}

function birthdayRole(el) {
  const labels = labelTexts(el).map(textKey).filter(Boolean);
  const meanings = labels.map(label => label.replace(/\(?yyyy\/mm\/dd\)?/g, '')).filter(Boolean);
  const birthdayWords = '生年月日 誕生日 birthday birthdate dateofbirth dob'.split(' ');
  const semanticMeanings = labelTexts(el, false).map(textKey).map(label => label.replace(/\(?yyyy\/mm\/dd\)?/g, '')).filter(Boolean);
  const identifiers = [el.name, el.id].filter(Boolean).map(value => value.toLowerCase().replace(/[_-]/g, ''));
  const tokens = autocompleteTokens(el);
  const field = tokens?.[tokens.length - 1];
  const birthday = field === 'bday' || semanticMeanings.some(value => birthdayWords.includes(value)) || identifiers.some(value => birthdayWords.includes(value));
  if (!birthday) return undefined;
  const formatKnown = el.type === 'date' ? field === 'bday' || semanticMeanings.length > 0 : labels.some(value => value.includes('yyyy/mm/dd'));
  if (meanings.some(value => !birthdayWords.includes(value)) ||
    [el.name, el.id].some(value => ATTR_ROLE[value?.toLowerCase()]) ||
    identifiers.some(value => /delivery|shipping|reservation|appointment/.test(value)) ||
    (field && !['bday', 'on', 'off'].includes(field)) ||
    !formatKnown) return { role: null };
  return { role: 'birthday', source: field === 'bday' ? 'autocomplete' : 'label' };
}

function statedRole(el) {
  const birthday = birthdayRole(el);
  if (birthday !== undefined) return birthday;
  const ac = autocompleteRole(el);
  if (ac !== undefined) {
    const tokens = autocompleteTokens(el);
    return { role: ac, source: 'autocomplete', line1: tokens[tokens.length - 1] === 'address-line1' };
  }
  const roles = new Set();
  let kana = 'kata';
  const texts = labelTexts(el);
  for (const text of texts) {
    const role = labelRole(text);
    if (role) {
      roles.add(role);
      if (/[ぁ-ゖ]/.test(text) && !/[ァ-ヶ]/.test(text)) kana = 'hira';
    }
  }
  const hasExplicitLabel = texts.some((text) => textKey(text) !== '');
  if (!hasExplicitLabel || roles.size > 0) {
    for (const attribute of [el.getAttribute('name'), el.id]) {
      const attributeRole = attribute && ATTR_ROLE[attribute.toLowerCase()];
      if (attributeRole) roles.add(attributeRole);
    }
  }
  if (roles.size > 1) return { role: null, ambiguous: true, candidates: [...roles] };
  if (roles.size === 0) return { role: null };
  return { role: [...roles][0], source: 'label', kana };
}

function resolveRole(el) {
  const resolved = statedRole(el);
  const emailText = isEmailText(el);
  return { ...resolved, emailLabel: emailText || (isTextInput(el) && isEmailLabel(el.getAttribute('placeholder'))),
    ...(resolved.role === 'username' && (emailText || mentionsEmail(el)) ? { email: true } : {}) };
}

function hiddenReason(el) {
  const win = el.ownerDocument.defaultView;
  if (el.type === 'hidden' || el.closest('[hidden]')) return 'hidden';
  for (let node = el; node; node = node.parentElement) if (win.getComputedStyle(node).display === 'none') return 'hidden';
  const visibility = win.getComputedStyle(el).visibility;
  if (visibility === 'hidden' || visibility === 'collapse') return 'hidden';
  return null;
}

function ineligibleReason(el) {
  return hiddenReason(el) || (el.disabled || el.closest('fieldset[disabled]') ? 'disabled' : null) ||
    (el.readOnly ? 'readonly' : null) || (el.closest('[inert]') ? 'inert' : null);
}

const OFF_SCREEN = -500;
const pixels = (value) => /%\s*$/.test(value) ? 0 : parseFloat(value) || 0;

function translation(style) {
  const [, kind, list] = /(matrix3d|matrix|translate(?:3d|X|Y)?)\(([^)]*)\)/i.exec(style.transform) ?? [];
  const values = (list ?? '').split(',').map(pixels);
  const [x = 0, y = 0] = kind === 'matrix' ? values.slice(4) : kind === 'matrix3d' ? values.slice(12) :
    /y$/i.test(kind ?? '') ? [0, values[0]] : values;
  const [alongX = 0, alongY = 0] = (style.translate || '').split(' ').map(pixels);
  return [x + alongX, y + alongY];
}

function offScreen(el, style) {
  const positioned = ['absolute', 'fixed', 'relative'].includes(style.position);
  const [x, y] = translation(style);
  const before = [x, y, pixels(style.marginLeft), pixels(style.marginTop), ...(positioned ? [pixels(style.left), pixels(style.top)] : [])];
  const beyond = [-x, ...(positioned ? [pixels(style.right)] : [])];
  if (![...before, ...beyond].some((shift) => shift <= OFF_SCREEN)) return false;
  const { width, height, left, right, bottom } = el.getBoundingClientRect();
  const { scrollX, scrollY, innerWidth } = el.ownerDocument.defaultView;
  return !(width > 0 && height > 0 && right + scrollX > 0 && bottom + scrollY > 0 && left < innerWidth);
}

function clippedAway(style) {
  const sides = /^inset\(([^)]*?)(?:\s+round\b[^)]*)?\)/.exec(style.clipPath || style.webkitClipPath || '')?.[1].trim().split(/\s+/);
  if (sides) {
    const [first, second = first, third = first, fourth = second] = sides.map((side) => /%$/.test(side) ? parseFloat(side) : 0);
    if (first + third >= 100 || second + fourth >= 100) return true;
  }
  const [top, right, bottom, left] = (/^rect\(([^)]*)\)$/.exec(style.clip)?.[1] ?? '').split(/[\s,]+/).map(parseFloat);
  return ['absolute', 'fixed'].includes(style.position) && (bottom <= top || right <= left);
}

function cutsOff(node, style) {
  if (['body', 'html'].includes(node.localName)) return false;
  return [[style.overflowX, [style.width, style.maxWidth], style.paddingLeft, style.paddingRight],
    [style.overflowY, [style.height, style.maxHeight], style.paddingTop, style.paddingBottom]].some(([overflow, sizes, ...paddings]) =>
    ['hidden', 'clip'].includes(overflow || style.overflow) &&
    sizes.some((size) => !/%$/.test(size) && parseFloat(size) <= 1) && paddings.every((padding) => pixels(padding) <= 1));
}

function inClosedDetails(el, node) {
  return node.localName === 'details' && !node.open && node !== el && !node.querySelector(':scope > summary')?.contains(el);
}

function isConcealed(el) {
  const win = el.ownerDocument.defaultView;
  const unreachable = el.getAttribute('tabindex') === '-1' || !!el.closest('[aria-hidden="true"]');
  for (let node = el; node; node = node.parentElement) {
    const style = win.getComputedStyle(node);
    if (parseFloat(style.opacity) === 0 || style.contentVisibility === 'hidden' || clippedAway(style) || inClosedDetails(el, node)) return true;
    if (offScreen(el, style)) return true;
    if (node === el ? unreachable && (parseFloat(style.width) <= 1 || parseFloat(style.height) <= 1) : cutsOff(node, style)) return true;
  }
  return false;
}

function controlIneligibleReason(el, concealed = 'hidden') {
  return ineligibleReason(el) || (isConcealed(el) ? concealed : null);
}

function describe(el) {
  const id = el.id ? `#${el.id}` : '';
  const name = el.getAttribute('name') ? `[name=${el.getAttribute('name')}]` : '';
  const labels = labelTexts(el).map((text) => String(text).trim()).filter(Boolean);
  return { target: `${el.localName}${id}${name}`.slice(0, 80), label: (labels[0] || '').slice(0, 40) };
}

return Object.freeze({ADDRESS_ROLES, ADDRESS_VALUE_KEYS, KANA_ROLES, ROLE_ORDER, textKey, autocompleteTokens, autocompleteContext, labelTexts, resolveRole, hiddenReason, ineligibleReason, controlIneligibleReason, describe});
})();
const analyzerSplit = ((autocompleteTokens, hiddenReason, labelTexts, textKey) => {

const SILENT = ['script', 'style', 'template', 'noscript', 'button', 'datalist', 'option', 'optgroup', 'svg'];
const BUTTON_TYPES = ['hidden', 'submit', 'button', 'reset', 'image'];
const OTHER_OWNER = /配送|配達|届け|送付|送り先|請求先|子供|子ども|こども|子様|子さま|お子|家族|配偶|パートナー|ペット|保護者|代理|緊急|勤務|会社|有効期|delivery|shipping|billing|expir|company|child|spouse|partner|guardian|recipient/;
const OTHER_DATE = /予約|希望|来店|有効|契約|入社|入会|卒業|昭和|平成|令和|大正|明治|元号|和暦|reservation|appointment/;
const FOREIGN_WORD = /(?:^|-)(?:kids?|parents?|family|work|office|cards?)(?:zip|postal|\d*(?:-|$))/;
const HEADING = 'h1, h2, h3, h4, h5, h6, [role=heading]';

const BIRTH = '(?:(?:ご|お)?(?:生年月日|誕生日)|birthday|birthdate|dateofbirth|dob)';
const PART_WORDS = {
  year: '(?:西暦|(?:西暦|生まれ|誕生|生)?年|(?:birth)?year|yearofbirth|yyyy)',
  month: '(?:(?:生まれ|誕生|生)?月|(?:birth)?month|monthofbirth|mm)',
  day: '(?:日|day|dayofbirth|dd)',
};
const DATE_PARTS = Object.keys(PART_WORDS);
const PART_TEXT = DATE_PARTS.map((part) => [part, new RegExp(`^(?:${BIRTH})?[(]?${PART_WORDS[part]}[)]?$`)]);
const PART_TOKENS = [['year', /^(?:birth|dob|bday|b)?(?:year|yyyy|yy|y)$|^1i$/], ['month', /^(?:birth|dob|bday|b)?(?:month|mm|m)$|^2i$/],
  ['day', /^(?:birth|dob|bday|b)?(?:day|dd|d)$|^3i$/]];
const BIRTH_TEXT = new RegExp(`^${BIRTH}(?:[(]西暦[)])?(?:年月日)?$`);
const BIRTH_TOKEN = /^(?:birth|dob|bday)/;
const BIRTH_NOTE = /^(?:[(]?西暦[)]?|[(].*[)]|※.*|例.*|半角.*)$/;
const BIRTH_MENTION = /^(?:ご|お)?(?:生|誕)|birth|dob/;
const GENERIC_NAMES = ['birthday', 'bday', 'birthdate', 'date'];
const DATE_SEPARATOR = /^[-/.]$/;
const BLANK_CHOICE = /^(?:yy|[年月日]?を?(?:(?:ご|未)?選択|お選び)(?:して)?(?:(?:くだ|下)さい)?|(?:please)?(?:select|choose)(?:a|your)?(?:year|month|day)?)?$/;

const POSTAL_WORD = '(?:郵便番号|〒|postalcode|postcode|zipcode|zip)';
const POSTAL_TEXT = new RegExp(`^${POSTAL_WORD}`);
const POSTAL_LABEL = new RegExp(`^${POSTAL_WORD}*[(]?の?(?:[前上後下]?(?:半|[34]桁)|[12]|[-ー−‐–―])?[)]?$`);
const POSTAL_NOTE = /^(?:[(].*[)]|※.*|例.*|半角.*)$/;
const POSTAL_STEM = /(?:^|-)(?:zip|postal|postcode|post-code|yuu?bin)(?:-?code)?(?:-?(?:no|num|number|bangou?))?[023]?$/;
const POSTAL_SUFFIXES = [['1', '2'], ['0', '1'], ['a', 'b'], ['first', 'last'], ['first', 'second']];
const WHOLE_POSTAL_LENGTH = 7;

const PHONE_WORD = '(?:お?電話(?:番号)?|携帯(?:電話)?(?:番号)?|telephone(?:number)?|(?:mobile)?phone(?:number)?|mobile(?:number)?|tel)';
const PHONE_TEXT = new RegExp(`^${PHONE_WORD}`);
const PHONE_LABEL = new RegExp(`^${PHONE_WORD}*[(]?の?(?:[前中後]?[34]桁|[123]|[-ー−‐–―])?[)]?$`);
const PHONE_STEM = /(?:^|-)(?:tel|telephone|phone|mobile|keitai|denwa)(?:-?(?:no|num|number|bangou?))?$/;
const PHONE_SUFFIXES = [['1', '2', '3'], ['0', '1', '2'], ['a', 'b', 'c'], ['first', 'second', 'third']];
const PHONE_PARTS = [['area', 3], ['exchange', 4], ['line', 4]];
const WHOLE_LENGTH = { postal: WHOLE_POSTAL_LENGTH, tel: 10 };
const BOX_SEPARATOR = /^[-ー−‐–—―/.()~]+$/;

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const PART_RANGE = { year: [1900, 2099], month: [1, 12], day: [1, 31] };

const isField = (el) => ['select', 'textarea'].includes(el.localName) || (el.localName === 'input' && !BUTTON_TYPES.includes(el.type));
const identifier = (value) => String(value || '').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const identifiers = (el) => [el.getAttribute('name'), el.id].map(identifier).filter(Boolean);
const isOtherOwner = (text) => OTHER_OWNER.test(textKey(text)) || FOREIGN_WORD.test(identifier(text));
const isForeign = (text) => isOtherOwner(text) || OTHER_DATE.test(textKey(text));
const shown = (chunks) => chunks.filter(({ parent }) => !hiddenReason(parent));
const shownKeys = (chunks) => shown(chunks).map(({ key }) => key);

function fieldsWithText(form) {
  const walker = form.ownerDocument.createTreeWalker(form, 5, { acceptNode: (node) =>
    SILENT.includes(node.localName) || node.parentNode.localName === 'textarea' ? 2 : 1 });
  const fields = [];
  let before = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.nodeType === 3) {
      const key = textKey(node.data);
      if (key) before.push({ key, foreign: isForeign(node.data), heading: node.parentNode.closest(HEADING), parent: node.parentNode });
    } else if (isField(node) && node.form === form) {
      fields.push({ el: node, before });
      before = [];
    }
  }
  return { fields, trailing: before };
}

function explicitToken(el) {
  const field = autocompleteTokens(el)?.at(-1);
  return field === 'on' || field === 'off' ? undefined : field;
}

function captionOf(chunks, note) {
  const index = chunks.findLastIndex(({ key }) => !note.test(key));
  return { caption: chunks[index]?.key ?? '', foreign: chunks.slice(Math.max(index, 0)).some((chunk) => chunk.foreign) };
}

function foreignControls(members) {
  return shown(members[0].before).some(({ heading }) => isOtherOwner(heading?.textContent)) || members.some(({ el }) => {
    const around = [];
    for (let node = el.parentElement; node && node !== el.form; node = node.parentElement) {
      around.push(...labelTexts(node, false), node.querySelector(':scope > legend')?.textContent);
    }
    const own = [...labelTexts(el), ...['name', 'id', 'autocomplete'].map((name) => el.getAttribute(name))];
    return own.some(isForeign) || around.some(isOtherOwner);
  });
}

function groupLabel(members) {
  const container = members[0].el.closest('fieldset[aria-label], [role=group][aria-label]');
  return container && members.every(({ el }) => container.contains(el)) ? textKey(container.getAttribute('aria-label')) : '';
}

const partOf = (key) => BIRTH_TEXT.test(key) ? undefined : PART_TEXT.find(([, pattern]) => pattern.test(key))?.[0];
const isExample = (key) => /^(?:\d{1,4}|例.*)$/.test(key);

function datePart(el, following) {
  const isInput = el.localName === 'input' && ['text', 'tel', 'number'].includes(el.type);
  if (!isInput && (el.localName !== 'select' || el.multiple)) return null;
  const token = explicitToken(el);
  const keys = labelTexts(el).map(textKey).filter(Boolean);
  const names = identifiers(el);
  const firstOption = el.localName === 'select' && el.options.length ? partOf(textKey(el.options[0].text)) : undefined;
  if (token) {
    const part = DATE_PARTS.find((name) => token === `bday-${name}`);
    return part ? { part, birthday: true, explicit: true, conflict: [...keys.map(partOf), firstOption].some((shownPart) => shownPart && shownPart !== part) } : null;
  }
  if (keys.some((key) => !partOf(key) && !BIRTH_TEXT.test(key) && !isExample(key))) return null;
  const tokens = names.flatMap((name) => name.split('-'));
  const stated = [...keys.map(partOf), firstOption,
    ...tokens.map((name) => GENERIC_NAMES.includes(name) ? undefined : PART_TOKENS.find(([, pattern]) => pattern.test(name))?.[0])].filter(Boolean);
  if (new Set(stated).size > 1) return null;
  const part = stated[0] ?? partOf(following()[0] ?? '');
  if (!part && !tokens.some((name) => GENERIC_NAMES.includes(name))) return null;
  return { part: part ?? 'day', birthday: keys.some((key) => BIRTH_MENTION.test(key)), named: tokens.some((name) => BIRTH_TOKEN.test(name)) };
}

function unitsDisagree(group, parts, after) {
  const leading = group.map(({ before }) => partOf(shownKeys(before).at(-1) ?? ''));
  const trailing = [...group.slice(1).map(({ before }) => before), after].map((chunks) => partOf(shownKeys(chunks)[0] ?? ''));
  const [before, behind] = [leading, trailing].map((units) => units.filter(Boolean).length);
  if (Math.max(before, behind) < 2 || before === behind) return false;
  return (before > behind ? leading : trailing).some((unit, index) => unit && unit !== parts[index].part);
}

function birthdayGroup(fields, dateParts, index, trailing) {
  const group = fields.slice(index, index + 3);
  const parts = dateParts.slice(index, index + 3);
  if (group.length < 3 || parts.some((item) => !item) || new Set(parts.map((item) => item.part)).size !== 3) return null;
  const { caption, foreign } = captionOf(shown(group[0].before).filter(({ key }) => !partOf(key)), BIRTH_NOTE);
  const between = group.slice(1).flatMap(({ before }) => shownKeys(before));
  if (!parts.every((item) => item.explicit) && between.some((key) => !DATE_SEPARATOR.test(key) && !partOf(key))) return null;
  const previous = fields[index - 1]?.el;
  if (foreign || foreignControls(group) || (previous?.localName === 'select' && [...previous.options].some((option) => /昭和|平成/.test(option.text)))) return null;
  if (![caption, groupLabel(group)].some((key) => BIRTH_TEXT.test(key)) && !parts.some((item) => item.birthday) && !parts.every((item) => item.named)) return null;
  const conflict = parts.some((item) => item.conflict) || unitsDisagree(group, parts, fields[index + 3]?.before ?? trailing);
  return { role: 'birthday', foreign: conflict, members: DATE_PARTS.map((part) => ({ part, el: group[parts.findIndex((item) => item.part === part)].el })) };
}

function numbered(controls, suffixes, pattern) {
  const stems = (el, suffix) => identifiers(el).filter((name) => name.endsWith(suffix)).map((name) => name.slice(0, -suffix.length).replace(/-$/, ''));
  return suffixes.some((endings) => stems(controls[0], endings[0]).some((stem) => pattern.test(stem) &&
    controls.every((el, index) => stems(el, endings[index]).includes(stem))));
}

const isBox = (el) => el.localName === 'input' && ['text', 'tel'].includes(el.type);

function postalGroup(fields, index) {
  const group = fields.slice(index, index + 2);
  if (group.length < 2) return null;
  const [first, second] = group.map(({ el }) => el);
  if (!group.every(({ el }) => isBox(el))) return null;
  const tokens = group.map(({ el }) => explicitToken(el));
  if (tokens.some((token) => token && token !== 'postal-code')) return null;
  const keys = group.flatMap(({ el }) => labelTexts(el)).map(textKey).filter(Boolean);
  if (keys.some((key) => !POSTAL_LABEL.test(key) && !isExample(key)) || shownKeys(group[1].before).some((key) => !POSTAL_LABEL.test(key))) return null;
  const { caption, foreign } = captionOf(shown(group[0].before), POSTAL_NOTE);
  if (foreign) return null;
  const labelled = [caption, groupLabel(group), ...keys].some((key) => POSTAL_TEXT.test(key) && POSTAL_LABEL.test(key)) || tokens.every(Boolean);
  const exact = first.maxLength === 3 && second.maxLength === 4;
  const partial = [first, second].every((el) => el.maxLength < WHOLE_POSTAL_LENGTH);
  if (!(labelled && exact) && !(partial && numbered([first, second], POSTAL_SUFFIXES, POSTAL_STEM))) return null;
  return { role: 'postal', foreign: foreignControls(group), members: [{ part: 'head', el: first }, { part: 'tail', el: second }] };
}

function phoneGroup(fields, index) {
  const group = fields.slice(index, index + 3);
  if (group.length < 3 || !group.every(({ el }) => isBox(el))) return null;
  const controls = group.map(({ el }) => el);
  const tokens = controls.map(explicitToken);
  if (tokens.some((token) => token && token !== 'tel')) return null;
  const keys = controls.flatMap((el) => labelTexts(el)).map(textKey).filter(Boolean);
  if (keys.some((key) => !PHONE_LABEL.test(key) && !isExample(key)) ||
    group.slice(1).some(({ before }) => shownKeys(before).some((key) => !PHONE_LABEL.test(key)))) return null;
  const { caption, foreign } = captionOf(shown(group[0].before), POSTAL_NOTE);
  const named = keys.filter((key) => PHONE_TEXT.test(key));
  const labelled = [caption, groupLabel(group), ...named].some((key) => PHONE_TEXT.test(key) && PHONE_LABEL.test(key)) || tokens.every(Boolean);
  const counted = numbered(controls, PHONE_SUFFIXES, PHONE_STEM);
  const exact = controls.every((el, position) => el.maxLength === PHONE_PARTS[position][1] ||
    (el.maxLength < 0 && new RegExp(`^\\d{${PHONE_PARTS[position][1]}}$`).test(el.placeholder.trim())));
  const partial = controls.every((el) => el.maxLength < WHOLE_LENGTH.tel) && named.length < 2 && !tokens.some(Boolean);
  if (!(exact && (labelled || counted)) && !(partial && labelled && counted)) return null;
  return { role: 'tel', foreign: foreign || foreignControls(group), members: PHONE_PARTS.map(([part], position) => ({ part, el: controls[position] })) };
}

function openSplit(fields, index, inspect) {
  const { el } = fields[index];
  const role = isBox(el) && inspect.roleOf(el);
  if (!Object.hasOwn(WHOLE_LENGTH, role || '') || el.maxLength >= WHOLE_LENGTH[role] || el.placeholder.replace(/\D/g, '').length >= WHOLE_LENGTH[role]) return null;
  const between = [];
  for (let next = index + 1; next < fields.length; next++) {
    between.push(...shownKeys(fields[next].before));
    const box = fields[next].el;
    if (!inspect.isVisible(box)) continue;
    const nameless = isBox(box) && !inspect.roleOf(box) && !explicitToken(box) && labelTexts(box).map(textKey).filter(Boolean).every(isExample);
    const separate = between.some((key) => !BOX_SEPARATOR.test(key)) || postalGroup(fields, next) || phoneGroup(fields, next);
    return nameless && !separate ? { role, foreign: true, members: [{ el }] } : null;
  }
  return null;
}

function splitGroups(form, inspect) {
  const { fields, trailing } = fieldsWithText(form);
  const dateParts = fields.map(({ el }, index) => datePart(el, () => shownKeys(fields[index + 1]?.before ?? trailing)));
  const groups = [];
  for (let index = 0; index < fields.length; index++) {
    const group = birthdayGroup(fields, dateParts, index, trailing) || postalGroup(fields, index) || phoneGroup(fields, index) ||
      (inspect && openSplit(fields, index, inspect));
    if (!group) continue;
    groups.push(group);
    index += group.members.length - 1;
  }
  return groups;
}

function isWholeSplit(entries) {
  return entries.every((entry) => entry.part) && new Set(entries.map((entry) => entry.part)).size === entries.length;
}

function isSplitMember(form, { el, role, part }) {
  return splitGroups(form).some((group) => !group.foreign && group.role === role && group.members.some((member) => member.el === el && member.part === part));
}

const optionText = (option) => option.text.slice(0, 80).normalize('NFKC').replace(/\s+/g, '').toLowerCase();

function optionNumber(option, part) {
  const text = optionText(option);
  const [minimum, maximum] = PART_RANGE[part];
  let number = null;
  if (part === 'year') {
    const years = (`${text} ${option.value}`.match(/\d+/g) ?? []).filter((digits) => digits.length === 4);
    if (new Set(years).size === 1) number = Number(years[0]);
  } else if (/^\d{1,2}[月日]?$/.test(text)) number = parseInt(text, 10);
  else if (part === 'month' && /^[a-z]{3,9}\.?$/.test(text)) number = MONTH_NAMES.indexOf(text.slice(0, 3)) + 1;
  return number !== null && number >= minimum && number <= maximum ? number : null;
}

function findDateOption(select, part, number) {
  const matches = [...select.options].filter((option) => !option.disabled && !option.closest('optgroup[disabled]') && optionNumber(option, part) === number);
  return matches.length === 1 ? matches[0] : null;
}

function isEmptyDateSelect(select, part) {
  const selected = select.options[select.selectedIndex];
  if (!selected) return false;
  if (selected.getAttribute('value') === '') return true;
  const text = optionText(selected).replace(/^[-ー―‐–—−=▼▽(【\[.]+|[-ー―‐–—−=▼▽)】\].。:]+$/g, '');
  return select.selectedIndex === 0 && optionNumber(selected, part) === null && (BLANK_CHOICE.test(text) || !!partOf(text));
}

function datePartValues(el, part, birthday) {
  const padded = birthday.split('/')[DATE_PARTS.indexOf(part)];
  const plain = String(Number(padded));
  return el.type !== 'number' && /^(?:mm|dd|0\d)$/i.test(el.placeholder?.trim() ?? '') ? [padded, plain] : [plain, padded];
}

function optionFor(entry, item) {
  return item.number === undefined ? item.option : findDateOption(entry.el, entry.part, item.number);
}

function validBirthday(value) {
  const match = /^(19[7-9][0-9]|2000)\/(0[1-9]|1[0-2])\/(0[1-9]|[12][0-9]|3[01])$/.exec(value);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const calendar = new Date(Date.UTC(year, month - 1, day));
  return calendar.getUTCFullYear() === year && calendar.getUTCMonth() + 1 === month && calendar.getUTCDate() === day;
}

function onStep(el, value, minimum) {
  const step = el.getAttribute('step');
  if (step?.toLowerCase() === 'any') return true;
  const dated = el.type === 'date';
  const at = dated ? (text) => Date.parse(text) / 86_400_000 : Number;
  const stated = Number(step) > 0 ? Number(step) : 1;
  const steps = (at(value) - ((minimum !== null && at(minimum)) || 0)) / (dated ? Math.max(Math.round(stated), 1) : stated);
  return Math.abs(steps - Math.round(steps)) < 1e-7;
}

function fitsRange(el, value) {
  const read = el.type === 'date' ? (text) => /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null : (text) => text?.trim() && Number.isFinite(Number(text)) ? Number(text) : null;
  const [minimum, maximum, base] = ['min', 'max', 'value'].map((name) => read(el.getAttribute(name)));
  return !(minimum !== null && read(value) < minimum) && !(maximum !== null && read(value) > maximum) && onStep(el, value, minimum ?? base);
}

return Object.freeze({splitGroups, isWholeSplit, isSplitMember, findDateOption, isEmptyDateSelect, datePartValues, optionFor, validBirthday, fitsRange});
})(analyzerRoles.autocompleteTokens, analyzerRoles.hiddenReason, analyzerRoles.labelTexts, analyzerRoles.textKey);
const analyzerValues = ((isPhoneCandidate, fitsDeclaredPasswordRules, ADDRESS_ROLES, ADDRESS_VALUE_KEYS, KANA_ROLES, describe, datePartValues, findDateOption, fitsRange, isEmptyDateSelect, optionFor, validBirthday) => {




const POSTAL_CODE = /^[0-9]{7}$/;
const PATTERN_INPUT_LIMIT = 256;
const PATTERN_DEPTH_LIMIT = 6;
const PATTERN_QUANTIFIER_LIMIT = 24;
const PATTERN_BACKTRACK_LIMIT = 300_000;
const GROUP_OPENING = /\((?:\?(?:[:=!]|<[A-Za-z_$][\w$]*>))?/y;
const QUANTIFIER = /(?:([*+?])|\{(\d{1,6})(?:(,)(\d{0,6}))?\})\??/y;
const LONG_ESCAPE = /\\(?:(?:[pP]|u)\{[^{}]*\}|u[\dA-Fa-f]{4}|x[\dA-Fa-f]{2}|c[A-Za-z])/y;
const codeRange = (from, to) => ((1n << BigInt(to - from + 1)) - 1n) << BigInt(from);
const DIGIT_SET = codeRange(48, 57);
const WORD_SET = DIGIT_SET | codeRange(65, 90) | codeRange(95, 95) | codeRange(97, 122);

function hintConstraint(text, role) {
  const compact = text.replace(/\s/g, '');
  if (role === 'username' && /^アルファベット、数字、_\(アンダースコア\)のみ使用可。?$/.test(compact)) return { kind: 'username' };
  if (role === 'username' && /^半角英数字?(?:のみ|だけ)(?:(?:使|利)用(?:可能?|できます)|で?入力(?:して(?:くだ|下)さい)?)?。?$/.test(compact)) return { kind: 'username', plain: true };
  if (role === 'newPassword') {
    const match = /^半角英数(\d+)文字以上、(\d+)文字以内\(記号、機種依存文字をのぞく\)$/.exec(compact);
    if (match) return { kind: 'password', minimum: Number(match[1]), maximum: Number(match[2]) };
  }
  return null;
}

function fitsHint(entry, value) {
  if (!entry.hintConstraint) return true;
  if (entry.hintConstraint.kind === 'username') return (entry.hintConstraint.plain ? /^[A-Za-z0-9]+$/ : /^[A-Za-z0-9_]+$/).test(value);
  return /^[A-Za-z0-9]+$/.test(value) && value.length >= entry.hintConstraint.minimum && value.length <= entry.hintConstraint.maximum;
}

function controlFits(el, role) {
  if (el.localName === 'select') return role === 'prefecture' && !el.multiple;
  if (el.localName !== 'input') return false;
  if (role === 'birthday' && el.type === 'date') return true;
  if (role === 'postal' || role === 'tel' || role === 'birthday') return el.type === 'text' || el.type === 'tel';
  return el.type === 'text';
}

const PLACEHOLDER_OPTION = /^(?:都道府県名?)?を?(?:(?:ご?選択|お選び)(?:して)?(?:(?:くだ|下)さい)?)?$/;

function isEmptyControl(el, part) {
  if (el.localName !== 'select') return el.value === '' && !el.validity?.badInput;
  if (part) return isEmptyDateSelect(el, part);
  const selected = el.options[el.selectedIndex];
  if (!selected) return false;
  const value = selected.getAttribute('value');
  if (value === '') return true;
  if (el.selectedIndex !== 0) return false;
  const text = normalizeOptionText(selected.text.slice(0, 80)).replace(/^[-ー―─–—=▼▽(【\[]+|[-ー―─–—=▼▽)】\].。…]+$/g, '');
  return PLACEHOLDER_OPTION.test(text) || (value === '0' && !/[都道府県]$/.test(text));
}

const normalizeOptionText = (text) => String(text).normalize('NFKC').replace(/\s+/g, '');

function findPrefectureOption(select, prefecture) {
  const target = normalizeOptionText(prefecture);
  const matches = [...select.options].filter((option) => !option.disabled && !option.closest('optgroup[disabled]') &&
    (normalizeOptionText(option.text) === target || normalizeOptionText(option.value) === target));
  return matches.length === 1 ? matches[0] : null;
}

function matchAt(expression, source, index) {
  expression.lastIndex = index;
  return expression.exec(source);
}

function scanCharacterClass(pattern, start) {
  let depth = 0;
  let strings = 0;
  let setNotation = false;
  for (let index = start; index < pattern.length; index++) {
    const character = pattern[index];
    if (character === '\\') {
      if (pattern.startsWith('q{', index + 1)) { setNotation = true; strings = Math.max(strings, 1); }
      index++;
    } else if (character === '[') {
      if (++depth > 1) setNotation = true;
    } else if (character === ']') {
      if (--depth === 0) return { end: index + 1, setNotation, strings };
    } else if (character === '|' && strings) strings++;
    else if ((character === '&' || character === '-') && pattern[index + 1] === character) setNotation = true;
  }
  return null;
}

function tokenCode(token) {
  if (token.length === 1) return token.charCodeAt(0) < 128 ? token.charCodeAt(0) : -1;
  return /^\\[!-/:-@[-`{-~]$/.test(token) ? token.charCodeAt(1) : -1;
}

const escapeSet = (token) => token === '\\d' ? DIGIT_SET : token === '\\w' ? WORD_SET : null;

function atomSet(token) {
  const code = '^$.'.includes(token) ? -1 : tokenCode(token);
  return code < 0 ? escapeSet(token) : codeRange(code, code);
}

function classSet(body) {
  if (body.startsWith('^')) return null;
  const tokens = body.match(/\\[\s\S]|[\s\S]/g) ?? [];
  let set = 0n;
  for (let index = 0; index < tokens.length; index++) {
    const shorthand = escapeSet(tokens[index]);
    if (shorthand !== null) { set |= shorthand; continue; }
    const ranged = tokens[index + 1] === '-' && index + 2 < tokens.length;
    const from = tokenCode(tokens[index]);
    const to = ranged ? tokenCode(tokens[index + 2]) : from;
    if (from < 0 || to < from) return null;
    set |= codeRange(from, to);
    if (ranged) index += 2;
  }
  return set;
}

const disjoint = (first, second) => first !== null && second !== null && (first & second) === 0n;

const newSequence = () => ({ paths: 1, work: 0, atom: null, run: null, shape: [] });
const newGroup = (lookahead) => ({ lookahead, sequence: newSequence(), paths: 0, work: 0, repeats: false, alternation: false });
const simpleAtom = (set = null) => ({ group: false, paths: 1, work: 0, repeats: false, alternation: false, delimited: false, set });

function settleRun(sequence, follower, minimum) {
  const { run } = sequence;
  if (!run) return;
  if (minimum >= 1 && disjoint(run.set, follower)) sequence.work += sequence.paths * run.counts;
  else sequence.paths *= run.counts;
  sequence.run = null;
}

function commitAtom(group, length, minimum = 1, maximum = 1, bare = true) {
  const { sequence } = group;
  const { atom } = sequence;
  if (!atom) return;
  settleRun(sequence, atom.set, minimum);
  const iterations = Math.min(maximum, Math.max(minimum, length));
  const counts = Math.max(1, Math.min(maximum, length) - Math.min(minimum, length) + 1);
  if (atom.set !== null) {
    if (counts > 1) sequence.run = { set: atom.set, counts };
  } else if (atom.delimited && maximum > 1) {
    sequence.work += sequence.paths * (length + 1);
    sequence.paths *= length + 1;
  } else {
    const paths = counts * atom.paths ** iterations;
    sequence.work += sequence.paths * paths * atom.work * Math.max(1, iterations);
    sequence.paths *= paths;
  }
  sequence.shape.push({ set: atom.set, bare });
  sequence.atom = null;
  group.repeats ||= atom.repeats || maximum > 1;
  group.alternation ||= atom.alternation;
}

function finishBranch(group, length) {
  commitAtom(group, length);
  settleRun(group.sequence, null, 0);
  group.paths += group.sequence.paths;
  group.work += group.sequence.work;
  group.sequence = newSequence();
}

function isDelimited({ lookahead, alternation }, { shape }) {
  return !lookahead && !alternation && shape.length === 2 && shape[0].bare && disjoint(shape[0].set, shape[1].set);
}

function inspectPattern(pattern, length) {
  const groups = [newGroup(false)];
  let quantifiers = 0;
  let setNotation = false;
  let index = 0;
  while (index < pattern.length) {
    const group = groups.at(-1);
    const character = pattern[index];
    if ('*+?{'.includes(character)) {
      const { atom } = group.sequence;
      const match = matchAt(QUANTIFIER, pattern, index);
      if (!atom || !match || ++quantifiers > PATTERN_QUANTIFIER_LIMIT) return null;
      const [text, symbol, lower, comma, upper] = match;
      const minimum = symbol ? Number(symbol === '+') : Number(lower);
      const maximum = symbol ? (symbol === '?' ? 1 : Infinity) : !comma ? minimum : upper === '' ? Infinity : Number(upper);
      const ambiguous = !atom.delimited && (atom.repeats || atom.alternation);
      if (atom.group && ((maximum > 1 && ambiguous) || minimum > PATTERN_INPUT_LIMIT)) return null;
      commitAtom(group, length, minimum, maximum, false);
      index += text.length;
      continue;
    }
    commitAtom(group, length);
    if (character === '\\') {
      if (/^\\(?:[1-9]|k<)/.test(pattern.slice(index, index + 3))) return null;
      const token = matchAt(LONG_ESCAPE, pattern, index)?.[0] ?? pattern.slice(index, index + 2);
      group.sequence.atom = simpleAtom(atomSet(token));
      index += token.length;
    } else if (character === '[') {
      const scanned = scanCharacterClass(pattern, index);
      if (!scanned) return null;
      setNotation ||= scanned.setNotation;
      group.sequence.atom = scanned.strings ? { ...simpleAtom(), group: true, paths: scanned.strings, alternation: true } :
        simpleAtom(scanned.setNotation ? null : classSet(pattern.slice(index + 1, scanned.end - 1)));
      index = scanned.end;
    } else if (character === '(') {
      const opening = matchAt(GROUP_OPENING, pattern, index)[0];
      if ((opening === '(' && pattern[index + 1] === '?') || groups.length > PATTERN_DEPTH_LIMIT) return null;
      groups.push(newGroup(opening === '(?=' || opening === '(?!'));
      index += opening.length;
    } else if (character === ')') {
      if (groups.length === 1) return null;
      const { sequence } = group;
      finishBranch(group, length);
      groups.pop();
      const { lookahead, paths, work, repeats, alternation } = group;
      groups.at(-1).sequence.atom = { group: true, paths: lookahead ? 1 : paths, work: lookahead ? work + paths : work, repeats, alternation,
        delimited: isDelimited(group, sequence), set: null };
      index++;
    } else {
      if (character === '|') { finishBranch(group, length); group.alternation = true; }
      else group.sequence.atom = simpleAtom(atomSet(character));
      index++;
    }
  }
  if (groups.length !== 1) return null;
  finishBranch(groups[0], length);
  return groups[0].paths + groups[0].work <= PATTERN_BACKTRACK_LIMIT ? { setNotation } : null;
}

let flagSupport = { constructor: null, sets: false };

function supportsSetsFlag(constructor) {
  if (flagSupport.constructor !== constructor) {
    let sets = true;
    try { new constructor('', 'v'); } catch { sets = false; }
    flagSupport = { constructor, sets };
  }
  return flagSupport.sets;
}

function matchesHtmlPattern(pattern, value) {
  if (pattern === null || pattern === '') return true;
  if (typeof pattern !== 'string' || pattern.length > PATTERN_INPUT_LIMIT) return false;
  if (typeof value !== 'string' || value.length > PATTERN_INPUT_LIMIT) return false;
  const inspected = inspectPattern(pattern, value.length);
  if (!inspected) return false;
  const Expression = globalThis.RegExp;
  const sets = supportsSetsFlag(Expression);
  if (!sets && inspected.setNotation) return false;
  try { return new Expression(`^(?:${pattern})$`, sets ? 'v' : 'u').test(value); }
  catch { return false; }
}

function fitsConstraints(el, value) {
  if (el.type === 'date' || el.type === 'number') return fitsRange(el, value);
  if (el.type === 'password' && !fitsDeclaredPasswordRules(el, value)) return false;
  if (el.maxLength >= 0 && value.length > el.maxLength) return false;
  if (el.minLength > 0 && value.length < el.minLength) return false;
  return matchesHtmlPattern(el.getAttribute('pattern'), value);
}

const compatibleValue = (el, candidates) => candidates.find((candidate) => fitsConstraints(el, candidate)) ?? null;

function toHiragana(text) {
  return text.replace(/[ァ-ヶ]/g, (character) => String.fromCharCode(character.charCodeAt(0) - 0x60));
}

function planAddress(entries, values) {
  const plan = new Map();
  for (const entry of entries) {
    const value = values[ADDRESS_VALUE_KEYS[entry.role]];
    if (typeof value !== 'string' || value === '') return { reason: 'no-value' };
    if (entry.role === 'prefecture' && entry.el.localName === 'select') {
      const option = findPrefectureOption(entry.el, value);
      if (!option) return { reason: 'no-option' };
      plan.set(entry, { option });
    } else if (entry.role === 'postal') {
      if (!POSTAL_CODE.test(value)) return { reason: 'incompatible' };
      const [head, tail] = [value.slice(0, 3), value.slice(3)];
      const compatible = compatibleValue(entry.el, entry.part ? [entry.part === 'head' ? head : tail] : [value, `${head}-${tail}`]);
      if (compatible === null) return { reason: 'incompatible' };
      plan.set(entry, { value: compatible });
    } else {
      if (!fitsConstraints(entry.el, value)) return { reason: 'incompatible' };
      plan.set(entry, { value });
    }
  }
  return { plan };
}

function planBirthday(entries, birthday) {
  if (typeof birthday !== 'string' || birthday === '') return { plan: new Map() };
  if (!validBirthday(birthday)) return { reason: 'incompatible' };
  const plan = new Map();
  for (const entry of entries) {
    const { el, part } = entry;
    if (el.localName === 'select') {
      const number = Number(datePartValues(el, part, birthday)[0]);
      if (!findDateOption(el, part, number)) return { reason: 'no-option' };
      plan.set(entry, { number });
      continue;
    }
    const value = compatibleValue(el, part ? datePartValues(el, part, birthday) : [el.type === 'date' ? birthday.replaceAll('/', '-') : birthday]);
    if (value === null) return { reason: 'incompatible' };
    plan.set(entry, { value });
  }
  return { plan };
}

function planPhone(entries, { tel }, { fillTel }) {
  if (fillTel !== true) return { plan: new Map() };
  if (!isPhoneCandidate(tel)) return { reason: 'phone-unavailable' };
  const hyphenated = tel.replace(/^(...)(....)(....)$/, '$1-$2-$3');
  const items = entries.map(({ el, part }) => [part ? [hyphenated.split('-')[['area', 'exchange', 'line'].indexOf(part)]] : [tel, hyphenated], el]);
  const values = items.map(([candidates, el]) => compatibleValue(el, candidates));
  return values.includes(null) ? { reason: 'incompatible' } : { plan: new Map(entries.map((entry, index) => [entry, { value: values[index], whole: tel }])) };
}

function usernameCandidates(value, maxLength) {
  const match = /^([a-z]+)([-_])([a-z0-9]{4,})$/.exec(value);
  if (!match) return [value];
  const [, base, separator, suffix] = match;
  const separators = [...new Set([separator, '', '_'])];
  const candidates = separators.map((join) => base + join + suffix);
  if (maxLength < 4 || value.length <= maxLength) return candidates;
  for (const join of separators) {
    const room = maxLength - suffix.length - join.length;
    if (room >= 1) candidates.push(base.slice(0, room) + join + suffix);
  }
  if (maxLength <= suffix.length) {
    const named = base.slice(0, 1) + suffix.slice(0, maxLength - 1);
    const random = suffix.slice(0, maxLength);
    candidates.push(...(maxLength === 4 ? [random, named] : [named, random]));
  }
  return candidates;
}

function candidateValuesFor(entry, value) {
  if (entry.role === 'username') return usernameCandidates(value, entry.el.maxLength);
  if ((entry.role === 'fullName' || entry.role === 'fullKana') && value.includes(' ')) {
    return [value, value.replaceAll(' ', ''), value.replaceAll(' ', '\u3000')];
  }
  return [value];
}

function buildPlan(entries, values, options, skipped) {
  const plan = new Map();
  const passwordEntries = entries.filter(entry => entry.role === 'newPassword' || entry.role === 'confirmPassword');
  const incompatiblePassword = options.fillPassword && passwordEntries.some(entry => typeof values.password !== 'string' || values.password === '' ||
    !fitsConstraints(entry.el, values.password) || !fitsHint(entry, values.password));
  for (const [roles, planGroup] of [[ADDRESS_ROLES, (group) => planAddress(group, values)], [['birthday'], (group) => planBirthday(group, values.birthday)],
    [['tel'], (group) => planPhone(group, values, options)]]) {
    const group = entries.filter((entry) => roles.includes(entry.role));
    const outcome = planGroup(group);
    if (outcome.plan) outcome.plan.forEach((item, entry) => plan.set(entry, item));
    else group.forEach((entry) => skipped.push({ reason: outcome.reason, ...describe(entry.el) }));
  }
  for (const entry of entries) {
    if (ADDRESS_ROLES.includes(entry.role) || ['birthday', 'tel'].includes(entry.role)) continue;
    const isPassword = entry.role === 'newPassword' || entry.role === 'confirmPassword';
    if (isPassword && !options.fillPassword) continue;
    if (isPassword && incompatiblePassword) {
      skipped.push({ reason: 'incompatible', ...describe(entry.el) });
      continue;
    }
    let value = isPassword ? values.password : values[entry.role];
    if (typeof value !== 'string' || value === '') continue;
    if (KANA_ROLES.includes(entry.role) && entry.kana === 'hira') value = toHiragana(value);
    const adapts = entry.role === 'username' && (entry.hintConstraint?.plain || options.generatedUsername === true);
    const compatible = adapts || fitsHint(entry, value) ?
      candidateValuesFor(entry, value).find((candidate) => fitsConstraints(entry.el, candidate) && fitsHint(entry, candidate)) : undefined;
    if (compatible === undefined) skipped.push({ reason: 'incompatible', ...describe(entry.el) }); else plan.set(entry, { value: compatible });
  }
  return plan;
}

function holdsValue({ el, role, part }, item, form) {
  if (!el.isConnected || el.form !== form) return false;
  const option = optionFor({ el, part }, item);
  if (option) return el.options[el.selectedIndex] === option;
  return el.value === item.value || (['tel', 'postal'].includes(role) && el.value.replace(/[-\s]/g, '') === item.value.replaceAll('-', ''));
}

return Object.freeze({hintConstraint, fitsHint, controlFits, isEmptyControl, findPrefectureOption, fitsConstraints, buildPlan, holdsValue});
})(phone.isPhoneCandidate, passwordForm.fitsDeclaredPasswordRules, analyzerRoles.ADDRESS_ROLES, analyzerRoles.ADDRESS_VALUE_KEYS, analyzerRoles.KANA_ROLES, analyzerRoles.describe, analyzerSplit.datePartValues, analyzerSplit.findDateOption, analyzerSplit.fitsRange, analyzerSplit.isEmptyDateSelect, analyzerSplit.optionFor, analyzerSplit.validBirthday);
const analyzerSignup = ((autocompleteTokens, controlIneligibleReason, hiddenReason, ineligibleReason, labelTexts, resolveRole, textKey, controlFits, hintConstraint) => {


function passwordSignals(form) {
  let current = false;
  const fresh = [];
  for (const el of form.elements) {
    if (el.localName !== 'input' || el.type !== 'password') continue;
    const tokens = autocompleteTokens(el) || [];
    if (tokens.includes('current-password') || labelTexts(el).some((text) => ['currentpassword', '現在のパスワード'].includes(textKey(text)))) current = true;
    else if (tokens.includes('new-password')) fresh.push(el);
  }
  return { current, fresh };
}

function semanticText(text) {
  return String(text || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

function registrationText(text) {
  return /^(?:(?:新規)?(?:会員|メンバー|ユーザー|ユーザ|アカウント)(?:の)?登録|新規登録|sign[ -]?up\b|create (?:an? )?account\b|register(?: an? account)?\b)/.test(text);
}

function negativeText(text) {
  return /^(?:log[ -]?in\b|sign[ -]?in\b|ログイン|(?:reset|change|forgot)(?: your)? password\b|password (?:reset|recovery|change)\b|パスワード(?:の)?(?:再設定|変更|リセット)|(?:お)?支払い|決済|購入手続き|checkout\b|payment\b|pay now\b|支払う)/.test(text) ||
    /^(?:account (?:settings|preferences|security)\b|(?:edit|update|manage)(?: your)? (?:account|profile)\b|(?:アカウント|会員|メンバー|ユーザー)(?:情報)?(?:の)?(?:設定|編集|変更))/.test(text);
}

function applicableForm(form) {
  return !ineligibleReason(form) && [...form.elements].some((control) =>
    ['text', 'email', 'password', 'tel'].includes(control.type) && !ineligibleReason(control));
}

function scopedHeadings(form) {
  const headings = [];
  const positiveHeadings = [];
  const forms = [...form.ownerDocument.forms].filter((candidate) => !ineligibleReason(candidate));
  for (let container = form; container && !['body', 'html'].includes(container.localName); container = container.parentElement) {
    if (forms.filter((candidate) => container.contains(candidate)).length !== 1) break;
    for (const heading of container.querySelectorAll('h1, h2, h3, [role=heading]')) {
      if (ineligibleReason(heading) || (heading.closest('nav, header, footer') && !form.contains(heading)) ||
        (heading.closest('form') && heading.closest('form') !== form)) continue;
      const text = semanticText(heading.textContent);
      if (text && !headings.includes(text)) headings.push(text);
      if (text && !heading.closest('nav, footer, a, [role=link]') && !heading.querySelector('a, [role=link]') &&
        !positiveHeadings.includes(text)) positiveHeadings.push(text);
    }
  }
  return { headings, positiveHeadings };
}

function formActions(form) {
  return [...form.querySelectorAll('button, input[type=submit], input[type=button], a')]
    .filter((control) => !ineligibleReason(control))
    .map((control) => ({ text: semanticText(control.localName === 'input' ? control.value : control.textContent),
      kind: control.localName === 'a' ? 'link' : 'control' })).filter((action) => action.text);
}

function formActionPath(form) {
  const action = form.getAttribute('action') || '';
  try { return new URL(action, action ? form.ownerDocument.baseURI : form.ownerDocument.location.href).pathname; } catch { return ''; }
}

function confirmationPassword(control) {
  return labelTexts(control).some((text) => /(?:確認|再入力|confirm|repeat)/i.test(text)) ||
    /(?:^|[_\[.-])(?:password[_-]?)?(?:confirmation|confirm|repeat)(?:\]|$|[_-])/i.test(control.name) ||
    /password[_-](?:confirmation|confirm|repeat)/i.test(control.name);
}

function adjacentHint(control) {
  const hints = [];
  let container = control.parentElement;
  for (let depth = 0; depth < 2 && container && container !== control.form; depth++, container = container.parentElement) {
    if (container.querySelectorAll('input:not([type=hidden]), select, textarea').length !== 1) continue;
    let sibling = container.nextSibling;
    while (sibling && (sibling.nodeType === 8 || (sibling.nodeType === 3 && !sibling.textContent.trim()))) sibling = sibling.nextSibling;
    if (!sibling) continue;
    let text;
    if (sibling.nodeType === 3) text = sibling.textContent;
    else if (sibling.nodeType === 1 && !ineligibleReason(sibling) &&
      !sibling.matches('script, style, template, input, select, textarea, button, a') && !sibling.children.length) text = sibling.textContent;
    if (text && semanticText(text)) hints.push(semanticText(text));
  }
  return hints.length === 1 ? hints[0] : '';
}

function formContext(form, forms, doc) {
  const signals = passwordSignals(form);
  const controls = [...form.elements].filter((control) => ['input', 'select', 'textarea'].includes(control.localName));
  const reasons = new Map(controls.map((control) => [control, controlIneligibleReason(control)]));
  const visible = controls.filter((control) => !reasons.get(control));
  const usernames = visible.filter((control) => controlFits(control, 'username') && resolveRole(control).role === 'username');
  const emails = visible.filter((control) => control.type === 'email' || autocompleteTokens(control)?.includes('email') ||
    resolveRole(control).emailLabel);
  const identityRoles = visible.map((control) => resolveRole(control).role);
  const identity = usernames.length > 0 || emails.length > 0 || identityRoles.includes('fullName') ||
    (identityRoles.includes('family') && identityRoles.includes('given'));
  const { headings, positiveHeadings } = scopedHeadings(form);
  const actionEvidence = formActions(form);
  const actions = actionEvidence.map((action) => action.text);
  const registrationActions = actionEvidence.filter((action) => action.kind === 'control').map((action) => action.text);
  const continuationActions = actionEvidence.filter((action) => action.kind === 'control' || action.text === '次へ進む').map((action) => action.text);
  const title = semanticText(doc.title);
  const pathname = doc.location.pathname;
  const actionPath = formActionPath(form);
  const registerAction = registrationActions.some((text) => registrationText(text) || /(?:^|\s|&)sign[ -]?up$/.test(text) || text === '登録');
  const nextAction = continuationActions.some((text) => /^(?:次へ(?:進む)?|next|continue|認証コードを(?:送る|送信))$/.test(text));
  const registrationHeading = positiveHeadings.some(registrationText);
  const registrationTitle = registrationText(title) && !/(?:\blog[ -]?in\b|\bsign[ -]?in\b|ログイン)/.test(title);
  const credentialSetup = headings.some((text) => /^(?:choose|set|enter)(?: (?:a|your))? new password\b/.test(text));
  const payment = controls.some((control) => !hiddenReason(control) && autocompleteTokens(control)?.some((token) => token.startsWith('cc-')));
  const negative = signals.current || headings.some(negativeText) || actions.some(negativeText) ||
    payment || (credentialSetup && !(registrationHeading && registerAction)) ||
    /(?:^|\/)(?:log[_-]?in|sign[_-]?in|checkout|payments?|reset[_-]?password|password[_-]?reset)(?:[/.]|$)|\/passwords?\/(?:reset|change)(?:[/.]|$)/i.test(actionPath) ||
    (forms.length === 1 && !registrationText(title) && negativeText(title));
  const passwords = controls.filter((control) => control.type === 'password');
  const paired = passwords.length === 2 && !confirmationPassword(passwords[0]) && confirmationPassword(passwords[1]);
  const unique = forms.length === 1;
  const semantic = identity && ((registrationHeading || (unique && registrationTitle)) && (registerAction || nextAction) ||
    (unique && /(?:^|\/)sign[_-]?up(?:\/|$)/i.test(pathname) && usernames.length === 1 && emails.length === 2 && paired && registerAction));
  const inferred = !signals.fresh.length && semantic && (passwords.length === 1 || paired);
  const passwordControls = signals.fresh.length ? signals.fresh : inferred ? passwords : [];
  const hints = controls.map((control) => {
    const role = usernames.includes(control) ? 'username' : control.type === 'password' ? 'newPassword' : null;
    const text = role ? adjacentHint(control) : '';
    return { control, text, constraint: hintConstraint(text, role) };
  });
  const generationOptions = {};
  if (usernames.length === 1 && hints.some((hint) => hint.control === usernames[0] && hint.constraint?.kind === 'username')) generationOptions.usernameSeparator = '_';
  const key = JSON.stringify({ title, pathname, actionPath, headings, positiveHeadings, actions, registrationActions, continuationActions,
    explicit: signals.fresh.length > 0,
    controls: controls.map((control, index) => [control.localName, control.type, control.id, control.name,
      control.getAttribute('autocomplete'), labelTexts(control).map(semanticText), reasons.get(control),
      control.type === 'password' || resolveRole(control).role === 'birthday' ? [control.getAttribute('minlength'), control.getAttribute('maxlength'), control.getAttribute('pattern'), control.getAttribute('passwordrules')] : null,
      hints[index].text]), generationOptions });
  return { form, negative, candidate: !negative && (signals.fresh.length > 0 || semantic),
    passwordControls, passwordSource: signals.fresh.length ? 'autocomplete' : 'signup-context', hints,
    formEvidenceKey: key, generationOptions: Object.freeze(generationOptions) };
}

function signupContext(doc) {
  const forms = [...doc.forms].filter(applicableForm);
  const contexts = forms.map((form) => formContext(form, forms, doc));
  const candidates = contexts.filter((context) => context.candidate);
  if (candidates.length > 1) return { ok: false, reason: 'ambiguous-forms' };
  if (!candidates.length) return { ok: false, reason: contexts.some((context) => passwordSignals(context.form).current) ? 'login-form' : 'no-signup-form' };
  return { ok: true, ...candidates[0] };
}

return Object.freeze({passwordSignals, signupContext});
})(analyzerRoles.autocompleteTokens, analyzerRoles.controlIneligibleReason, analyzerRoles.hiddenReason, analyzerRoles.ineligibleReason, analyzerRoles.labelTexts, analyzerRoles.resolveRole, analyzerRoles.textKey, analyzerValues.controlFits, analyzerValues.hintConstraint);
const analyzer = ((isProfileLocation, isPhoneCandidate, passwordConstraintsFor, ADDRESS_ROLES, ROLE_ORDER, autocompleteContext, autocompleteTokens, describe, controlIneligibleReason, resolveRole, buildPlan, controlFits, findPrefectureOption, fitsConstraints, fitsHint, holdsValue, isEmptyControl, isSplitMember, isWholeSplit, optionFor, splitGroups, passwordSignals, signupContext) => {







const STATE = new WeakMap();
const SUPPORTED_ROLES = [...ADDRESS_ROLES, 'tel', 'birthday'];

function isAllowedLocation(loc) {
  return isProfileLocation(loc);
}

function analyzeForm(form, context) {
  const entries = [];
  const skipped = [];
  const skip = (el, reason) => skipped.push({ reason, ...describe(el) });
  const fresh = context.passwordControls;

  const byRole = new Map();
  const addressByRole = new Map();
  let addressBlocked = false;
  const collect = (map, role, el, resolved) => {
    if (!map.has(role)) map.set(role, []);
    map.get(role).push({ el, role, source: resolved.source, kana: resolved.kana, line1: resolved.line1, part: resolved.part });
  };
  const splitControls = new Set();
  const scopedRoles = new Set();
  const inspect = { roleOf: (el) => resolveRole(el).role, isVisible: (el) => controlIneligibleReason(el) !== 'hidden' };
  for (const { role, members, foreign } of splitGroups(form, inspect)) {
    const contexts = members.map(({ el }) => autocompleteContext(el));
    const reasons = members.map(({ el }) => controlIneligibleReason(el, 'concealed'));
    const separate = contexts.every((item) => item.foreign) || reasons.every((reason) => reason === 'concealed');
    const blocked = reasons.map((reason, index) => reason === 'concealed' ? 'hidden' :
      foreign || contexts[index].scoped || contexts[index].foreign ? 'unsupported' : reason);
    members.forEach(({ el, part }, index) => {
      splitControls.add(el);
      if (blocked.some(Boolean)) skip(el, blocked[index] || 'incomplete');
      else collect(role === 'postal' ? addressByRole : byRole, role, el, { source: 'label', part });
    });
    if (role === 'postal' && blocked.some(Boolean) && !separate) addressBlocked = true;
  }
  for (const el of form.elements) {
    const isInput = el.localName === 'input' && ['text', 'tel', 'date'].includes(el.type);
    if ((!isInput && el.localName !== 'select') || splitControls.has(el)) continue;
    const resolved = resolveRole(el);
    if (el.type === 'date' && resolved.role !== 'birthday') continue;
    if (!resolved.role && !resolved.ambiguous) continue;
    const reason = controlIneligibleReason(el, 'concealed');
    const { scoped, foreign } = autocompleteContext(el);
    if (reason === 'concealed' || foreign || scoped) {
      if (resolved.role ? resolved.role === 'unsupported' || SUPPORTED_ROLES.includes(resolved.role) || controlFits(el, resolved.role) : el.type === 'text') {
        skip(el, reason === 'concealed' ? 'hidden' : 'unsupported');
      }
      if (reason !== 'concealed' && !foreign) (resolved.candidates ?? [resolved.role]).forEach((role) => scopedRoles.add(role));
      continue;
    }
    if (resolved.email) {
      skipped.push({ role: 'email', reason: reason || (el.value === '' ? 'email' : 'nonempty'), ...describe(el) });
      continue;
    }
    if (resolved.ambiguous) {
      if (el.type === 'text') skip(el, 'ambiguous');
      if (resolved.candidates.some((role) => ADDRESS_ROLES.includes(role))) addressBlocked = true;
      continue;
    }
    const role = resolved.role;
    const isAddress = ADDRESS_ROLES.includes(role);
    if (role === 'unsupported') { skip(el, 'unsupported'); continue; }
    const supportedRole = SUPPORTED_ROLES.includes(role);
    if (!controlFits(el, role)) {
      if (supportedRole) { skip(el, 'unsupported'); if (isAddress) addressBlocked = true; }
      continue;
    }
    if (reason) { skip(el, reason); if (isAddress) addressBlocked = true; continue; }
    collect(isAddress ? addressByRole : byRole, role, el, resolved);
  }

  for (const role of scopedRoles) {
    if (role === 'tel' || role === 'birthday') continue;
    const isAddress = ADDRESS_ROLES.includes(role);
    const twins = (isAddress ? addressByRole : byRole).get(role) ?? [];
    if (twins.length > 0 && twins.every((entry) => entry.source === 'autocomplete')) continue;
    if (isAddress) addressBlocked = true;
    else { twins.forEach((entry) => skip(entry.el, 'duplicate')); byRole.delete(role); }
  }

  const present = (...roles) => roles.some((role) => byRole.has(role));
  for (const [role, group] of byRole) {
    if (role === 'fullName' && present('family', 'given')) group.forEach((entry) => skip(entry.el, 'redundant'));
    else if (role === 'fullKana' && present('familyKana', 'givenKana')) group.forEach((entry) => skip(entry.el, 'redundant'));
    else if (group.length > 1 && !isWholeSplit(group)) group.forEach((entry) => skip(entry.el, 'duplicate'));
    else if (group.every((entry) => isEmptyControl(entry.el, entry.part))) entries.push(...group);
    else group.forEach((entry) => skip(entry.el, isEmptyControl(entry.el, entry.part) ? 'incomplete' : 'nonempty'));
  }

  const towns = addressByRole.get('town') || [];
  if (towns.some((entry) => entry.line1) && (addressByRole.get('city') || []).length !== 1) {
    towns.filter((entry) => entry.line1).forEach((entry) => skip(entry.el, 'unsupported'));
    const remaining = towns.filter((entry) => !entry.line1);
    if (remaining.length) addressByRole.set('town', remaining); else addressByRole.delete('town');
  }
  const addressEntries = [...addressByRole.values()].flat();
  const reasons = new Map();
  for (const group of addressByRole.values()) {
    for (const entry of group) {
      if (group.length > 1 && !isWholeSplit(group)) reasons.set(entry, 'duplicate');
      else if (!isEmptyControl(entry.el)) reasons.set(entry, 'nonempty');
    }
  }
  const sections = new Set(addressEntries.map((entry) => autocompleteContext(entry.el).sections));
  if (addressBlocked || reasons.size || sections.size > 1) {
    addressEntries.forEach((entry) => skip(entry.el, reasons.get(entry) || 'incomplete'));
  } else {
    entries.push(...addressEntries);
  }

  const passwords = [];
  let incomplete = false;
  for (const el of fresh) {
    const ineligible = controlIneligibleReason(el);
    if (ineligible) { skip(el, ineligible); incomplete = true; } else passwords.push(el);
  }
  if (incomplete) passwords.forEach((el) => skip(el, 'incomplete'));
  else if (passwords.length > 2) passwords.forEach((el) => skip(el, 'duplicate'));
  else if (passwords.some((el) => el.value !== '')) passwords.forEach((el) => skip(el, 'nonempty'));
  else passwords.forEach((el, index) => entries.push({ el, role: index === 0 ? 'newPassword' : 'confirmPassword',
    source: context.passwordSource === 'autocomplete' ? 'autocomplete' : 'label', passwordSource: context.passwordSource }));

  for (const entry of entries) {
    const hint = context.hints.find((item) => item.control === entry.el);
    entry.hintConstraint = hint?.constraint;
    if (entry.role === 'confirmPassword' && !entry.hintConstraint) entry.hintConstraint = context.hints.find((item) => item.control === fresh[0])?.constraint;
  }

  entries.sort((left, right) => ROLE_ORDER.indexOf(left.role) - ROLE_ORDER.indexOf(right.role));
  return { entries, skipped };
}

function analyze(doc) {
  const win = doc.defaultView;
  if (!win || win.top !== win) return { ok: false, reason: 'not-top-frame' };
  const loc = doc.location ? new URL(doc.location.href) : null;
  if (!isAllowedLocation(loc)) {
    return { ok: false, reason: 'origin-not-allowed' };
  }
  const context = signupContext(doc);
  if (!context.ok) return context;
  const { form } = context;
  const { entries, skipped } = analyzeForm(form, context);
  if (!entries.length) return { ok: false, reason: 'nothing-to-fill', skipped: skipped.slice() };
  const passwordConstraints = passwordConstraintsFor(entries);
  return { ok: true, form, entries, skipped, formEvidenceKey: context.formEvidenceKey,
    generationOptions: Object.freeze({ ...context.generationOptions, ...(passwordConstraints ? { passwordConstraints } : {}) }) };
}

function sameAnalysis(previous, current) {
  return previous.form === current.form && previous.formEvidenceKey === current.formEvidenceKey && previous.entries.length === current.entries.length &&
    previous.entries.every((entry, index) => entry.el === current.entries[index].el && entry.role === current.entries[index].role &&
      entry.part === current.entries[index].part);
}

function inspectDocument(doc) {
  return analyze(doc);
}

function scanDocument(doc, preview) {
  return scanUsing(doc, STATE, preview);
}

const plannedText = ({ option, value, number }) => String(option ? option.text.trim().slice(0, 80) : value ?? number);

function planOutcomes(entries, { values, options }) {
  const skipped = [];
  const plan = buildPlan(entries, values, options, skipped);
  return new Map(entries.map((entry) => [entry, plan.has(entry) ? { value: plannedText(plan.get(entry)) } :
    { reason: skipped.find(({ target, label }) => target === entry.preview.target && label === entry.preview.label)?.reason }]));
}

function scanUsing(doc, scanState, preview) {
  scanState.delete(doc);
  const analysis = analyze(doc);
  if (!analysis.ok) return { ok: false, reason: analysis.reason, fields: [], skipped: analysis.skipped || [] };
  for (const entry of analysis.entries) entry.preview = describe(entry.el);
  scanState.set(doc, analysis);
  analysis.outcomes = preview && planOutcomes(analysis.entries, preview);
  return {
    ok: true,
    form: analysis.form.id || analysis.form.getAttribute('name') || '(form)',
    fields: analysis.entries.map((entry) => ({ role: entry.role, source: entry.source, ...entry.preview, ...analysis.outcomes?.get(entry) })),
    skipped: analysis.skipped,
  };
}

function fillScanned(doc, values, options = {}) {
  return fillUsing(doc, values, options, STATE);
}

function countFillable(entries, values, options = {}) {
  return buildPlan(entries, values, options, []).size;
}

function createAnalyzerSession() {
  const scanState = new WeakMap();
  return Object.freeze({ isAllowedLocation, inspectDocument,
    scanDocument: (document, preview) => scanUsing(document, scanState, preview),
    fillScanned: (document, values, options = {}) => fillUsing(document, values, options, scanState) });
}

function fillUsing(doc, values, options, scanState) {
  const state = scanState.get(doc);
  scanState.delete(doc);
  if (!state) return { ok: false, reason: 'no-scan' };
  const now = analyze(doc);
  if (!now.ok || !sameAnalysis(state, now)) return { ok: false, reason: 'stale' };
  const win = doc.defaultView;
  const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set;
  const filled = [];
  const written = [];
  const skipped = [];
  const plan = buildPlan(state.entries, values, options, skipped);
  if (state.outcomes && [...plan].some(([entry, item]) => plannedText(item) !== state.outcomes.get(entry)?.value)) return { ok: false, reason: 'stale' };
  const groupOf = (entry) => entry.role === 'newPassword' || entry.role === 'confirmPassword' ? 'password' : entry.part && entry.role;
  const startedGroups = new Set();
  const publish = (el) => { for (const type of ['input', 'change']) el.dispatchEvent(new win.Event(type, { bubbles: true })); };
  const holds = ({ entry, item }) => holdsValue(entry, item, state.form);
  const isBroken = (group) => [...plan].some(([entry]) => groupOf(entry) === group && !written.some((write) => write.entry === entry && holds(write)));
  const retract = ({ entry, report }, reason) => {
    filled.splice(filled.indexOf(report), 1);
    skipped.push({ reason, ...describe(entry.el) });
  };
  const stop = () => {
    for (let group; (group = [...startedGroups].find(isBroken));) {
      startedGroups.delete(group);
      for (const write of written.filter(({ entry }) => groupOf(entry) === group).reverse()) {
        const { entry, before } = write;
        retract(write, 'incomplete');
        if (!holds(write)) continue;
        if (entry.el.localName === 'select') entry.el.selectedIndex = before; else setter.call(entry.el, '');
        publish(entry.el);
      }
    }
    for (const write of written) if (filled.includes(write.report) && !holds(write)) retract(write, 'rejected');
    return { ok: false, reason: 'stale', filled, skipped };
  };
  const contextIsCurrent = () => {
    const context = signupContext(doc);
    return context.ok && context.form === state.form && context.formEvidenceKey === state.formEvidenceKey;
  };
  const isWritable = (entry, item) => {
    const isPassword = entry.role === 'newPassword' || entry.role === 'confirmPassword';
    const currentDescription = describe(entry.el);
    const sameRole = isPassword || (entry.part ? isSplitMember(state.form, entry) : resolveRole(entry.el).role === entry.role && controlFits(entry.el, entry.role));
    const { scoped, foreign } = autocompleteContext(entry.el);
    return entry.el.isConnected && entry.el.form === state.form && !scoped && !foreign && isEmptyControl(entry.el, entry.part) &&
      !controlIneligibleReason(entry.el) && sameRole && !passwordSignals(state.form).current &&
      (!isPassword || (entry.el.type === 'password' && (entry.passwordSource === 'signup-context' || !!autocompleteTokens(entry.el)?.includes('new-password')))) &&
      (item.number === undefined || !!optionFor(entry, item)) &&
      (!item.option || findPrefectureOption(entry.el, values.prefecture) === item.option) &&
      (!item.value || (fitsConstraints(entry.el, item.value) && fitsHint(entry, item.value))) &&
      currentDescription.target === entry.preview.target && currentDescription.label === entry.preview.label;
  };
  for (const entry of state.entries) {
    const item = plan.get(entry);
    if (item && !isWritable(entry, item)) return { ok: false, reason: 'stale', filled, skipped };
  }
  for (const entry of state.entries) {
    const item = plan.get(entry);
    if (!item) continue;
    if (entry.role === 'tel' && !startedGroups.has('tel') && !isPhoneCandidate(item.whole)) {
      skipped.push({ reason: 'phone-unavailable', ...describe(entry.el) });
      continue;
    }
    if (!contextIsCurrent() || !isWritable(entry, item)) return stop();
    const group = groupOf(entry);
    if (group && !startedGroups.has(group)) {
      if (![...plan].every(([other, otherItem]) => groupOf(other) !== group || isWritable(other, otherItem))) return stop();
      startedGroups.add(group);
    }
    const option = optionFor(entry, item);
    const before = entry.el.selectedIndex;
    if (option) entry.el.selectedIndex = option.index; else setter.call(entry.el, item.value);
    publish(entry.el);
    if (holds({ entry, item })) {
      const report = { role: entry.role, ...describe(entry.el) };
      written.push({ entry, item, before, report });
      filled.push(report);
    } else {
      skipped.push({ reason: 'rejected', ...describe(entry.el) });
      if (group || ADDRESS_ROLES.includes(entry.role)) return stop();
    }
    if (!written.every(holds)) return stop();
  }
  return { ok: true, filled, skipped };
}

return Object.freeze({isAllowedLocation, inspectDocument, scanDocument, fillScanned, countFillable, createAnalyzerSession});
})(locationProfile.isProfileLocation, phone.isPhoneCandidate, passwordForm.passwordConstraintsFor, analyzerRoles.ADDRESS_ROLES, analyzerRoles.ROLE_ORDER, analyzerRoles.autocompleteContext, analyzerRoles.autocompleteTokens, analyzerRoles.describe, analyzerRoles.controlIneligibleReason, analyzerRoles.resolveRole, analyzerValues.buildPlan, analyzerValues.controlFits, analyzerValues.findPrefectureOption, analyzerValues.fitsConstraints, analyzerValues.fitsHint, analyzerValues.holdsValue, analyzerValues.isEmptyControl, analyzerSplit.isSplitMember, analyzerSplit.isWholeSplit, analyzerSplit.optionFor, analyzerSplit.splitGroups, analyzerSignup.passwordSignals, analyzerSignup.signupContext);
const candidates = ((randomInt, DEFAULT_PASSWORD_POLICY, generateFormPassword) => {


const SUFFIX = 'abcdefghijklmnopqrstuvwxyz0123456789';
const BIRTHDAY_DAYS = 11323;
const DAY_MILLISECONDS = 86_400_000;

function nameFields({ family, given, familyKana, givenKana, romaji }, source, usernameSeparator) {
  let suffix = '';
  for (let position = 0; position < 6; position++) suffix += SUFFIX[randomInt(SUFFIX.length, source)];
  return {
    family, given, familyKana, givenKana,
    fullName: `${family} ${given}`,
    fullKana: `${familyKana} ${givenKana}`,
    username: `${romaji}${usernameSeparator === '_' ? '_' : '-'}${suffix}`,
  };
}

function composeCandidate(name, { crypto: source = globalThis.crypto, usernameSeparator,
  passwordPolicy = DEFAULT_PASSWORD_POLICY, passwordConstraints } = {}) {
  return {
    ...(name ? nameFields(name, source, usernameSeparator) : {}),
    password: generateFormPassword(source, passwordPolicy, passwordConstraints),
    birthday: new Date(randomInt(BIRTHDAY_DAYS, source) * DAY_MILLISECONDS).toISOString().slice(0, 10).replaceAll('-', '/'),
  };
}

async function generatePageCandidate({ nameStyle = 'any', ...options } = {}, { loadName } = {}) {
  return composeCandidate(loadName ? await loadName(nameStyle) : null, options);
}

return Object.freeze({generatePageCandidate});
})(generatorCore.randomInt, generatorCore.DEFAULT_PASSWORD_POLICY, passwordForm.generateFormPassword);
const inlineSupport = ((normalizePasswordPolicy) => {

const INLINE_ADDRESS_ROLES = ['postal', 'prefecture', 'city', 'town'];
const INLINE_NAME_ROLES = ['family', 'given', 'fullName', 'familyKana', 'givenKana', 'fullKana', 'username'];
const INLINE_VALUE_KEYS = { postal: 'postalCode', prefecture: 'prefecture', city: 'city', town: 'town' };
const INLINE_CANDIDATE_KEYS = ['family', 'given', 'fullName', 'familyKana', 'givenKana', 'fullKana', 'username', 'password', 'birthday'];

const CONFIRM_MESSAGES = Object.freeze({ en: 'Fill with dummy data?', ja: 'ダミーデータを入力しますか？' });

function confirmMessageFor(language) {
  const primary = typeof language === 'string' ? language.trim().toLowerCase().split(/[-_]/)[0] : '';
  return Object.hasOwn(CONFIRM_MESSAGES, primary) ? CONFIRM_MESSAGES[primary] : CONFIRM_MESSAGES.en;
}

function inlinePolicyKey(value) {
  if (!value || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(inlinePolicyKey).join(',')}]`;
  return JSON.stringify(Object.keys(value).sort().map((key) => [key, inlinePolicyKey(value[key])]));
}

const FORM_EVIDENCE = 'form,input,select,textarea,label,h1,h2,h3,[role=heading],title,dialog,style';
const VISIBILITY_ATTRIBUTES = ['class', 'style', 'hidden', 'inert', 'aria-hidden', 'disabled'];
const holdsEvidence = (node) => node.nodeType === 1 && (node.matches(FORM_EVIDENCE) || !!node.querySelector(FORM_EVIDENCE));

function mayRevealForm(document, { type, target, attributeName, addedNodes, removedNodes }) {
  if (!document.querySelector('form')) return false;
  const element = target.nodeType === 1 ? target : target.parentElement;
  if (element?.closest(FORM_EVIDENCE)) return true;
  if (type === 'attributes') return VISIBILITY_ATTRIBUTES.includes(attributeName) && !!element.querySelector('form');
  return type === 'childList' && [...addedNodes, ...removedNodes].some(holdsEvidence);
}

function changesPageState(document, { type, target }) {
  return type === 'attributes' && (target === document.documentElement || target === document.body);
}

function validPasswordPolicy(value) {
  if (value === undefined) return true;
  try { normalizePasswordPolicy(value); return true; } catch { return false; }
}

return Object.freeze({INLINE_ADDRESS_ROLES, INLINE_NAME_ROLES, INLINE_VALUE_KEYS, INLINE_CANDIDATE_KEYS, changesPageState, confirmMessageFor, inlinePolicyKey, mayRevealForm, validPasswordPolicy});
})(generatorCore.normalizePasswordPolicy);
const controllerModule = ((createGestureIntentRecorder, generatePhoneCandidate, describe, INLINE_ADDRESS_ROLES, INLINE_NAME_ROLES, INLINE_VALUE_KEYS, INLINE_CANDIDATE_KEYS, changesPageState, confirmMessageFor, inlinePolicyKey, mayRevealForm, validPasswordPolicy) => {





const LOAD_WAIT_MS = 5000;
const LOAD_RETRY_MS = 500;
const LOAD_MAX_RETRIES = 10;

function createInlineController({ document, analyzer, generateCandidate, loadAddressCandidate, loadNameCandidate,
  readPolicy, subscribeSettings, language, gestureRecorder, resolveConfirmMessage, prepareExtraFill, confirmFill = message => document.defaultView.confirm(message), isTrusted = (event) => event?.isTrusted === true }) {
  const window = document.defaultView;
  const listeners = [];
  let started = false;
  let stopped = false;
  let consumed = false;
  let confirmationShown = false;
  let revision = 0;
  let phase = 'idle', filling = false;
  let candidate = null, snapshot = null;
  let startingPolicy = null, startingPolicyKey = null;
  let currentOrigin = null, currentHref = null;
  const recorder = gestureRecorder || createGestureIntentRecorder({ document, isTrusted });
  let unsubscribe = null;
  let hiddenInterval = false, formListenersAttached = false;
  const requests = new Set();
  let loadWait = null, loadWaitStarted = false;

  function stopLoadWait() {
    if (!loadWait) return;
    const waiting = loadWait;
    loadWait = null;
    waiting.observer.disconnect();
    window.clearTimeout(waiting.timer);
    if (waiting.retryTimer !== null) window.clearTimeout(waiting.retryTimer);
  }

  async function retryLoad(waiting) {
    waiting.retryTimer = null;
    if (stopped || loadWait !== waiting) return;
    if (window.performance.now() >= waiting.deadline || waiting.retries >= LOAD_MAX_RETRIES) { stop(); return; }
    waiting.dirty = false;
    waiting.retries++;
    try { await begin(); } catch { stop(); return; }
    if (loadWait !== waiting) return;
    if (waiting.retries >= LOAD_MAX_RETRIES) { stop(); return; }
    if (waiting.dirty) queueLoadRetry();
  }

  function queueLoadRetry() {
    const waiting = loadWait;
    if (!waiting || stopped) return;
    waiting.dirty = true;
    if (waiting.retryTimer !== null || phase !== 'idle') return;
    waiting.retryTimer = window.setTimeout(() => { void retryLoad(waiting); }, LOAD_RETRY_MS);
  }

  function onLoadMutations(records) {
    if (!loadWait || loadWait.dirty) return;
    const pageState = !loadWait.pageStateSeen && records.some(record => changesPageState(document, record));
    if (pageState) loadWait.pageStateSeen = true;
    if (pageState || records.some(record => mayRevealForm(document, record))) queueLoadRetry();
  }

  function waitForLoadForm() {
    if (stopped || loadWaitStarted || startingPolicy?.trigger !== 'load') return;
    loadWaitStarted = true;
    const observer = new window.MutationObserver(onLoadMutations);
    loadWait = { observer, deadline: window.performance.now() + LOAD_WAIT_MS, retries: 0, dirty: false, pageStateSeen: false,
      retryTimer: null, timer: window.setTimeout(stop, LOAD_WAIT_MS) };
    observer.observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
  }

  async function cancellableRead(reader) {
    const cancellation = new window.AbortController();
    requests.add(cancellation);
    try { return await reader({ signal: cancellation.signal }); }
    finally { requests.delete(cancellation); }
  }

  function cancelRequests() {
    for (const cancellation of requests) cancellation.abort();
    requests.clear();
  }

  function locationAllowed() {
    try { return !!window && window.top === window && analyzer.isAllowedLocation(new URL(document.location.href)); }
    catch { return false; }
  }

  function documentAllowed() {
    return locationAllowed() && document.visibilityState === 'visible' &&
      document.location.origin === currentOrigin && document.location.href === currentHref && !document.querySelector('dialog[open]');
  }

  function validPolicy(value) {
    return !!value && value.origin === currentOrigin && value.enabled === true &&
      (value.excluded === undefined || value.excluded === false) &&
      ['manual', 'focus', 'load'].includes(value.trigger) && ['confirm', 'auto'].includes(value.mode) &&
      typeof value.autoApproved === 'boolean' && typeof value.fillPassword === 'boolean' &&
      typeof value.fillTel === 'boolean' && (value.mode !== 'auto' || value.autoApproved === true) &&
      (value.trigger !== 'manual' || value.mode === 'confirm') &&
      validPasswordPolicy(value.passwordPolicy) &&
      (value.nameStyle === undefined || ['any', 'male', 'female', 'neutral'].includes(value.nameStyle));
  }

  function listen(target, type, listener, capture = false) {
    target.addEventListener(type, listener, capture);
    listeners.push(() => target.removeEventListener(type, listener, capture));
  }

  function attachFormListeners() {
    if (formListenersAttached || stopped) return;
    formListenersAttached = true;
    listen(document, 'input', onInput, true);
    listen(document, 'change', onInput, true);
  }

  function detach() {
    recorder.destroy();
    for (const remove of listeners.splice(0)) remove();
    if (unsubscribe) { unsubscribe(); unsubscribe = null; }
  }

  function clearWork(nextPhase) {
    revision++;
    cancelRequests();
    stopLoadWait();
    phase = nextPhase;
    candidate = null;
    snapshot = null;
    recorder.clear();
    startingPolicy = null;
    startingPolicyKey = null;
  }

  function stop() {
    stopped = true;
    consumed = true;
    clearWork('done');
    detach();
  }

  function suspend() {
    if (stopped) return;
    hiddenInterval = true;
    if (consumed || confirmationShown || startingPolicy?.trigger === 'load') { stop(); return; }
    clearWork('suspended');
  }

  function operationCurrent(capturedRevision) {
    if (stopped || capturedRevision !== revision) return false;
    if (document.visibilityState !== 'visible') { suspend(); return false; }
    if (!documentAllowed() || (snapshot && (!snapshot.form.isConnected || snapshot.form.ownerDocument !== document))) { stop(); return false; }
    return true;
  }

  function sameSnapshot() {
    if (!snapshot) return false;
    if (snapshot.extra) return snapshot.extra.isCurrent();
    const inspected = analyzer.inspectDocument(document);
    return inspected.ok && inspected.form === snapshot.form && inspected.formEvidenceKey === snapshot.formEvidenceKey &&
      inspected.entries.length === snapshot.entries.length &&
      inspected.entries.every((entry, index) => {
        const previous = snapshot.entries[index];
        const description = describe(entry.el);
        return previous.el === entry.el && previous.role === entry.role &&
          description.target === snapshot.fields[index].target && description.label === snapshot.fields[index].label;
      }) && JSON.stringify(inspected.skipped || []) === JSON.stringify(snapshot.skipped);
  }

  async function authorizeAction(capturedRevision) {
    if (!operationCurrent(capturedRevision)) return false;
    let approved;
    try { approved = await cancellableRead(readPolicy); }
    catch { if (!stopped && capturedRevision === revision) stop(); return false; }
    if (stopped || consumed || capturedRevision !== revision) return false;
    if (!validPolicy(approved) || inlinePolicyKey(approved) !== startingPolicyKey) { stop(); return false; }
    if (!operationCurrent(capturedRevision)) return false;
    if (!sameSnapshot()) { stop(); return false; }
    return true;
  }

  async function readExtra() {
    try { return prepareExtraFill ? await cancellableRead(prepareExtraFill) : null; } catch { return null; }
  }

  function captureSnapshot(expectedForm, extra) {
    if (extra) { snapshot = { form: extra.form, extra, entries: [] }; return true; }
    const inspected = analyzer.inspectDocument(document);
    if (!inspected.ok || inspected.form !== expectedForm || !inspected.form.isConnected) return false;
    const scanned = analyzer.scanDocument(document);
    if (!scanned.ok || scanned.fields.length !== inspected.entries.length) return false;
    snapshot = { form: inspected.form, entries: inspected.entries.slice(), fields: scanned.fields,
      skipped: scanned.skipped || [], formEvidenceKey: inspected.formEvidenceKey,
      generationOptions: Object.freeze({ ...inspected.generationOptions }) };
    return true;
  }

  async function perform(capturedRevision) {
    const needsName = snapshot.entries.some(entry => INLINE_NAME_ROLES.includes(entry.role));
    let generated;
    try { generated = await cancellableRead(options => generateCandidate({ nameStyle: startingPolicy.nameStyle ?? 'any', ...snapshot.generationOptions,
      ...(startingPolicy.passwordPolicy ? { passwordPolicy: { ...startingPolicy.passwordPolicy } } : {}) },
    needsName ? { loadName: nameStyle => loadNameCandidate(nameStyle, options) } : {})); }
    catch { if (!stopped && capturedRevision === revision) stop(); return; }
    if (!operationCurrent(capturedRevision)) return;
    candidate = {};
    for (const key of INLINE_CANDIDATE_KEYS) if (typeof generated?.[key] === 'string') candidate[key] = generated[key];
    if (snapshot.entries.some(entry => INLINE_ADDRESS_ROLES.includes(entry.role))) {
      let address;
      try { address = await cancellableRead(loadAddressCandidate); } catch {}
      if (!operationCurrent(capturedRevision)) return;
      if (address) for (const key of Object.values(INLINE_VALUE_KEYS)) {
        if (typeof address[key] === 'string') candidate[key] = address[key];
      }
    }
    if (startingPolicy.fillTel && snapshot.entries.some(entry => entry.role === 'tel')) {
      try { candidate.tel = await cancellableRead(() => generatePhoneCandidate()) ?? undefined; } catch {}
      if (!operationCurrent(capturedRevision)) return;
    }
    if (!await authorizeAction(capturedRevision)) return;
    const options = { fillPassword: startingPolicy.fillPassword, fillTel: startingPolicy.fillTel };
    if (!snapshot.extra && (prepareExtraFill || startingPolicy.mode === 'confirm') && analyzer.countFillable(snapshot.entries, candidate, options) === 0) {
      const extra = await readExtra();
      if (!operationCurrent(capturedRevision)) return;
      if (extra?.form !== snapshot.form) { stop(); return; }
      captureSnapshot(extra.form, extra);
      if (!await authorizeAction(capturedRevision)) return;
    }
    if (startingPolicy.mode === 'confirm') {
      const defaultMessage = confirmMessageFor(language);
      let message = defaultMessage;
      if (resolveConfirmMessage) {
        try {
          const resolved = await cancellableRead(async options => resolveConfirmMessage({ language, defaultMessage, ...options }));
          if (typeof resolved === 'string' && resolved) message = resolved;
        } catch {}
        if (!await authorizeAction(capturedRevision)) return;
      }
      if (snapshot.extra && message === defaultMessage) { stop(); return; }
      let approved = false;
      confirmationShown = true;
      try { approved = confirmFill(message) === true; } catch {}
      if (!approved) { stop(); return; }
      if (!await authorizeAction(capturedRevision)) return;
    }
    if (!operationCurrent(capturedRevision)) return;
    consumed = true;
    filling = true;
    try { if (snapshot.extra) snapshot.extra.fill(); else analyzer.fillScanned(document, { ...candidate }, options); } catch {}
    filling = false;
    stop();
  }

  function visibleControl(element, inViewport = false) {
    if (!element || !element.isConnected || element.ownerDocument !== document || element.disabled || element.readOnly ||
      element.closest('[hidden],[inert],fieldset[disabled]') || element.type === 'hidden') return false;
    for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
      const style = window.getComputedStyle(ancestor);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
    }
    const bounds = element.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return false;
    if (!inViewport) return true;
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft || 0;
    const top = viewport?.offsetTop || 0;
    return bounds.right > left && bounds.bottom > top && bounds.left < left + (viewport?.width || window.innerWidth) &&
      bounds.top < top + (viewport?.height || window.innerHeight);
  }

  function nextFocusable(previous, backwards) {
    const elements = [...document.querySelectorAll('input,select,textarea,button,a[href],area[href],[tabindex],[contenteditable="true"]')]
      .filter((element) => element.tabIndex >= 0 && visibleControl(element) && !element.closest('dialog[open]'));
    const ordered = elements.map((element, index) => ({ element, index, priority: element.tabIndex > 0 ? element.tabIndex : Infinity }))
      .sort((left, right) => left.priority - right.priority || left.index - right.index).map((entry) => entry.element);
    const previousIndex = ordered.indexOf(previous);
    return previousIndex >= 0 ? ordered[previousIndex + (backwards ? -1 : 1)] || null : null;
  }

  function focusedIntent() {
    const intent = recorder.peek();
    if (!intent) return null;
    const target = intent.kind === 'tab' ? nextFocusable(intent.target, intent.shiftKey) :
      intent.target?.closest?.('label')?.control || intent.target;
    if (!target || document.activeElement !== target || (intent.focusTarget && intent.focusTarget !== target) ||
      (intent.kind === 'tab' && intent.focusTarget !== target)) return null;
    return target;
  }

  function optedIn(entry) {
    if (entry.role === 'tel') return startingPolicy.fillTel;
    return !['newPassword', 'confirmPassword'].includes(entry.role) || startingPolicy.fillPassword;
  }

  async function begin(focus = false) {
    if (stopped || consumed || phase !== 'idle' || !startingPolicy) return;
    if (focus && !focusedIntent()) return;
    phase = 'authorizing';
    const requestedRevision = revision;
    let approved;
    try { approved = await cancellableRead(readPolicy); }
    catch { if (!stopped && requestedRevision === revision) stop(); return; }
    if (stopped || consumed || requestedRevision !== revision) return;
    if (!validPolicy(approved) || inlinePolicyKey(approved) !== startingPolicyKey) { stop(); return; }
    const hasOptedIn = inspected => inspected.ok && inspected.entries.some(optedIn);
    const activates = (inspected, target, extras = []) => [...(inspected.ok ? inspected.entries.filter(optedIn).map(entry => entry.el) : []), ...extras]
      .some(control => (!target || control === target) && visibleControl(control, true));
    const startsAlone = inspected => hasOptedIn(inspected) && activates(inspected, focus && focusedIntent());
    let extra = null;
    if (prepareExtraFill && !startsAlone(analyzer.inspectDocument(document))) {
      extra = await readExtra();
      if (stopped || consumed || requestedRevision !== revision) return;
    }
    phase = 'idle';
    const target = focus ? focusedIntent() : null;
    if (!documentAllowed() || (focus && !target)) return;
    const inspected = analyzer.inspectDocument(document);
    const ordinary = hasOptedIn(inspected);
    if (!extra?.isCurrent() || (ordinary && extra.form !== inspected.form)) extra = null;
    if ((!ordinary && !extra) || !activates(inspected, target, extra?.controls)) { waitForLoadForm(); return; }
    if (ordinary) extra = null;
    stopLoadWait();
    recorder.clear();
    phase = 'pending';
    const capturedRevision = ++revision;
    if (!captureSnapshot(inspected.form, extra)) { stop(); return; }
    await perform(capturedRevision);
  }

  function onInput(event) {
    if (!stopped && !consumed && !filling && (startingPolicy?.trigger === 'load' ||
      (snapshot && event.target?.form === snapshot.form))) stop();
  }

  async function initializePolicy() {
    if (stopped || consumed || document.visibilityState !== 'visible') return;
    phase = 'policy';
    const capturedRevision = revision;
    let resolved;
    try { resolved = await cancellableRead(readPolicy); }
    catch { if (operationCurrent(capturedRevision)) stop(); return; }
    if (!operationCurrent(capturedRevision)) return;
    if (!validPolicy(resolved)) { stop(); return; }
    if (resolved.trigger === 'load' && hiddenInterval) { stop(); return; }
    startingPolicy = { ...resolved };
    startingPolicyKey = inlinePolicyKey(resolved);
    phase = 'idle';
    attachFormListeners();
    if (startingPolicy.trigger === 'manual') { recorder.clear(); return; }
    if (startingPolicy.trigger === 'focus') { void begin(true); return; }
    if (document.readyState !== 'loading') { await begin(); return; }
    const ready = () => {
      if (document.readyState === 'loading') return;
      document.removeEventListener('DOMContentLoaded', ready);
      void begin();
    };
    listen(document, 'DOMContentLoaded', ready);
  }

  async function start() {
    if (started || stopped) return;
    started = true;
    if (!locationAllowed()) { stop(); return; }
    currentOrigin = document.location.origin;
    currentHref = document.location.href;
    listen(window, 'pagehide', stop, true);
    listen(document, 'visibilitychange', () => {
      if (document.visibilityState !== 'visible') suspend();
      else if (phase === 'suspended') void initializePolicy();
    });
    if (subscribeSettings) unsubscribe = subscribeSettings(stop);
    if (document.visibilityState !== 'visible') { suspend(); return; }
    await initializePolicy();
  }

  recorder.setHandlers({ acceptsIntent: () => !stopped && !consumed && !confirmationShown &&
    (!startingPolicy || startingPolicy.trigger === 'focus') &&
    ['idle', 'policy', 'authorizing', 'suspended'].includes(phase),
  onIntent: () => { if (startingPolicy?.trigger === 'focus' && phase === 'idle') void begin(true); },
  onCancel: reason => {
    if (stopped || confirmationShown || ['visibility', 'pagehide'].includes(reason)) return;
    if (['key', 'focusout'].includes(reason) && startingPolicy?.trigger !== 'focus') return;
    if (startingPolicy?.trigger === 'load' && (loadWait || ['authorizing', 'pending'].includes(phase))) { stop(); return; }
    if (phase === 'pending') { stop(); return; }
    if (phase === 'authorizing') { revision++; cancelRequests(); phase = 'idle'; }
  } });

  return { start, destroy: stop };
}
return Object.freeze({createInlineController, confirmMessageFor});
})(gesture.createGestureIntentRecorder, phone.generatePhoneCandidate, analyzerRoles.describe, inlineSupport.INLINE_ADDRESS_ROLES, inlineSupport.INLINE_NAME_ROLES, inlineSupport.INLINE_VALUE_KEYS, inlineSupport.INLINE_CANDIDATE_KEYS, inlineSupport.changesPageState, inlineSupport.confirmMessageFor, inlineSupport.inlinePolicyKey, inlineSupport.mayRevealForm, inlineSupport.validPasswordPolicy);
return Object.freeze({ analyzer, generateCandidate: candidates.generatePageCandidate, generatePhoneCandidate: phone.generatePhoneCandidate, NAME_STYLES: generatorCore.NAME_STYLES,
  createController: controllerModule.createInlineController });
};
const page = ((createPageSession, createGestureIntentRecorder) => {


const PROTOCOL = 4;
const ACTION_KEYS = ['protocol', 'type', 'action', 'args', 'documentEpoch'];
const ARGUMENT_KEYS = ['nameStyle', 'fillPassword', 'fillTel'];
const DENIAL_REASONS = ['site-excluded', 'settings-unavailable', 'stale-document', 'native-timeout', 'native-unavailable',
  'native-invalid-settings', 'native-settings-absent', 'policy-changed', 'inactive-document'];

const hasExactKeys = (message, keys) => !!message && typeof message === 'object' && !Array.isArray(message) &&
  Object.keys(message).length === keys.length && keys.every(key => Object.hasOwn(message, key));
const denial = (reason) => ({ ok: false, reason: DENIAL_REASONS.includes(reason) ? reason : 'site-not-allowed' });

async function installPage({ document, browserApi, isAllowedLocation, createSession = createPageSession, loadFeatures, isTrusted }) {
  const window = document.defaultView;
  if (typeof isAllowedLocation !== 'function' || typeof loadFeatures !== 'function' || !window || window.top !== window ||
    !isAllowedLocation(new URL(document.location.href))) return;
  let live = true;
  let features = null;
  let manualAnalyzer = null;
  let controller = null;
  let session = null;
  let epoch = null;
  let manualCandidate = null;
  let manualPhone = null;
  let candidateRevision = null;
  let candidateHref = null;
  let candidateEvidenceKey = null;
  let scanRevision = null;
  let scanHref = null;
  let busy = false;
  let workRevision = 0;
  let startupRevision = 0;
  let resolveStartup;
  const startup = new Promise(resolve => { resolveStartup = resolve; });
  const gestureRecorder = createGestureIntentRecorder({ document, isTrusted });
  const listeners = new Set();
  const manualRequests = new Set();
  const startupRequests = new Set();

  function cancelStartup() {
    for (const cancellation of startupRequests) cancellation.abort();
    startupRequests.clear();
  }

  async function authorizeOwned(operation, requests) {
    const cancellation = new window.AbortController();
    requests.add(cancellation);
    try { return await authorize(operation, { signal: cancellation.signal }); }
    finally { requests.delete(cancellation); }
  }

  function clearManual() {
    workRevision += 1;
    for (const cancellation of manualRequests) cancellation.abort();
    manualRequests.clear();
    manualCandidate = null;
    manualPhone = null;
    candidateRevision = null;
    candidateEvidenceKey = null;
    scanRevision = null;
  }

  function stop() {
    if (!live) return;
    live = false;
    cancelStartup();
    clearManual();
    controller?.destroy();
    gestureRecorder.destroy();
    session?.close();
    window.removeEventListener('pagehide', stop);
    document.removeEventListener('visibilitychange', visibility);
    browserApi?.runtime?.onMessage?.removeListener(manualAction);
    for (const listener of listeners) listener();
    listeners.clear();
    resolveStartup();
  }

  function visibility() {
    if (document.visibilityState !== 'visible') { cancelStartup(); clearManual(); }
    else if (epoch === null && live) void initialize();
  }

  function current() {
    return live && document.visibilityState === 'visible' && window.top === window &&
      isAllowedLocation(new URL(document.location.href));
  }

  async function authorize(operation, { signal } = {}) {
    if (signal?.aborted || !current()) return denial('inactive-document');
    const captured = workRevision;
    const response = await session.authorize(operation, { signal });
    if (signal?.aborted || (!signal && captured !== workRevision)) return denial('stale-document');
    if (!current()) return denial('inactive-document');
    if (response?.ok !== true) return denial(response?.reason);
    if (response.origin !== document.location.origin || typeof response.documentEpoch !== 'string' || response.documentEpoch === '' ||
      (epoch !== null && response.documentEpoch !== epoch)) {
      stop();
      return denial('stale-document');
    }
    return response;
  }

  function manualValues({ fillPassword, fillTel }) {
    const { password, tel, ...values } = manualCandidate;
    return { ...values, ...(fillPassword && { password }), ...(fillTel && manualPhone && { tel: manualPhone }) };
  }

  function evidenceCurrent(expected) {
    if (expected === null) return true;
    const inspected = manualAnalyzer.inspectDocument(document);
    return inspected.ok && inspected.formEvidenceKey === expected;
  }

  async function manualAction(message, sender) {
    if (message?.protocol !== PROTOCOL || message.type !== 'page-action' || sender?.id !== browserApi.runtime.id ||
      sender.url?.split(/[?#]/)[0] !== browserApi.runtime.getURL('popup.html') || !hasExactKeys(message, ACTION_KEYS)) {
      return { ok: false, reason: 'invalid-request' };
    }
    if (!live || epoch === null || message.documentEpoch !== epoch) return { ok: false, reason: 'stale-document' };
    if (busy || !['generate', 'scan', 'fill', 'state'].includes(message.action)) return { ok: false, reason: 'busy' };
    if (!message.args || typeof message.args !== 'object' || Array.isArray(message.args) ||
      Object.keys(message.args).some(key => !ARGUMENT_KEYS.includes(key))) return { ok: false, reason: 'invalid-request' };
    busy = true;
    const captured = workRevision;
    try {
      const action = message.action;
      const approved = await authorizeOwned(action === 'state' ? 'scan' : action, manualRequests);
      if (!approved.ok) return approved;
      if (captured !== workRevision) return denial('stale-document');
      if (action === 'state') return { ok: true, policy: approved.policy };
      if (action === 'generate') {
        clearManual();
        const generation = workRevision;
        const nameStyle = message.args.nameStyle ?? approved.policy.nameStyle;
        if (!features.NAME_STYLES.includes(nameStyle)) return { ok: false, reason: 'invalid-request' };
        const inspected = manualAnalyzer.inspectDocument(document);
        const evidenceKey = inspected.ok && typeof inspected.formEvidenceKey === 'string' ? inspected.formEvidenceKey : null;
        let candidate;
        let addressWarning = false;
        const cancellation = new window.AbortController();
        const { signal } = cancellation;
        manualRequests.add(cancellation);
        try {
          candidate = await features.generateCandidate({ nameStyle, ...(inspected.ok ? inspected.generationOptions : {}),
            ...(approved.policy.passwordPolicy ? { passwordPolicy: { ...approved.policy.passwordPolicy } } : {}) },
          { loadName: style => session.requestName(style, { signal }) });
          try { Object.assign(candidate, await session.requestAddress({ signal })); }
          catch { addressWarning = true; }
        } catch (error) {
          if (generation === workRevision) throw error;
        } finally { manualRequests.delete(cancellation); }
        if (generation !== workRevision) return { ok: false, reason: 'stale' };
        const fresh = await authorizeOwned('generate', manualRequests);
        if (!fresh.ok || fresh.revision !== approved.revision || generation !== workRevision || !evidenceCurrent(evidenceKey)) return { ok: false, reason: 'stale' };
        manualCandidate = candidate;
        candidateRevision = fresh.revision;
        candidateHref = document.location.href;
        candidateEvidenceKey = evidenceKey;
        return { ok: true, candidate: { ...candidate }, policy: fresh.policy, addressWarning };
      }
      const allows = key => approved.policy[key] === true && (action === 'scan' || message.args[key] === true);
      const options = { fillPassword: allows('fillPassword'), fillTel: allows('fillTel') };
      if (action === 'scan') {
        scanRevision = null;
        if (manualCandidate && options.fillTel) try { manualPhone ??= await features.generatePhoneCandidate(); } catch {}
        if (captured !== workRevision) return denial('stale-document');
        if (!evidenceCurrent(candidateEvidenceKey) ||
          (manualCandidate && (candidateRevision !== approved.revision || candidateHref !== document.location.href))) return { ok: false, reason: 'stale' };
        const result = manualAnalyzer.scanDocument(document, manualCandidate && { values: manualValues(options), options });
        scanRevision = result.ok ? approved.revision : null;
        scanHref = document.location.href;
        return result;
      }
      if (!manualCandidate || scanRevision !== approved.revision || candidateRevision !== approved.revision ||
        scanHref !== document.location.href || candidateHref !== document.location.href ||
        !evidenceCurrent(candidateEvidenceKey)) return { ok: false, reason: 'stale' };
      const values = manualValues(options);
      clearManual();
      return manualAnalyzer.fillScanned(document, values, options);
    } catch { return { ok: false, reason: 'operation-unavailable' }; }
    finally { busy = false; }
  }

  window.addEventListener('pagehide', stop);
  document.addEventListener('visibilitychange', visibility);
  session = createSession({ browserApi, location: new URL(document.location.href), onInvalidate: stop });

  async function initialize() {
    if (!live || epoch !== null || document.visibilityState !== 'visible') return;
    const captured = ++startupRevision;
    cancelStartup();
    const capturedWork = workRevision;
    let initial;
    try { initial = await authorizeOwned('scan', startupRequests); }
    catch { if (live && captured === startupRevision && capturedWork === workRevision) stop(); return; }
    if (!live || captured !== startupRevision || capturedWork !== workRevision) return;
    if (!initial.ok) {
      if (initial.reason !== 'inactive-document' && document.visibilityState === 'visible') stop();
      return;
    }
    epoch = initial.documentEpoch;
    try {
      features = loadFeatures();
      manualAnalyzer = typeof features.analyzer.createAnalyzerSession === 'function' ? features.analyzer.createAnalyzerSession() : features.analyzer;
      if (typeof features.createController !== 'function' || typeof features.generateCandidate !== 'function' || !Array.isArray(features.NAME_STYLES)) throw new Error('features-invalid');
      if (!live) return;
      browserApi.runtime.onMessage.addListener(manualAction);
      controller = features.createController({ document, analyzer: features.analyzer, generateCandidate: features.generateCandidate, gestureRecorder,
        loadAddressCandidate: options => session.requestAddress(options),
        loadNameCandidate: (nameStyle, options) => session.requestName(nameStyle, options),
        language: (() => { try { return browserApi.i18n?.getUILanguage?.() ?? window.navigator?.language; } catch { return undefined; } })(),
        readPolicy: async options => {
          const result = await authorize('fill', options);
          return result.ok ? { ...result.policy, authorityRevision: result.revision, pageHref: document.location.href } : null;
        },
        subscribeSettings: listener => { listeners.add(listener); return () => listeners.delete(listener); } });
      await controller.start();
      resolveStartup(live ? { destroy: stop } : undefined);
    } catch { stop(); }
  }

  if (document.visibilityState === 'visible') void initialize();
  else resolveStartup(live ? { destroy: stop } : undefined);
  return startup;
}

return Object.freeze({installPage});
})(session.createPageSession, gesture.createGestureIntentRecorder);
Promise.resolve(page.installPage({ document, browserApi: globalThis.browser, isAllowedLocation, createSession: session.createPageSession,
  loadFeatures })).catch(() => {});
})();
