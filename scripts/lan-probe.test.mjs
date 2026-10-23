import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createGateHandler, validateLanAddress } from './lan-probe.mjs';

test('LAN mode refuses wildcard, public and unassigned addresses', () => {
  assert.equal(validateLanAddress('192.168.1.115', ['192.168.1.115']), '192.168.1.115');
  for (const address of ['0.0.0.0', '127.0.0.1', '8.8.8.8', '169.254.1.1', '192.168.1.116', '192.168.001.115']) {
    assert.throws(() => validateLanAddress(address, ['192.168.1.115']));
  }
});

function request(port, path, headers = {}, method = 'GET') {
  return new Promise((resolve, reject) => {
    const outgoing = http.request({ hostname: '127.0.0.1', port, path, method, headers }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString() }));
    });
    outgoing.on('error', reject);
    outgoing.end();
  });
}

test('LAN gate requires exact host, entry token and same-origin POST', async context => {
  let forwarded = 0;
  const upstream = http.createServer((incoming, response) => {
    forwarded += 1;
    assert.equal(incoming.headers.host, `127.0.0.1:${upstream.address().port}`);
    if (incoming.method === 'POST') assert.equal(incoming.headers.origin, `http://127.0.0.1:${upstream.address().port}`);
    response.setHeader('Referrer-Policy', 'same-origin');
    response.end('fixture only');
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  context.after(() => upstream.close());
  const server = http.createServer(createGateHandler({
    authority: '192.168.1.115:8770', upstreamPort: upstream.address().port,
    token: 'test-entry-token', expiresAt: Date.now() + 60000,
  }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => server.close());
  const port = server.address().port;
  const headers = { host: '192.168.1.115:8770' };
  assert.equal((await request(port, '/', headers)).status, 403);
  assert.equal((await request(port, '/enter/test-entry-token', { host: '192.168.1.115.evil:8770' })).status, 403);
  const entry = await request(port, '/enter/test-entry-token', headers);
  assert.equal(entry.status, 303);
  assert.equal(entry.headers.location, '/');
  assert.match(entry.headers['set-cookie'][0], /HttpOnly; SameSite=Strict/);
  const cookie = entry.headers['set-cookie'][0].split(';')[0];
  const document = await request(port, '/', { ...headers, cookie });
  assert.equal(document.body, 'fixture only');
  assert.equal(document.headers['referrer-policy'], 'same-origin');
  assert.equal((await request(port, '/login', { ...headers, cookie, origin: 'http://evil.example' }, 'POST')).status, 403);
  assert.equal((await request(port, '/login', { ...headers, cookie }, 'POST')).status, 403);
  assert.equal((await request(port, '/login', { ...headers, cookie, origin: 'http://192.168.1.115:8770' }, 'POST')).status, 200);
  assert.equal(forwarded, 2);
});

test('expired LAN gate no longer accepts its entry URL', async context => {
  const server = http.createServer(createGateHandler({
    authority: '192.168.1.115:8770', upstreamPort: 8769,
    token: 'expired', expiresAt: Date.now() - 1,
  }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => server.close());
  assert.equal((await request(server.address().port, '/enter/expired', { host: '192.168.1.115:8770' })).status, 410);
});
