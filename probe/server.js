import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MAX_BODY = 8192;
const TTL_MS = 30 * 60_000;
const COOKIE = 'fx_session';
const FIELDS = {
  signup: ['username', 'password', 'password_confirm', 'family_name', 'given_name', 'family_kana', 'given_kana',
    'postal_code', 'prefecture', 'city', 'town', 'address2', 'tel'],
  login: ['username', 'password'],
};
const REQUIRED = { signup: ['username', 'password', 'password_confirm'], login: ['username', 'password'] };
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const MAX_CONCURRENT_SCRYPT = 4;
const FIXTURE_CSS = fs.readFileSync(new URL('./fixture.css', import.meta.url), 'utf8');
const PREFECTURES = ['北海道', '青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県', '茨城県', '栃木県', '群馬県', '埼玉県', '千葉県', '東京都', '神奈川県',
  '新潟県', '富山県', '石川県', '福井県', '山梨県', '長野県', '岐阜県', '静岡県', '愛知県', '三重県', '滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県',
  '鳥取県', '島根県', '岡山県', '広島県', '山口県', '徳島県', '香川県', '愛媛県', '高知県', '福岡県', '佐賀県', '長崎県', '熊本県', '大分県', '宮崎県', '鹿児島県', '沖縄県'];

const scrypt = (password, salt) => new Promise((resolve, reject) => crypto.scrypt(password, salt, 32, SCRYPT, (error, key) => (error ? reject(error) : resolve(key))));
const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

