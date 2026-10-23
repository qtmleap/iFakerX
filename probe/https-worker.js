const TTL = 30 * 60_000;
const MAX_BODY = 8192;
const ITERATIONS = 50_000;
const encoder = new TextEncoder();
const prefectures = '北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県'.split(' ');
const headers = {
  'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'same-origin',
  'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex, nofollow', 'x-frame-options': 'SAMEORIGIN',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'content-security-policy': "default-src 'none'; style-src 'self'; script-src 'none'; form-action 'self'; frame-src 'self'; frame-ancestors 'self'; base-uri 'none'",
};
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
const random = length => hex(crypto.getRandomValues(new Uint8Array(length)));
const fromHex = value => Uint8Array.from(value.match(/../g), byte => Number.parseInt(byte, 16));
const escape = value => String(value).replace(/[&<>"']/g, character => '&#' + character.charCodeAt(0) + ';');
const same = (left, right) => {
  if (typeof left !== 'string' || typeof right !== 'string' || left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
};

function response(body, status = 200, extra = {}, cookies = []) {
  const result = new Response(body, { status, headers: { ...headers, ...extra } });
  for (const cookie of cookies) result.headers.append('set-cookie', cookie);
  return result;
}

function cookie(name, value, seconds = TTL / 1000) {
  return '__Host-' + name + '=' + value + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + seconds;
}

function readCookies(request) {
  const result = new Map();
  for (const part of (request.headers.get('cookie') || '').split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    const name = part.slice(0, separator).trim();
    if (result.has(name)) throw new Error('duplicate-cookie');
    result.set(name, part.slice(separator + 1).trim());
  }
  return result;
}

async function encryptionKey(secret, purpose, origin) {
  const master = await crypto.subtle.importKey('raw', fromHex(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: encoder.encode(origin), info: encoder.encode('ifakerx-fixture-v1:' + purpose) },
    master, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function seal(value, purpose, env, origin) {
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: encoder.encode('v1:' + purpose + ':' + origin) },
    await encryptionKey(env.COOKIE_KEY, purpose, origin), encoder.encode(JSON.stringify(value)));
  return 'v1.' + hex(nonce) + '.' + hex(new Uint8Array(encrypted));
}

async function unseal(value, purpose, env, origin, now) {
  try {
    if (typeof value !== 'string' || value.length > 2048 || !/^v1\.[a-f0-9]{24}\.[a-f0-9]+$/.test(value)) return null;
    const [, nonce, encrypted] = value.split('.');
    if (encrypted.length % 2) return null;
    const decoded = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromHex(nonce), additionalData: encoder.encode('v1:' + purpose + ':' + origin) },
      await encryptionKey(env.COOKIE_KEY, purpose, origin), fromHex(encrypted));
    const result = JSON.parse(new TextDecoder().decode(decoded));
    return Number.isSafeInteger(result.expires) && now < result.expires ? result : null;
  } catch { return null; }
}

async function hashPassword(password, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: fromHex(salt), iterations: ITERATIONS, hash: 'SHA-256' }, material, 256)));
}

function page(title, content) {
  return '<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>' + escape(title) + '</title><link rel="stylesheet" href="/fixture.css"></head><body><main><header><h1>' + escape(title) + '</h1>' +
    '<p class="subtitle">iFakerX HTTPS検証・合成データ専用。実情報・使い回しパスワードは禁止。</p></header>' +
    '<p class="notice">1ブラウザ1件・30分で失効。氏名・住所・電話はサーバーで破棄します。別端末へのアカウント共有はありません。</p>' + content + '</main></body></html>';
}

const input = (name, label, attributes = '') => '<div class="field"><label for="' + name + '">' + label + '</label><input id="' + name + '" name="' + name + '" ' + attributes + '></div>';
const csrfInput = access => '<input type="hidden" name="csrf" value="' + access.csrf + '">';
const button = label => '<div class="actions"><button type="submit">' + label + '</button></div>';

function form(path, access) {
  const signup = path === '/signup';
  const names = '<div class="field-grid">' + input('family_name', '姓', 'autocomplete="family-name"') + input('given_name', '名', 'autocomplete="given-name"') +
    input('family_kana', 'セイ') + input('given_kana', 'メイ') + '</div>';
  const address = '<div class="field-grid">' + input('postal_code', '郵便番号', 'autocomplete="postal-code" inputmode="numeric"') +
    '<div class="field"><label for="prefecture">都道府県</label><select id="prefecture" name="prefecture" autocomplete="address-level1"><option value="">選択してください</option>' +
    prefectures.map(value => '<option value="' + value + '">' + value + '</option>').join('') + '</select></div>' +
    input('city', '市区町村', 'autocomplete="address-level2"') + input('town', '町域', 'autocomplete="address-line1"') + input('tel', '電話番号', 'type="tel" autocomplete="tel"') + '</div>';
  const account = '<div class="field-grid">' + input('username', 'ユーザー名', 'autocomplete="username" required maxlength="32"') +
    input('password', 'パスワード', 'type="password" autocomplete="' + (signup ? 'new-password' : 'current-password') + '" required maxlength="128"') +
    (signup ? input('password_confirm', 'パスワード（確認）', 'type="password" autocomplete="new-password" required maxlength="128"') : '') + '</div>';
  return '<form method="post" action="' + path + '" autocomplete="on">' + csrfInput(access) + (signup ? names + address : '') + account +
    (signup ? '<label><input type="checkbox" name="synthetic" value="yes" required>合成データのみを使用しています（自分で確認）</label>' : '') +
    button(signup ? '検証用に登録' : 'ログイン') + '</form><p><a href="' + (signup ? '/login' : '/signup') + '">' + (signup ? 'ログイン画面' : '新規登録画面') + '</a></p>';
}

