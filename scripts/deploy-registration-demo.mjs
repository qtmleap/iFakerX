import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';

const [directory, output, operation] = process.argv.slice(2);
if (!directory || !output || !['check', 'deploy'].includes(operation)) throw new Error('Explicit demo directory, output and check/deploy required');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8' };
const files = {};
async function collect(folder, prefix = '') {
  for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
    const relative = prefix + entry.name;
    if (entry.isSymbolicLink()) throw new Error('Symlink refused');
    if (entry.isDirectory()) await collect(path.join(folder, entry.name), relative + '/');
    else {
      const type = types[path.extname(entry.name)];
      if (!entry.isFile() || !type) throw new Error('Unexpected demo file: ' + relative);
      const content = await fs.readFile(path.join(folder, entry.name), 'utf8');
      if (/\/Users\/[^/\\s]+|CLOUDFLARE_API_TOKEN|BEGIN PRIVATE KEY|\/enter\?token=/.test(content)) throw new Error('Private content refused');
      files['/' + relative] = [type, content];
    }
  }
}
await collect(path.resolve(directory));
const serialized = JSON.stringify(files);
if (!files['/index.html'] || !files['/manifest.json'] || Buffer.byteLength(serialized) > 3_000_000) throw new Error('Invalid demo size or manifest');
const manifest = JSON.parse(files['/manifest.json'][1]);
if (!Array.isArray(manifest.cases) || !manifest.cases.length || manifest.count !== manifest.cases.length) throw new Error('Invalid demo case count');
const aliases = Object.create(null);
const pages = new Set();
manifest.cases.forEach((entry, position) => {
  if (!/^cases\/[a-z0-9]+(?:-[a-z0-9]+)+\.html$/.test(entry.page) || !Object.hasOwn(files, '/' + entry.page) || pages.has(entry.page)) throw new Error('Invalid or duplicate demo case page');
  pages.add(entry.page);
  aliases['/' + (position + 1)] = '/' + entry.page;
});
const revision = crypto.createHash('sha256').update(serialized).digest('hex');
const signup = '/cases/birthday-slash-format-with-delivery-date.html';
if (!files[signup]) throw new Error('Missing signup fixture');
const source = `const files = ${serialized};
const aliases = ${JSON.stringify(aliases)};
const revision = ${JSON.stringify(revision)};
export default { async fetch(request) {
  const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', 'X-iFakerX-Revision': revision,
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-src 'self'; frame-ancestors 'self'" });
  if (!['GET', 'HEAD'].includes(request.method)) { headers.set('Allow', 'GET, HEAD'); return new Response('Method not allowed', { status: 405, headers }); }
  const pathname = new URL(request.url).pathname;
  const filename = pathname === '/' ? '/index.html' : Object.hasOwn(aliases, pathname) ? aliases[pathname] : ['/signup', '/enter'].includes(pathname) ? ${JSON.stringify(signup)} : pathname;
  const file = Object.hasOwn(files, filename) ? files[filename] : null;
  headers.set('Content-Type', file ? file[0] : 'text/plain; charset=utf-8');
  return new Response(request.method === 'HEAD' ? null : file ? file[1] : 'Not found', { status: file ? 200 : 404, headers });
} };
`;
await fs.mkdir(output, { mode: 0o700 });
await fs.writeFile(path.join(output, 'worker.mjs'), source);
const context = { Response, Request, Headers, URL };
vm.runInNewContext(source.replace('export default', 'globalThis.worker ='), context);
for (const [method, pathname, expected] of [['GET', '/', 200], ['GET', '/1', 200], ['GET', '/' + manifest.count, 200], ['GET', '/0', 404], ['GET', '/' + (manifest.count + 1), 404], ['GET', '/signup', 200], ['GET', '/missing', 404], ['GET', '/toString', 404], ['HEAD', '/1', 200], ['POST', '/1', 405], ['OPTIONS', '/', 405]]) {
  const response = await context.worker.fetch(new Request('https://example.org' + pathname, { method }));
  if (response.status !== expected || (method === 'HEAD' && await response.text() !== '')) throw new Error('Static handler check failed');
}
const report = { revision, sourceSha256: crypto.createHash('sha256').update(source).digest('hex'), files: Object.keys(files).length, numberedRoutes: manifest.count, expires: false, authenticated: false, targets: [] };
const save = () => fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
await save();
if (operation === 'check') { console.log(JSON.stringify({ ...report, checks: 'passed' })); process.exit(0); }
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
if (!account || !token) throw new Error('Configured Cloudflare credentials required');
const base = 'https://api.cloudflare.com/client/v4/accounts/' + encodeURIComponent(account) + '/workers/scripts/';
for (const name of ['ifakerx-probe-20261016-ce4ae0f92d35', 'ifakerx-probe-20261018-51c934c9ea35']) {
  const previous = await fetch(base + name + '/settings', { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(30000) });
  const settings = await previous.json();
  if (!previous.ok || !settings.success) throw new Error('Owned demo worker is missing');
  const bindingNames = settings.result.bindings?.map(binding => binding.name).sort() || [];
  if (bindingNames.some(name => !['ACCESS_TOKEN', 'COOKIE_KEY', 'EXPIRES_AT', 'FIXTURE_CSS'].includes(name))) throw new Error('Unexpected worker bindings');
  if (settings.result.tail_consumers?.length || settings.result.compatibility_flags?.length) throw new Error('Unexpected worker configuration');
  await fs.writeFile(path.join(output, name + '-before-settings.json'), JSON.stringify(settings), { flag: 'wx', mode: 0o600 });
  const backup = await fetch(base + name, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(30000) });
  if (!backup.ok) throw new Error('Could not back up worker content');
  await fs.writeFile(path.join(output, name + '-before-content.bin'), Buffer.from(await backup.arrayBuffer()), { flag: 'wx', mode: 0o600 });
  const target = { name, status: 'preflight-complete' };
  report.targets.push(target); await save();
}
for (const target of report.targets) {
  const { name } = target;
  target.status = 'upload-pending'; await save();
  const metadata = { main_module: 'worker.mjs', compatibility_date: '2026-10-15', bindings: [], logpush: false, observability: { enabled: false, logs: { enabled: false }, traces: { enabled: false } } };
  const body = new FormData();
  body.set('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }), 'metadata.json');
  body.set('worker.mjs', new Blob([source], { type: 'application/javascript+module' }), 'worker.mjs');
  const response = await fetch(base + name, { method: 'PUT', body, headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(30000) });
  const result = await response.json();
  if (!response.ok || result.success !== true) throw new Error('Upload unconfirmed: inspect journal before any retry');
  target.status = 'uploaded'; target.versionId = result.result?.id; await save();
  const origin = 'https://' + name + '.lemonandchan.workers.dev';
  for (const pathname of ['/', '/signup', '/assets/guard.js', '/1', '/' + manifest.count, '/' + manifest.cases[0].page]) {
    let verified = false;
    for (let attempt = 0; attempt < 10 && !verified; attempt++) {
      const live = await fetch(origin + pathname + '?revision=' + revision, { signal: AbortSignal.timeout(30000) });
      verified = live.status === 200 && live.headers.get('X-iFakerX-Revision') === revision;
      if (!verified) await new Promise(resolve => setTimeout(resolve, 1000));
    }
    if (!verified) throw new Error('Deployment verification pending; do not replay upload');
  }
  const readback = await fetch(base + name + '/settings', { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(30000) });
  const settings = await readback.json();
  if (!readback.ok || !settings.success || settings.result.bindings?.some(binding => binding.type !== 'secret_text' || !['ACCESS_TOKEN', 'COOKIE_KEY'].includes(binding.name)) || settings.result.logpush === true || settings.result.observability?.enabled === true) throw new Error('Worker settings verification failed');
  target.unusedLegacySecretNames = settings.result.bindings?.map(binding => binding.name) || [];
  target.status = 'verified'; target.origin = origin; await save();
}
console.log(JSON.stringify(report));
