import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createProbeServer } from '../probe/server.js';

test('native form navigation retains a same-origin Origin without leaking cross-site referrers', async (context) => {
  const server = createProbeServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  context.after(() => new Promise(resolve => server.close(resolve)));
  const authority = `127.0.0.1:${server.address().port}`;
  const response = await fetch(`http://${authority}/signup`);
  assert.equal(response.headers.get('referrer-policy'), 'same-origin');
  await response.arrayBuffer();
  const rejected = await new Promise((resolve, reject) => {
    const request = http.request({
      hostname: '127.0.0.1', port: server.address().port, path: '/signup', method: 'POST',
      headers: { host: authority, origin: 'null', 'sec-fetch-site': 'same-origin',
        'content-type': 'application/x-www-form-urlencoded' },
    }, result => {
      result.resume();
      result.on('end', () => resolve(result.statusCode));
    });
    request.on('error', reject);
    request.end('username=origin-test&password=Synthetic-9!&password_confirm=Synthetic-9!');
  });
  assert.equal(rejected, 403);
});

test('the production location profile module enforces public HTTPS eligibility directly', async () => {
  const productionProfile = await import('../release/location-profile.js');
  assert.deepEqual(productionProfile.PROFILE, { kind: 'permission-scoped-https' });
  assert.equal(productionProfile.normalizeSiteOrigin('https://EXAMPLE.org:443/path?query#fragment'), 'https://example.org');
  assert.equal(productionProfile.normalizeSiteOrigin('https://example.org:8443'), 'https://example.org:8443');
  assert.equal(productionProfile.normalizeSiteOrigin('https://sub.example.org'), 'https://sub.example.org');
  for (const url of ['http://example.org', 'http://localhost:8769', 'https://localhost', 'https://printer.local', 'https://127.0.0.1',
    'https://192.168.1.1', 'https://[::1]', 'https://example.org.', 'https://u@example.org', 'https://*.example.org', 'file:///tmp/test', null]) {
    assert.throws(() => productionProfile.normalizeSiteOrigin(url), undefined, String(url));
  }
  assert.throws(() => productionProfile.normalizeSiteOrigin('https://example.org', { kind: 'debug-local' }));
  assert.equal(productionProfile.isProfileLocation(new URL('https://example.org:8443/signup')), true);
  for (const href of ['http://example.org', 'https://localhost', 'https://192.168.1.1', 'about:blank']) {
    assert.equal(productionProfile.isProfileLocation(new URL(href)), false, href);
  }
  assert.equal(productionProfile.isProfileLocation(null), false);
});