function page(title, body, script) {
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title><link rel="stylesheet" href="/fixture.css"></head><body><main>
<header><h1>${escapeHtml(title)}</h1><p class="subtitle">ローカル検証用フィクスチャ (合成データのみ)。</p></header>
${body}</main>${script ? `<script src="${script}"></script>` : ''}</body></html>`;
}
const input = (id, label, extra = '') => `<div class="field"><label for="${id}">${label}</label><input id="${id}" name="${id}" ${extra}></div>`;
const select = (id, label, extra, options) => `<div class="field"><label for="${id}">${label}</label><select id="${id}" name="${id}" ${extra}><option value="">選択してください</option>${options.map((option) => `<option value="${option}">${option}</option>`).join('')}</select></div>`;
const NAME_FIELDS = `<div class="field-grid">${input('family_name', '姓')}${input('given_name', '名')}${input('family_kana', 'セイ')}${input('given_kana', 'メイ')}</div>`;
const RESIDENCE_FIELDS = `<div class="field-grid">${input('postal_code', '郵便番号', 'autocomplete="postal-code" inputmode="numeric"')}
${select('prefecture', '都道府県', 'autocomplete="address-level1"', PREFECTURES)}
${input('city', '市区町村', 'autocomplete="address-level2"')}
${input('town', '町域', 'autocomplete="address-line1"')}
${input('address2', '番地・建物名', 'autocomplete="address-line2"')}
${input('tel', '電話番号', 'type="tel" autocomplete="tel"')}</div>`;
const ACCOUNT_FIELDS = `<div class="field-grid">${input('username', 'ユーザー名', 'autocomplete="username"')}
${input('password', 'パスワード', 'type="password" autocomplete="new-password"')}
${input('password_confirm', 'パスワード(確認)', 'type="password" autocomplete="new-password"')}</div>`;

const MESSAGES = {
  exists: 'そのユーザー名は使用済みです', mismatch: 'パスワードが一致しません', password: 'パスワードは8〜128文字にしてください',
  username: 'ユーザー名は英小文字・数字・._- の3〜32文字にしてください', full: 'フィクスチャのアカウント上限です', invalid: 'ユーザー名またはパスワードが違います',
  busy: '混み合っています。再試行してください',
};
const note = (query) => (MESSAGES[query.get('e')] ? `<p role="alert">${MESSAGES[query.get('e')]}</p>` : query.get('registered') ? '<p>フィクスチャに登録しました。ログインしてください。</p>' : '');

const PAGES = {
  '/': () => page('iFakerX フィクスチャ', `<ul><li><a href="/signup">登録 (単一ページ)</a></li><li><a href="/signup-dynamic">登録 (動的表示)</a></li>
<li><a href="/signup-multistep">登録 (複数ステップ)</a></li><li><a href="/login">ログイン</a></li></ul>`),
  '/signup': (query) => page('新規登録', `${note(query)}<form method="post" action="/signup" autocomplete="on">${NAME_FIELDS}${RESIDENCE_FIELDS}${ACCOUNT_FIELDS}<div class="actions"><button type="submit">登録</button></div></form>`),
  '/signup-dynamic': (query) => page('新規登録 (動的)', `${note(query)}<div class="actions"><button id="mount" type="button">フォームを表示</button></div><div id="slot"></div>`, '/fixture.js'),
  '/signup-multistep': (query) => page('新規登録 (複数ステップ)', `${note(query)}<form method="post" action="/signup" id="multistep">
<fieldset id="step1">${NAME_FIELDS}${RESIDENCE_FIELDS}<div class="actions"><button id="next" type="button">次へ</button></div></fieldset>
<fieldset id="step2" hidden>${ACCOUNT_FIELDS}<div class="actions"><button type="submit">登録</button></div></fieldset></form>`, '/fixture.js'),
  '/login': (query) => page('ログイン', `${note(query)}<form method="post" action="/login">
${input('username', 'ユーザー名', 'autocomplete="username"')}${input('password', 'パスワード', 'type="password" autocomplete="current-password"')}
<div class="actions"><button type="submit">ログイン</button></div></form>`),
};

const FIXTURE_JS = `(() => {
  const mountButton = document.getElementById('mount');
  if (mountButton) mountButton.addEventListener('click', () => {
    const form = document.createElement('form');
    form.method = 'post'; form.action = '/signup';
    const prefectures = ${JSON.stringify(PREFECTURES)};
    const grid = document.createElement('div'); grid.className = 'field-grid';
    const addField = (id, labelText, type, autocomplete) => {
      const wrapper = document.createElement('div'); wrapper.className = 'field';
      const label = document.createElement('label'); label.htmlFor = id; label.textContent = labelText;
      let field;
      if (type === 'select') {
        field = document.createElement('select');
        field.append(new Option('選択してください', ''));
        for (const prefecture of prefectures) field.append(new Option(prefecture, prefecture));
      } else {
        field = document.createElement('input'); if (type) field.type = type;
      }
      field.id = id; field.name = id; if (autocomplete) field.autocomplete = autocomplete;
      wrapper.append(label, field); grid.append(wrapper);
    };
    addField('family_name', '姓'); addField('given_name', '名'); addField('family_kana', 'セイ'); addField('given_kana', 'メイ');
    addField('postal_code', '郵便番号', '', 'postal-code'); addField('prefecture', '都道府県', 'select', 'address-level1');
    addField('city', '市区町村', '', 'address-level2'); addField('town', '町域', '', 'address-line1');
    addField('address2', '番地・建物名', '', 'address-line2'); addField('tel', '電話番号', 'tel', 'tel');
    addField('username', 'ユーザー名', '', 'username');
    addField('password', 'パスワード', 'password', 'new-password'); addField('password_confirm', 'パスワード(確認)', 'password', 'new-password');
    const actions = document.createElement('div'); actions.className = 'actions';
    const submitButton = document.createElement('button'); submitButton.type = 'submit'; submitButton.textContent = '登録'; actions.append(submitButton);
    form.append(grid, actions);
    document.getElementById('slot').replaceChildren(form);
    mountButton.disabled = true;
  });
  const nextButton = document.getElementById('next');
  if (nextButton) nextButton.addEventListener('click', () => {
    document.getElementById('step1').hidden = true;
    document.getElementById('step2').hidden = false;
  });
})();
`;

function parseForm(raw, kind) {
  const allowed = FIELDS[kind];
  const fields = Object.create(null);
  if (raw.length === 0) return kind === 'logout' ? fields : null;
  for (const pair of raw.split('&')) {
    const separatorIndex = pair.indexOf('=');
    if (separatorIndex < 1) return null;
    let key; let value;
    try {
      key = decodeURIComponent(pair.slice(0, separatorIndex).replace(/\+/g, ' '));
      value = decodeURIComponent(pair.slice(separatorIndex + 1).replace(/\+/g, ' '));
    } catch { return null; }
    if (!allowed.includes(key) || key in fields) return null;
    fields[key] = value;
  }
  return REQUIRED[kind].every((key) => key in fields) ? fields : null;
}

export function createProbeServer({ now = Date.now, maxAccounts = 50, maxSessions = 200 } = {}) {
  const accounts = new Map();
  const sessions = new Map();
  let active = 0;
  let boundPort = null;
  const dummySalt = crypto.randomBytes(16);

  const sweep = () => {
    const currentTime = now();
    for (const [username, account] of accounts) if (account.expires <= currentTime) accounts.delete(username);
    for (const [token, session] of sessions) if (session.expires <= currentTime) sessions.delete(token);
  };

  const send = (res, status, headers = {}, body = '') => {
    res.writeHead(status, {
      'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin',
      'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      ...headers,
    });
    res.end(body);
  };
  const html = (res, status, body) => send(res, status, { 'content-type': 'text/html; charset=utf-8' }, body);
  const redirect = (res, location, headers = {}) => send(res, 303, { location, ...headers });
  const fail = (res, status) => send(res, status, { 'content-type': 'text/plain; charset=utf-8' }, String(status));

  const hostOk = (req) => {
    const port = boundPort ?? server.address()?.port;
    const host = String(req.headers.host || '').toLowerCase();
    return host === `localhost:${port}` || host === `127.0.0.1:${port}`;
  };
  const originOk = (req) => {
    const origin = req.headers.origin;
    if (origin !== undefined) {
      const port = server.address()?.port;
      return origin.toLowerCase() === `http://${String(req.headers.host).toLowerCase()}` && hostOk(req) && port !== undefined;
    }
    return req.headers['sec-fetch-site'] === 'same-origin';
  };

  const sessionOf = (req) => {
    const match = /(?:^|;\s*)fx_session=([A-Za-z0-9_-]{43})(?:;|$)/.exec(req.headers.cookie || '');
    const session = match && sessions.get(match[1]);
    return session && session.expires > now() ? { token: match[1], ...session } : null;
  };
  const cookieHeader = (value, maxAge) => `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;

  function readBody(req) {
    return new Promise((resolve) => {
      const declared = req.headers['content-length'];
      if (declared !== undefined && (!/^\d+$/.test(declared) || Number(declared) > MAX_BODY)) return resolve({ error: 413 });
      const chunks = []; let size = 0; let done = false;
      req.on('data', (chunk) => {
        if (done) return;
        size += chunk.length;
        if (size > MAX_BODY) { done = true; chunks.length = 0; resolve({ error: 413 }); req.resume(); return; }
        chunks.push(chunk);
      });
      req.on('end', () => { if (!done) { done = true; resolve({ raw: Buffer.concat(chunks).toString('latin1') }); } });
      req.on('error', () => { if (!done) { done = true; resolve({ error: 400 }); } });
    });
  }

  async function signup(res, fields) {
    const { username, password, password_confirm: confirm } = fields;
    if (!/^[a-z0-9._-]{3,32}$/.test(username)) return redirect(res, '/signup?e=username');
    if (password.length < 8 || password.length > 128) return redirect(res, '/signup?e=password');
    if (password !== confirm) return redirect(res, '/signup?e=mismatch');
    sweep();
    if (accounts.has(username)) return redirect(res, '/signup?e=exists');
    if (accounts.size >= maxAccounts) return redirect(res, '/signup?e=full');
    if (active >= MAX_CONCURRENT_SCRYPT) return redirect(res, '/signup?e=busy');
    active++;
    try {
      const salt = crypto.randomBytes(16);
      const hash = await scrypt(password, salt);
      if (accounts.has(username) || accounts.size >= maxAccounts) return redirect(res, '/signup?e=exists');
      accounts.set(username, { salt, hash, expires: now() + TTL_MS });
    } finally { active--; }
    return redirect(res, '/login?registered=1');
  }

  async function login(res, fields) {
    sweep();
    if (active >= MAX_CONCURRENT_SCRYPT) return redirect(res, '/login?e=busy');
    const account = accounts.get(fields.username);
    active++;
    let ok = false;
    try {
      const hash = await scrypt(fields.password.length > 128 ? '' : fields.password, account ? account.salt : dummySalt);
      ok = crypto.timingSafeEqual(hash, account ? account.hash : Buffer.alloc(32)) && !!account && fields.password.length <= 128;
    } finally { active--; }
    if (!ok || sessions.size >= maxSessions) return redirect(res, '/login?e=invalid');
    const token = crypto.randomBytes(32).toString('base64url');
    sessions.set(token, { username: fields.username, expires: now() + TTL_MS });
    return redirect(res, '/welcome', { 'set-cookie': cookieHeader(token, TTL_MS / 1000) });
  }

  async function handle(req, res) {
    if (!hostOk(req)) return fail(res, 400);
    const url = new URL(req.url, 'http://x');
    const path = url.pathname;
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (path === '/fixture.css') return send(res, 200, { 'content-type': 'text/css; charset=utf-8' }, FIXTURE_CSS);
      if (path === '/fixture.js') return send(res, 200, { 'content-type': 'text/javascript; charset=utf-8' }, FIXTURE_JS);
      if (path === '/welcome') {
        sweep();
        if (!sessionOf(req)) return redirect(res, '/login');
        return html(res, 200, page('ようこそ', `<p>フィクスチャ認証に成功しました (このローカルサーバーのセッションのみ)。</p>
