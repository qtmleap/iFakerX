import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const worker = await import('../probe/https-worker.js').catch(() => ({}));
const origin = 'https://fixture.example';
const now = 1792128900000;
const environment = () => ({ COOKIE_KEY: 'ab'.repeat(32), ACCESS_TOKEN: 'cd'.repeat(24),
  EXPIRES_AT: String(now + 24 * 60 * 60_000), FIXTURE_CSS: fs.readFileSync(new URL('../probe/fixture.css', import.meta.url), 'utf8') });

function fixture() {
  const env = environment();
  const cookies = new Map();
  let csrf = '';
  async function request(path, { fields, headers = {}, time = now, method = fields ? 'POST' : 'GET', body } = {}) {
    const response = await worker.handleRequest(new Request(origin + path, { method,
      headers: { cookie: [...cookies].map(([name, value]) => name + '=' + value).join('; '),
        ...(method === 'POST' ? { origin, 'content-type': 'application/x-www-form-urlencoded' } : {}), ...headers },
      ...(method === 'POST' ? { body: body ?? new URLSearchParams({ csrf, ...fields }) } : {}) }), env, time);
    for (const header of response.headers.getSetCookie()) {
      const [name, value] = header.split(';')[0].split('=');
      if (header.includes('Max-Age=0')) cookies.delete(name); else cookies.set(name, value);
      assert.match(header, /Secure/);
      assert.match(header, /HttpOnly/);
      assert.match(header, /Path=\//);
      assert.match(header, /SameSite=Strict/);
      assert.doesNotMatch(header, /Domain=/i);
      assert.ok(header.length < 4096);
    }
    const text = await response.text();
    csrf = /name="csrf" value="([^"]+)"/.exec(text)?.[1] ?? csrf;
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('referrer-policy'), 'same-origin');
    return { response, text };
  }
  const enter = async () => { await request('/enter?token=' + env.ACCESS_TOKEN); return request('/signup'); };
  return { env, cookies, request, enter };
}

const account = { username: 'probe-fixture', password: 'Probe-Only!9wN4gU2xZ8', password_confirm: 'Probe-Only!9wN4gU2xZ8', synthetic: 'yes' };

test('HTTPS fixture rejects missing configuration and ungated requests uniformly', async () => {
  assert.equal(typeof worker.handleRequest, 'function');
  const page = fixture();
  for (const path of ['/signup', '/login', '/fixture.css', '/robots.txt', '/enter?token=wrong']) {
    const result = await page.request(path);
    assert.equal(result.response.status, 404);
    assert.equal(result.text, 'Not found');
  }
  assert.equal((await worker.handleRequest(new Request(origin), {})).status, 503);
  assert.equal((await page.request('/signup', { time: Number(page.env.EXPIRES_AT) })).response.status, 410);
});

test('registration and logout preserve only a sealed synthetic account, then empty login authenticates', async () => {
  const page = fixture();
  const signup = await page.enter();
  assert.match(signup.text, /autocomplete="new-password"/);
  assert.match(signup.text, /合成データ/);
  const result = await page.request('/signup', { fields: { ...account, family_name: 'DROPPED-NAME', tel: 'DROPPED-TEL' } });
  assert.equal(result.response.status, 303);
  assert.equal(result.response.headers.get('location'), '/login?registered=1');
  assert.equal(page.cookies.has('__Host-auth'), false);
  assert.equal([...page.cookies.values()].some(value => value.includes(account.password) || value.includes('DROPPED')), false);
  const login = await page.request('/login');
  assert.match(login.text, /autocomplete="current-password"/);
  assert.doesNotMatch(login.text, /value="probe-fixture"|DROPPED/);
  assert.equal((await page.request('/login', { fields: { username: account.username, password: 'wrong' } })).response.status, 401);
  assert.equal((await page.request('/login', { fields: account })).response.status, 303);
  assert.match((await page.request('/welcome')).text, /認証成功/);
  assert.equal((await page.request('/logout', { fields: {} })).response.status, 303);
  assert.equal(page.cookies.has('__Host-auth'), false);
  assert.equal(page.cookies.has('__Host-account'), true);
  assert.equal((await page.request('/welcome')).response.status, 303);
  assert.equal((await page.request('/login', { fields: account })).response.status, 303);
});

test('Origin, CSRF, content type, duplicate fields and streamed body size fail before credential processing', async () => {
  const page = fixture();
  await page.enter();
  for (const value of ['', 'null', 'http://fixture.example', 'https://other.example', origin + '/']) {
    assert.equal((await page.request('/signup', { fields: account, headers: { origin: value } })).response.status, 403);
  }
  assert.equal((await page.request('/signup', { fields: { ...account, csrf: 'wrong' } })).response.status, 403);
  assert.equal((await page.request('/signup', { fields: account, headers: { 'content-type': 'text/plain' } })).response.status, 415);
  assert.equal((await page.request('/signup', { body: 'username=one&username=two', method: 'POST' })).response.status, 400);
  assert.equal((await page.request('/signup', { body: 'x'.repeat(8193), method: 'POST' })).response.status, 413);
  assert.equal((await page.request('/signup', { fields: { ...account, password: 'x'.repeat(129) } })).response.status, 400);
});

test('expired, tampered, wrong-purpose and mismatched account/auth cookies never authenticate', async () => {
  const page = fixture();
  await page.enter();
  await page.request('/signup', { fields: account });
  await page.request('/login', { fields: account });
  const authentication = page.cookies.get('__Host-auth');
  page.cookies.set('__Host-auth', page.cookies.get('__Host-account'));
  assert.equal((await page.request('/welcome')).response.status, 303);
  page.cookies.set('__Host-auth', authentication.slice(0, -7) + 'invalid');
  assert.equal((await page.request('/welcome')).response.status, 303);
  page.cookies.set('__Host-auth', authentication);
  await page.request('/signup', { fields: { ...account, username: 'probe-second' } });
  page.cookies.set('__Host-auth', authentication);
  assert.equal((await page.request('/welcome')).response.status, 303);
  assert.equal((await page.request('/welcome', { time: now + 30 * 60_000 })).response.status, 404);
});

test('fixture has no external assets, inline scripts, credential echo or console output', async () => {
  const page = fixture();
  const signup = await page.enter();
  assert.doesNotMatch(signup.text, /<script|https?:\/\/|<input[^>]*type="password"[^>]*value=/);
  const source = fs.readFileSync(new URL('../probe/https-worker.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /console\.|fetch\(|localStorage|sessionStorage/);
  assert.match(signup.response.headers.get('content-security-policy'), /frame-ancestors 'self'/);
  assert.equal((await page.request('/frame')).response.status, 200);
});
