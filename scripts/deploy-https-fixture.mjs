import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export async function deployFixture({ outputDirectory, env = process.env, fetchImpl = fetch } = {}) {
  if (typeof outputDirectory !== 'string' || !outputDirectory.trim()) throw new Error('Explicit new output directory required');
  const output = path.resolve(outputDirectory);
  await fs.mkdir(output, { mode: 0o700 });
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  const token = env.CLOUDFLARE_API_TOKEN;
  if (!account || !token) throw new Error('Cloudflare environment credentials required');
  const workerName = 'ifakerx-probe-' + new Date().toISOString().slice(0, 10).replaceAll('-', '') + '-' + crypto.randomBytes(6).toString('hex');
  const base = 'https://api.cloudflare.com/client/v4/accounts/' + encodeURIComponent(account) + '/workers';
  const scriptPath = base + '/scripts/' + workerName;
  const source = await fs.readFile(new URL('../probe/https-worker.js', import.meta.url));
  const css = await fs.readFile(new URL('../probe/fixture.css', import.meta.url), 'utf8');
  const expiresAt = Date.now() + 24 * 60 * 60_000;
  const report = { workerName, status: 'intent-recorded', expiresAt: new Date(expiresAt).toISOString(),
    sourceSha256: crypto.createHash('sha256').update(source).digest('hex'), origin: null, entryFile: path.join(output, 'entry-url.txt') };
  const save = () => fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  await save();

  async function api(url, options = {}, allowMissing = false) {
    const response = await fetchImpl(url, { ...options, headers: { authorization: 'Bearer ' + token, ...options.headers }, signal: AbortSignal.timeout(30_000) });
    const data = await response.json();
    if (allowMissing && response.status === 404 && data.errors?.some(error => error.code === 10007)) return null;
    if (!response.ok || data.success !== true) throw new Error('Cloudflare API status ' + response.status + ' codes ' + (data.errors || []).map(error => error.code).join(','));
    return data.result;
  }

  const subdomain = await api(base + '/subdomain');
  if (!/^[a-z0-9-]+$/.test(subdomain?.subdomain || '')) throw new Error('Invalid account workers.dev subdomain');
  if (await api(scriptPath + '/settings', {}, true) !== null) throw new Error('worker-already-exists');
  report.origin = 'https://' + workerName + '.' + subdomain.subdomain + '.workers.dev';
  const access = crypto.randomBytes(24).toString('hex');
  const metadata = { main_module: 'https-worker.js', compatibility_date: '2026-10-15',
    logpush: false, observability: { enabled: false },
    bindings: [
      { type: 'secret_text', name: 'COOKIE_KEY', text: crypto.randomBytes(32).toString('hex') },
      { type: 'secret_text', name: 'ACCESS_TOKEN', text: access },
      { type: 'plain_text', name: 'EXPIRES_AT', text: String(expiresAt) },
      { type: 'plain_text', name: 'FIXTURE_CSS', text: css },
    ] };
  const body = new FormData();
  body.set('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }), 'metadata.json');
  body.set('https-worker.js', new Blob([source], { type: 'application/javascript+module' }), 'https-worker.js');
  await fs.writeFile(report.entryFile, report.origin + '/enter?token=' + access + '\n', { mode: 0o600, flag: 'wx' });
  report.status = 'upload-pending';
  await save();
  await api(scriptPath, { method: 'PUT', body });
  report.status = 'uploaded';
  await save();
  await api(scriptPath + '/subdomain', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: true, previews_enabled: false }) });
  report.status = 'enabled';
  await save();
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, outputDirectory] = process.argv.slice(2);
  if (mode !== '--create' || !outputDirectory || process.argv.length !== 4) throw new Error('Usage: node scripts/deploy-https-fixture.mjs --create NEW_OUTPUT_DIRECTORY');
  deployFixture({ outputDirectory }).then(report => process.stdout.write(JSON.stringify(report, null, 2) + '\n')).catch(error => {
    process.stderr.write(error.message.startsWith('Cloudflare API status') ? error.message + '\n' : 'Deployment incomplete. Inspect the private output journal before retrying.\n');
    process.exitCode = 1;
  });
}
