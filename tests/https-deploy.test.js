import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const module = await import('../scripts/deploy-https-fixture.mjs').catch(() => ({}));

test('fixture deployment writes only a fresh isolated worker and private local entry file', async context => {
  assert.equal(typeof module.deployFixture, 'function');
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'ifakerx-deploy-'));
  context.after(() => fs.rm(temporary, { recursive: true, force: true }));
  const calls = [];
  const outputDirectory = path.join(temporary, 'deployment');
  const report = await module.deployFixture({ outputDirectory, env: { CLOUDFLARE_ACCOUNT_ID: 'account', CLOUDFLARE_API_TOKEN: 'private-api-token' },
    fetchImpl: async (url, options = {}) => {
      calls.push({ url, options });
      if (url.endsWith('/workers/subdomain')) return Response.json({ success: true, result: { subdomain: 'unit' } });
      if (url.endsWith('/settings')) return Response.json({ success: false, errors: [{ code: 10007 }] }, { status: 404 });
      if (options.method === 'PUT') {
        const metadata = JSON.parse(await options.body.get('metadata').text());
        assert.deepEqual(metadata.observability, { enabled: false });
        assert.equal(metadata.logpush, false);
        assert.equal(metadata.bindings.filter(binding => binding.type === 'secret_text').length, 2);
        assert.equal(metadata.routes, undefined);
      }
      return Response.json({ success: true, result: {} });
    } });
  assert.equal(calls.length, 4);
  assert.match(report.origin, /^https:\/\/ifakerx-probe-[a-z0-9-]+\.unit\.workers\.dev$/);
  assert.equal(report.status, 'enabled');
  assert.equal(JSON.stringify(report).includes('private-api-token'), false);
  const entry = path.join(outputDirectory, 'entry-url.txt');
  assert.equal((await fs.stat(entry)).mode & 0o777, 0o600);
  assert.match(await fs.readFile(entry, 'utf8'), /\/enter\?token=[a-f0-9]{48}/);
  await assert.rejects(module.deployFixture({ outputDirectory }), /exist/);
});

test('existing worker name detection never sends an upload or changes routes', async context => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'ifakerx-deploy-collision-'));
  context.after(() => fs.rm(temporary, { recursive: true, force: true }));
  const methods = [];
  await assert.rejects(module.deployFixture({ outputDirectory: path.join(temporary, 'deployment'),
    env: { CLOUDFLARE_ACCOUNT_ID: 'account', CLOUDFLARE_API_TOKEN: 'private-api-token' },
    fetchImpl: async (url, options = {}) => {
      methods.push(options.method || 'GET');
      return Response.json({ success: true, result: { subdomain: 'unit' } });
    } }), /already-exists/);
  assert.deepEqual(methods, ['GET', 'GET']);
});
