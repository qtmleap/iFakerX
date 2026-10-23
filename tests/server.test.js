import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createProbeServer } from '../probe/server.js';

const PASSWORD = 'Correct-Horse-Battery-9!';
const encode = (fields) => Object.entries(fields).map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&');

const openServers = new Set();
after(async () => {
  for (const server of openServers) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

async function start(options = {}) {
  const server = createProbeServer(options);
  openServers.add(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  function req(path, { method = 'GET', headers = {}, body, origin = base, host } = {}) {
    return new Promise((resolve, reject) => {
      const requestHeaders = { host: host ?? `127.0.0.1:${port}`, ...headers };
      if (method === 'POST') {
        if (origin !== null && !('origin' in requestHeaders)) requestHeaders.origin = origin;
        if (!('content-type' in requestHeaders)) requestHeaders['content-type'] = 'application/x-www-form-urlencoded';
      }
      const clientRequest = http.request({ host: '127.0.0.1', port, path, method, headers: requestHeaders, setHost: false }, (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') }));
      });
      clientRequest.on('error', reject);
      clientRequest.end(body);
    });
  }
  const signup = (username, password = PASSWORD, extra = {}) => req('/signup', { method: 'POST', body: encode({ username, password, password_confirm: password, ...extra }) });
  const login = (username, password) => req('/login', { method: 'POST', body: encode({ username, password }) });
  return { server, port, base, req, signup, login, close: () => new Promise((resolve) => { openServers.delete(server); server.close(resolve); }) };
}
const cookieOf = (response) => response.headers['set-cookie']?.[0]?.split(';')[0];

test('binds to 127.0.0.1 only', async () => {
  const server = await start();
  assert.equal(server.server.address().address, '127.0.0.1');
  await server.close();
});

test('fixture pages render, safe headers, login empty & annotated, no inline script', async () => {
  const server = await start();
  for (const pagePath of ['/', '/signup', '/signup-dynamic', '/signup-multistep', '/login']) {
    const response = await server.req(pagePath);
    assert.equal(response.status, 200, pagePath);
    assert.match(response.headers['content-security-policy'], /script-src 'self'/);
    assert.match(response.headers['cache-control'], /no-store/);
    assert.doesNotMatch(response.body, /<script(?![^>]*\bsrc=)/);
    assert.doesNotMatch(response.body, /<input[^>]*\svalue=/);
  }
  const loginBody = (await server.req('/login')).body;
  assert.match(loginBody, /autocomplete="current-password"/);
  assert.doesNotMatch(loginBody, /new-password/);
  const signupBody = (await server.req('/signup')).body;
  assert.match(signupBody, /autocomplete="new-password"/);
  assert.doesNotMatch(signupBody, /current-password/);
  assert.equal((await server.req('/fixture.js')).status, 200);
  for (const signupPath of ['/signup', '/signup-multistep']) {
    const body = (await server.req(signupPath)).body;
    for (const field of ['postal_code', 'prefecture', 'city', 'town', 'address2', 'tel']) assert.match(body, new RegExp(`name="${field}"`), `${signupPath} ${field}`);
    assert.match(body, /<select id="prefecture"/);
    assert.match(body, /<main>/);
    assert.match(body, /class="field-grid"/);
  }
  const loginFields = (await server.req('/login')).body;
  for (const field of ['postal_code', 'prefecture', 'tel']) assert.doesNotMatch(loginFields, new RegExp(`name="${field}"`));
  const dynamicScript = (await server.req('/fixture.js')).body;
  for (const field of ['postal_code', 'prefecture', 'city', 'town', 'address2', 'tel']) assert.match(dynamicScript, new RegExp(`'${field}'`));
  assert.match(dynamicScript, /createElement\('select'\)/);
  assert.equal((await server.req('/nope')).status, 404);
  await server.close();
});

test('signup -> login -> welcome -> logout over real HTTP', async () => {
  const server = await start();
  let response = await server.signup('taro-abc123', PASSWORD, { family_name: '山田' });
  assert.equal(response.status, 303);
  assert.equal(response.headers.location, '/login?registered=1');
  assert.equal(response.headers['set-cookie'], undefined);

  response = await server.login('taro-abc123', PASSWORD);
  assert.equal(response.status, 303);
  assert.equal(response.headers.location, '/welcome');
  const setCookie = response.headers['set-cookie'][0];
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  assert.match(setCookie, /Max-Age=1800/);
  const cookie = cookieOf(response);
  assert.match(cookie, /=[A-Za-z0-9_-]{40,}$/);

  response = await server.req('/welcome', { headers: { cookie } });
  assert.equal(response.status, 200);
  assert.ok(!response.body.includes(PASSWORD));
  assert.match(response.body, /フィクスチャ/);

  response = await server.req('/welcome');
  assert.equal(response.status, 303);

  response = await server.req('/logout', { method: 'POST', headers: { cookie }, body: '' });
  assert.equal(response.status, 303);
  assert.match(response.headers['set-cookie'][0], /Max-Age=0/);
  response = await server.req('/welcome', { headers: { cookie } });
  assert.equal(response.status, 303);
  await server.close();
});

test('session tokens are random per login', async () => {
  const server = await start();
  await server.signup('user-one', PASSWORD);
  const firstCookie = cookieOf(await server.login('user-one', PASSWORD));
  const secondCookie = cookieOf(await server.login('user-one', PASSWORD));
  assert.notEqual(firstCookie, secondCookie);
  await server.close();
});

test('wrong password / unknown user: same generic failure, no cookie, no echo', async () => {
  const server = await start();
  await server.signup('user-two', PASSWORD);
  const bad = 'Wrong-Password-1!';
  const wrongPasswordResponse = await server.login('user-two', bad);
  const unknownUserResponse = await server.login('nobody', bad);
  for (const response of [wrongPasswordResponse, unknownUserResponse]) {
    assert.equal(response.status, 303);
    assert.equal(response.headers.location, '/login?e=invalid');
    assert.equal(response.headers['set-cookie'], undefined);
    assert.ok(!JSON.stringify(response).includes(bad));
    assert.equal(response.body, '');
  }
  await server.close();
});

test('signup validation: duplicate, mismatch, short password, bad username', async () => {
  const server = await start();
  await server.signup('dup-user', PASSWORD);
  assert.equal((await server.signup('dup-user', PASSWORD)).headers.location, '/signup?e=exists');
  const mismatchResponse = await server.req('/signup', { method: 'POST', body: encode({ username: 'mm-user', password: PASSWORD, password_confirm: PASSWORD + 'x' }) });
  assert.equal(mismatchResponse.headers.location, '/signup?e=mismatch');
  assert.equal((await server.signup('short-user', 'abc')).headers.location, '/signup?e=password');
  assert.equal((await server.signup('Bad User!', PASSWORD)).headers.location, '/signup?e=username');
  await server.close();
});

test('malformed bodies are rejected without echo', async () => {
  const server = await start();
  const cases = {
    dupParam: `username=a-user&username=b-user&password=${PASSWORD}&password_confirm=${PASSWORD}`,
    badPercent: `username=a-user&password=%zz${PASSWORD}&password_confirm=x`,
    unknownKey: `username=a-user&password=${PASSWORD}&password_confirm=${PASSWORD}&admin=1`,
    missing: `username=a-user`,
    noEquals: `username`,
    emptyKey: `=1&username=a-user`,
  };
  for (const [name, body] of Object.entries(cases)) {
    const response = await server.req('/signup', { method: 'POST', body });
    assert.equal(response.status, 400, name);
    assert.ok(!(response.body + JSON.stringify(response.headers)).includes(PASSWORD), name);
    assert.ok(!(response.body + JSON.stringify(response.headers)).includes('a-user'), name);
  }
  const jsonResponse = await server.req('/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(jsonResponse.status, 415);
  const putResponse = await server.req('/signup', { method: 'PUT', body: '' });
  assert.equal(putResponse.status, 405);
  await server.close();
});

test('body size cap: 8192 allowed by size gate, 8193 rejected (declared and streamed)', async () => {
  const server = await start();
  const withinCapResponse = await server.req('/login', { method: 'POST', body: 'username=a&password=' + 'x'.repeat(8192 - 20) });
  assert.notEqual(withinCapResponse.status, 413);
  const oversizedResponse = await server.req('/login', { method: 'POST', body: 'username=a&password=' + 'x'.repeat(8193) });
  assert.equal(oversizedResponse.status, 413);
  const chunked = await new Promise((resolve) => {
    const clientRequest = http.request({ host: '127.0.0.1', port: server.port, path: '/login', method: 'POST', setHost: false,
      headers: { host: `127.0.0.1:${server.port}`, origin: server.base, 'content-type': 'application/x-www-form-urlencoded', 'transfer-encoding': 'chunked' } },
    (chunkedResponse) => { chunkedResponse.resume(); resolve(chunkedResponse.statusCode); });
    clientRequest.on('error', () => resolve('closed'));
    clientRequest.write('a=' + 'x'.repeat(5000)); clientRequest.end('x'.repeat(5000));
  });
  assert.ok(chunked === 413 || chunked === 'closed', String(chunked));
  await server.close();
});

test('Host validation (DNS rebinding) on GET and POST', async () => {
  const server = await start();
  assert.equal((await server.req('/login', { host: 'evil.com' })).status, 400);
  assert.equal((await server.req('/login', { host: 'localhost' })).status, 400);
  assert.equal((await server.req('/login', { host: `localhost:${server.port + 1}` })).status, 400);
  assert.equal((await server.req('/login', { host: `127.0.0.1.evil.com:${server.port}` })).status, 400);
  assert.equal((await server.req('/login', { host: `localhost:${server.port}` })).status, 200);
  assert.equal((await server.req('/login', { host: `LOCALHOST:${server.port}` })).status, 200);
  await server.close();
});

test('Origin / Sec-Fetch validation on POST', async () => {
  const server = await start();
  const body = encode({ username: 'o-user', password: PASSWORD, password_confirm: PASSWORD });
  const postSignup = (overrides) => server.req('/signup', { method: 'POST', body, ...overrides });
  assert.equal((await postSignup({ origin: 'http://evil.com' })).status, 403);
  assert.equal((await postSignup({ origin: 'null' })).status, 403);
  assert.equal((await postSignup({ origin: `http://127.0.0.1:${server.port + 1}` })).status, 403);
  assert.equal((await postSignup({ origin: `https://127.0.0.1:${server.port}` })).status, 403);
  assert.equal((await postSignup({ origin: null })).status, 403);
  assert.equal((await postSignup({ origin: null, headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.equal((await postSignup({ origin: null, headers: { 'sec-fetch-site': 'same-site' } })).status, 403);
  assert.equal((await postSignup({ origin: `http://localhost:${server.port}`, host: `localhost:${server.port}` })).status, 303);
  assert.equal((await server.req('/logout', { method: 'POST', origin: 'http://evil.com', body: '' })).status, 403);
  assert.equal((await postSignup({})).headers.location, '/signup?e=exists');
  await server.close();
});

test('Sec-Fetch-Site same-origin permits absent Origin', async () => {
  const server = await start();
  const response = await server.req('/signup', { method: 'POST', origin: null, headers: { 'sec-fetch-site': 'same-origin' },
    body: encode({ username: 'sf-user', password: PASSWORD, password_confirm: PASSWORD }) });
  assert.equal(response.status, 303);
  await server.close();
});

test('accounts and sessions expire after 30 minutes', async () => {
  let currentTime = 1_000_000;
  const server = await start({ now: () => currentTime });
  await server.signup('ttl-user', PASSWORD);
  currentTime += 29 * 60_000;
  const cookie = cookieOf(await server.login('ttl-user', PASSWORD));
  assert.ok(cookie);
  currentTime += 29 * 60_000;
  assert.equal((await server.req('/welcome', { headers: { cookie } })).status, 200);
  assert.equal((await server.login('ttl-user', PASSWORD)).headers.location, '/login?e=invalid');
  currentTime += 60_000 + 1;
  assert.equal((await server.req('/welcome', { headers: { cookie } })).status, 303);
  await server.signup('ttl-two', PASSWORD);
  currentTime += 30 * 60_000 + 1;
  assert.equal((await server.login('ttl-two', PASSWORD)).headers.location, '/login?e=invalid');
  await server.close();
});

test('account limit', async () => {
  const server = await start({ maxAccounts: 2 });
  await server.signup('lim-a', PASSWORD); await server.signup('lim-b', PASSWORD);
  assert.equal((await server.signup('lim-c', PASSWORD)).headers.location, '/signup?e=full');
  await server.close();
});

test('welcome states fixture auth only, not manager evidence', async () => {
  const server = await start();
  await server.signup('w-user', PASSWORD);
  const cookie = cookieOf(await server.login('w-user', PASSWORD));
  const body = (await server.req('/welcome', { headers: { cookie } })).body;
  assert.match(body, /フィクスチャ認証/);
  assert.match(body, /パスワードマネージャ/);
  await server.close();
});

test('passwords are compared as exact bytes: no Unicode normalization', async () => {
  const server = await start();
  const asciiPassword = 'Abc123+&=#$?xyz';
  const fullwidthPassword = 'Ａbc123+&=#$?xyz';
  const unicodePassword = 'Pässwörd-日本語-ｱｲｳ-9!';
  await server.signup('ascii-user', asciiPassword);
  await server.signup('unicode-user', unicodePassword);
  assert.equal((await server.login('ascii-user', asciiPassword)).headers.location, '/welcome');
  assert.equal((await server.login('unicode-user', unicodePassword)).headers.location, '/welcome');
  assert.equal((await server.login('ascii-user', fullwidthPassword)).headers.location, '/login?e=invalid');
  assert.equal((await server.login('unicode-user', unicodePassword.normalize('NFKC'))).headers.location, '/login?e=invalid');
  await server.close();
});

test('fixture.css is linked and served as text/css; CSP allows only same-origin styles', async () => {
  const server = await start();
  for (const pagePath of ['/', '/signup', '/signup-dynamic', '/signup-multistep', '/login', '/welcome']) {
    const response = await server.req(pagePath);
    const policy = response.headers['content-security-policy'];
    assert.match(policy, /style-src 'self'/, pagePath);
    assert.doesNotMatch(policy, /unsafe-inline/, pagePath);
    assert.doesNotMatch(response.body, /<style|\sstyle=/, pagePath);
    if (response.status === 200) assert.match(response.body, /<link rel="stylesheet" href="\/fixture\.css">/, pagePath);
  }
  const css = await server.req('/fixture.css');
  assert.equal(css.status, 200);
  assert.match(css.headers['content-type'], /^text\/css/);
  assert.match(css.body, /\.field-grid/);
  await server.close();
});

test('optional Japanese residence fields are accepted but never persisted or echoed', async () => {
  const server = await start();
  const demographics = { family_name: '山田', given_name: '太郎', postal_code: '1000001', prefecture: '東京都', city: '千代田区', town: '千代田', address2: '秘密マンション101', tel: '000-0000-0000' };
  const registered = await server.signup('resident-1', PASSWORD, demographics);
  assert.equal(registered.status, 303);
  assert.equal(registered.headers.location, '/login?registered=1');
  const everything = [registered, await server.req(registered.headers.location), await server.login('resident-1', PASSWORD)];
  for (const response of everything) {
    const text = JSON.stringify(response.headers) + response.body;
    for (const value of ['山田', '太郎', '1000001', '東京都', '千代田', '秘密マンション101', '000-0000-0000']) assert.ok(!text.includes(value), value);
  }
  const plain = await server.signup('resident-2');
  assert.equal(plain.headers.location, '/login?registered=1');
  const duplicate = await server.signup('resident-3', PASSWORD, { unknown_field: 'x' });
  assert.equal(duplicate.status, 400);
  await server.close();
});