async function readBody(request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error('bad-body');
  const chunks = [];
  let length = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    length += chunk.value.byteLength;
    if (length > MAX_BODY) { await reader.cancel(); throw new Error('too-large'); }
    chunks.push(chunk.value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  const fields = new URLSearchParams(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  const seen = new Set();
  for (const key of fields.keys()) { if (seen.has(key)) throw new Error('duplicate-field'); seen.add(key); }
  return fields;
}

export async function handleRequest(request, env, now = Date.now()) {
  if (!/^[a-f0-9]{64}$/.test(env.COOKIE_KEY || '') || !/^[a-f0-9]{48}$/.test(env.ACCESS_TOKEN || '') ||
    !Number.isSafeInteger(Number(env.EXPIRES_AT)) || typeof env.FIXTURE_CSS !== 'string') return response('Unavailable', 503);
  if (now >= Number(env.EXPIRES_AT)) return response('Fixture expired', 410);
  const location = new URL(request.url);
  if (location.protocol !== 'https:') return response('HTTPS required', 400);
  try {
    const origin = location.origin;
    const cookies = readCookies(request);
    if (request.method === 'GET' && location.pathname === '/enter' && same(location.searchParams.get('token'), env.ACCESS_TOKEN)) {
      const access = { id: random(16), csrf: random(24), expires: Math.min(now + TTL, Number(env.EXPIRES_AT)) };
      return response('', 303, { location: '/signup' }, [cookie('access', await seal(access, 'access', env, origin))]);
    }
    const access = await unseal(cookies.get('__Host-access'), 'access', env, origin, now);
    if (!access || !/^[a-f0-9]{48}$/.test(access.csrf)) return response('Not found', 404);
    const path = location.pathname;
    const account = await unseal(cookies.get('__Host-account'), 'account', env, origin, now);
    if (request.method === 'GET') {
      if (path === '/fixture.css') return response(env.FIXTURE_CSS, 200, { 'content-type': 'text/css; charset=utf-8' });
      if (path === '/' || path === '/signup' || path === '/login') return response(page(path === '/login' ? 'ログイン' : '新規登録', form(path === '/login' ? path : '/signup', access)));
      if (path === '/frame') return response(page('同一originフレーム検証', '<iframe title="登録フォーム" src="/signup" width="320" height="480"></iframe>'));
      if (path === '/welcome') {
        const auth = await unseal(cookies.get('__Host-auth'), 'auth', env, origin, now);
        if (!account || !auth || auth.accountId !== account.id || account.accessId !== access.id) return response('', 303, { location: '/login' });
        return response(page('認証成功', '<p>検証用資格情報の照合に成功しました。保存・再入力した管理アプリは別途記録してください。</p><form method="post" action="/logout">' + csrfInput(access) + button('ログアウト') + '</form>'));
      }
      return response('Not found', 404);
    }
    if (request.method !== 'POST') return response('Method not allowed', 405, { allow: 'GET, POST' });
    if (!['/signup', '/login', '/logout'].includes(path)) return response('Not found', 404);
    if (request.headers.get('origin') !== origin) return response('Forbidden', 403);
    if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(request.headers.get('content-type') || '')) return response('Unsupported media type', 415);
    let fields;
    try { fields = await readBody(request); }
    catch (error) { return response('Invalid request', error.message === 'too-large' ? 413 : 400); }
    if (!same(fields.get('csrf'), access.csrf)) return response('Forbidden', 403);
    if (path === '/logout') return response('', 303, { location: '/login' }, [cookie('auth', '', 0)]);
    const username = fields.get('username');
    const password = fields.get('password');
    if (!/^[a-z0-9._-]{3,32}$/.test(username || '') || typeof password !== 'string' || password.length > 128) return response('Invalid credentials', 400);
    if (path === '/signup') {
      if (fields.get('synthetic') !== 'yes' || password.length < 20 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) ||
        !/[0-9]/.test(password) || !/[^a-zA-Z0-9]/.test(password) || !same(password, fields.get('password_confirm'))) return response('Synthetic strong credentials required', 400);
      const salt = random(16);
      const created = { id: random(16), accessId: access.id, username, salt, hash: await hashPassword(password, salt), expires: access.expires };
      return response('', 303, { location: '/login?registered=1' }, [cookie('account', await seal(created, 'account', env, origin)), cookie('auth', '', 0)]);
    }
    if (!account || account.accessId !== access.id || !same(username, account.username) || !same(await hashPassword(password, account.salt), account.hash)) return response('Invalid credentials', 401);
    const auth = { accountId: account.id, expires: account.expires };
    return response('', 303, { location: '/welcome' }, [cookie('auth', await seal(auth, 'auth', env, origin))]);
  } catch { return response('Unavailable', 503); }
}

export default { fetch: (request, env) => handleRequest(request, env) };