<p>パスワードマネージャの保存・自動入力の成否とは無関係です。マネージャの動作は別途目視で記録します。</p>
<form method="post" action="/logout"><button type="submit">ログアウト</button></form>`));
      }
      const renderPage = PAGES[path];
      return renderPage ? html(res, 200, renderPage(url.searchParams)) : fail(res, 404);
    }
    if (req.method !== 'POST') return fail(res, 405);
    if (path !== '/signup' && path !== '/login' && path !== '/logout') return fail(res, 404);
    if (!originOk(req)) return fail(res, 403);
    if (!/^application\/x-www-form-urlencoded\s*(;|$)/i.test(req.headers['content-type'] || '')) return fail(res, 415);
    const body = await readBody(req);
    if (body.error) return fail(res, body.error);
    if (path === '/logout') {
      const session = sessionOf(req);
      if (session) sessions.delete(session.token);
      return redirect(res, '/login', { 'set-cookie': cookieHeader('', 0) });
    }
    const fields = parseForm(body.raw, path.slice(1));
    if (!fields) return fail(res, 400);
    return path === '/signup' ? signup(res, fields) : login(res, fields);
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch(() => { if (!res.headersSent) fail(res, 500); else res.end(); });
  });
  server.requestTimeout = 10_000;
  server.headersTimeout = 5_000;
  server.maxHeadersCount = 50;
  server.on('listening', () => { boundPort = server.address().port; });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 8769);
  createProbeServer().listen(port, '127.0.0.1', () => {
    process.stdout.write(`probe fixture listening on http://127.0.0.1:${port}/ (synthetic accounts, in memory, 30 min expiry)\n`);
  });
}
