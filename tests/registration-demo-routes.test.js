import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { buildRegistrationDemo } from '../scripts/build-registration-demo.mjs';

const root = mkdtempSync(join(tmpdir(), 'registration-routes-'));
const site = join(root, 'site');
const output = join(root, 'worker');
const script = fileURLToPath(new URL('../scripts/deploy-registration-demo.mjs', import.meta.url));
await buildRegistrationDemo({ outputDirectory: site, numberedNavigation: true });
const build = spawnSync(process.execPath, [script, site, output, 'check'], { encoding: 'utf8' });
assert.equal(build.status, 0, build.stderr);
const context = { Response, Request, Headers, URL };
vm.runInNewContext(readFileSync(join(output, 'worker.mjs'), 'utf8').replace('export default', 'globalThis.worker ='), context);
const manifest = JSON.parse(readFileSync(join(site, 'manifest.json'), 'utf8'));
const origin = 'https://demo.example';
const request = (route, method = 'GET') => context.worker.fetch(new Request(origin + route, { method }));

test('numbered navigation: all list links use their displayed number', async () => {
  const dom = new JSDOM(await (await request('/')).text(), { url: origin + '/' });
  try {
    const links = [...dom.window.document.querySelectorAll('.cases a')];
    assert.equal(links.length, manifest.cases.length);
    for (const [position, link] of links.entries()) {
      assert.equal(new URL(link.href).pathname, `/${position + 1}`);
      const response = await request(new URL(link.href).pathname);
      assert.equal(await response.text(), readFileSync(join(site, manifest.cases[position].page), 'utf8'));
    }
  } finally {
    dom.window.close();
  }
});

test('numbered navigation: previous and next stay numbered from short and legacy URLs', async () => {
  for (const [position, entry] of manifest.cases.entries()) {
    for (const route of [`/${position + 1}`, `/${entry.page}`]) {
      const dom = new JSDOM(await (await request(route)).text(), { url: origin + route });
      try {
        const links = [...dom.window.document.querySelectorAll('nav.toolbar a')];
        const previous = links.find(link => link.textContent === '前へ');
        const next = links.find(link => link.textContent === '次へ');
        assert.equal(previous ? new URL(previous.href).pathname : null, position === 0 ? null : `/${position}`);
        assert.equal(next ? new URL(next.href).pathname : null, position === manifest.cases.length - 1 ? null : `/${position + 2}`);
        assert.equal(new URL(links.find(link => link.textContent === '一覧へ').href).pathname, '/index.html');
      } finally {
        dom.window.close();
      }
    }
  }
});

test('numbered navigation: CLI flag selects numbered links and rejects unknown options', () => {
  const target = join(root, 'cli-numbered');
  const builder = fileURLToPath(new URL('../scripts/build-registration-demo.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [builder, target, '--numbered-navigation'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const dom = new JSDOM(readFileSync(join(target, 'index.html'), 'utf8'), { url: origin + '/' });
  try {
    assert.equal(new URL(dom.window.document.querySelector('.cases a').href).pathname, '/1');
  } finally {
    dom.window.close();
  }
  assert.notEqual(spawnSync(process.execPath, [builder, join(root, 'invalid'), '--unknown']).status, 0);
});

test('numbered routes: every number serves its matching canonical case without redirect', async () => {
  for (const [position, entry] of manifest.cases.entries()) {
    const route = `/${position + 1}`;
    const response = await request(route);
    assert.equal(response.status, 200, route);
    assert.equal(response.headers.get('location'), null, route);
    assert.match(response.headers.get('content-type'), /^text\/html/, route);
    assert.match(response.headers.get('content-security-policy'), /form-action 'none'/, route);
    assert.match(response.headers.get('x-ifakerx-revision'), /^[a-f0-9]{64}$/, route);
    assert.equal(await response.text(), readFileSync(join(site, entry.page), 'utf8'), route);
  }
});

test('numbered routes: list, assets, adjacent cases and frames resolve from either URL', async () => {
  for (const [position, entry] of manifest.cases.entries()) {
    for (const route of [`/${position + 1}`, `/${entry.page}`]) {
      const response = await request(route);
      assert.equal(response.status, 200, route);
      const dom = new JSDOM(await response.text(), { url: origin + route });
      try {
        for (const element of dom.window.document.querySelectorAll('[href], [src]')) {
          const target = element.href || element.src;
          const resolved = new URL(target);
          assert.equal(resolved.origin, origin, `${route}: ${target}`);
          assert.equal((await request(resolved.pathname)).status, 200, `${route}: ${target}`);
        }
      } finally {
        dom.window.close();
      }
    }
  }
});

test('numbered routes: HEAD and queries work, malformed and out of range paths stay missing', async () => {
  for (const route of ['/1', '/107?example=1']) {
    const response = await request(route, 'HEAD');
    assert.equal(response.status, 200, route);
    assert.equal(await response.text(), '');
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  for (const route of ['/0', '/108', '/01', '/-1', '/+1', '/%31', '/1.0', '/1e0', '/1/', '/1/extra', '/__proto__', '/constructor', '/toString']) {
    assert.equal((await request(route)).status, 404, route);
  }
  for (const method of ['POST', 'PUT', 'OPTIONS']) {
    const response = await request('/1', method);
    assert.equal(response.status, 405, method);
    assert.equal(response.headers.get('allow'), 'GET, HEAD');
  }
});

test.after(() => rmSync(root, { recursive: true, force: true }));
