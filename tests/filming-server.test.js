import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

test('filming server exposes only its static assets and refuses submitted data', async context => {
  const { createFilmingServer } = await import('../probe/filming-server.js');
  const server = createFilmingServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  context.after(() => new Promise(resolve => server.close(resolve)));
  const request = (path, method = 'GET') => new Promise((resolve, reject) => {
    const connection = http.request({ host: '127.0.0.1', port: server.address().port, path, method }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, body, headers: response.headers }));
    });
    connection.on('error', reject);
    connection.end(method === 'POST' ? 'name=synthetic' : undefined);
  });
  const index = await request('/');
  assert.equal(index.status, 200);
  assert.match(index.body, /yohaku/);
  assert.match(index.headers['content-security-policy'], /form-action 'none'/);
  assert.equal(index.headers['cache-control'], 'no-store');
  assert.equal(index.headers['x-content-type-options'], 'nosniff');
  assert.equal(index.headers['referrer-policy'], 'no-referrer');
  assert.equal(index.headers['content-type'], 'text/html; charset=utf-8');
  assert.equal((await request('/index.html')).status, 200);
  assert.equal((await request('/style.css')).status, 200);
  assert.equal((await request('/demo.js')).status, 200);
  assert.equal((await request('/', 'HEAD')).body, '');
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'TRACE']) assert.equal((await request('/', method)).status, 405, method);
  for (const path of ['/?name=synthetic', '/?name', '/?','/../package.json', '/%2e%2e/package.json', '/extension/src/analyzer.ts', '/missing']) {
    assert.equal((await request(path)).status, 404, path);
  }
});

test('filming preview can bind only to loopback or the Tailscale IPv4 range', async () => {
  const { isAllowedFilmingHost } = await import('../probe/filming-server.js');
  for (const host of ['127.0.0.1', '100.64.0.0', '100.119.207.36', '100.127.255.255']) assert.equal(isAllowedFilmingHost(host), true, host);
  for (const host of ['0.0.0.0', 'localhost', '::', '::1', '192.168.1.1', '100.63.255.255', '100.128.0.0', '100.64.0.256', '100.64.1', 'example.com', '100.064.0.1', '0x64.64.0.1', '1e2.64.0.1', '100.64..1']) assert.equal(isAllowedFilmingHost(host), false, host);
});
