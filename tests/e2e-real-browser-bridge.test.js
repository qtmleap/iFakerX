// The shipped extension in a real Chromium, on a real HTTPS page, answered by the real Swift stores as its native messaging host.
// Only three things differ from Safari: the background is declared as a service worker, `browser` is an alias, and the native
// process is started by Chromium. The page has a public HTTPS name, as the release profile and the stores refuse any loopback origin.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { stageExtensionResources } from '../scripts/stage-extension-resources.mjs';
import { hostSourceFiles, repositoryRoot } from './helpers/native-sources.js';
import { HME_DEFINES } from './helpers/hme-native-harness.js';

const HOST = 'signup.example.org';
const ALIAS = 'e2e-alias@icloud.com';
const TEXT_FIELDS = ['family', 'given', 'family-kana', 'given-kana', 'postal', 'prefecture', 'city', 'town'];
const FIELDS = [...TEXT_FIELDS, 'email'];
const EMPTY = Object.fromEntries(FIELDS.map(id => [id, '']));
const WAIT_MS = 15000;
const COMPILE_MS = Number(process.env.IFAKERX_SWIFTC_TIMEOUT_MS || 60000);
const SIGNUP = `<!doctype html><html lang="ja"><meta charset="utf-8"><title>新規会員登録</title>
<script>window.writes = []; for (const type of ['input', 'change']) window.addEventListener(type, event => window.writes.push(event.target.id), true);</script>
<h1>新規会員登録</h1><form id="signup" method="post" action="/signup">
<p><label>姓 <input id="family" name="family" autocomplete="family-name"></label>
<label>名 <input id="given" name="given" autocomplete="given-name"></label></p>
<p><label>セイ <input id="family-kana" name="family_kana"></label> <label>メイ <input id="given-kana" name="given_kana"></label></p>
<p><label>郵便番号 <input id="postal" name="postal" autocomplete="postal-code"></label>
<label>都道府県 <input id="prefecture" name="prefecture" autocomplete="address-level1"></label></p>
<p><label>市区町村 <input id="city" name="city" autocomplete="address-level2"></label>
<label>町名 <input id="town" name="town" autocomplete="address-line1"></label></p>
<p><label>メールアドレス <input id="email" name="email" type="email" autocomplete="email"></label></p>
<button type="submit">会員登録する</button></form></html>`;

// The headless shell cannot load extensions, so only the full build counts.
function findChromium() {
  const { IFAKERX_CHROMIUM_BIN: explicit, PLAYWRIGHT_BROWSERS_PATH: browsers } = process.env;
  if (explicit && fs.existsSync(explicit)) return explicit;
  return [browsers, path.join(os.homedir(), 'Library/Caches/ms-playwright')].filter(cache => cache && fs.existsSync(cache)).flatMap(cache =>
    fs.readdirSync(cache).filter(name => /^chromium-\d+$/.test(name)).sort((left, right) => right.split('-')[1] - left.split('-')[1])
      .flatMap(revision => ['chrome-mac-arm64', 'chrome-mac-x64'].map(build =>
        path.join(cache, revision, build, 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')))).find(file => fs.existsSync(file));
}

// A developer without the browser may skip. CI and the dedicated command must never pass without having run it.
const required = Boolean(process.env.CI) || process.env.IFAKERX_REQUIRE_BROWSER_E2E === '1';
const chromium = process.platform === 'darwin' ? findChromium() : undefined;
const unavailable = process.platform !== 'darwin' ? 'The native stores compile on macOS only'
  : !chromium && 'No full Chromium in IFAKERX_CHROMIUM_BIN, PLAYWRIGHT_BROWSERS_PATH or ~/Library/Caches/ms-playwright '
    + '(install one with: bunx playwright@1.66.1 install chromium --no-shell)';
const options = { skip: !required && unavailable, timeout: 60000 };

let root, bridge, server, origin, spki;
const serverErrors = [];
const names = JSON.parse(fs.readFileSync(path.join(repositoryRoot, 'extension/data/names.json'), 'utf8'));

async function waitFor(read, description) {
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${description}`);
    await delay(20);
  }
}

function run(command, args, settings = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 20000, ...settings });
  assert.equal(result.status, 0, `${path.basename(command)} ${args[0]}: ${result.error ?? result.stderr}`);
  return result.stdout;
}

function compileBridge() {
  const main = path.join(root, 'main.swift'), binary = path.join(root, 'bridge');
  fs.copyFileSync(path.join(repositoryRoot, 'scripts/e2e-native-bridge.swift'), main);
  const stores = ['HmeStore.swift', 'HmeSiteRules.swift', 'HmeBridge.swift'].map(name => path.join(repositoryRoot, 'experimental/hme/native', name));
  run('xcrun', ['swiftc', ...HME_DEFINES, ...hostSourceFiles('policy'), ...stores, main, '-o', binary], { timeout: COMPILE_MS });
  return binary;
}

async function serveSignup() {
  const key = path.join(root, 'key.pem'), certificate = path.join(root, 'certificate.pem');
  run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', `/CN=${HOST}`, '-keyout', key, '-out', certificate]);
  const cert = fs.readFileSync(certificate);
  spki = crypto.createHash('sha256').update(new crypto.X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
  server = https.createServer({ key: fs.readFileSync(key), cert }, (request, response) => {
    response.on('finish', () => { if (response.statusCode >= 500) serverErrors.push(`HTTP ${response.statusCode} ${request.url}`); });
    const found = request.url === '/signup';
    response.writeHead(found ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(found ? SIGNUP : '');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `https://${HOST}:${server.address().port}`;
}

/** The staged files of a flavor, with only the manifest adapted to Chromium. Returns the id that the key gives the extension. */
async function stageForChromium(directory, artifactFlavor) {
  await stageExtensionResources({ repositoryRoot, outputDir: directory, artifactFlavor });
  const filename = path.join(directory, 'manifest.json'), manifest = JSON.parse(fs.readFileSync(filename, 'utf8'));
  const key = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'der' });
  fs.writeFileSync(path.join(directory, 'chromium-alias.js'), 'globalThis.browser ??= globalThis.chrome;\n');
  fs.writeFileSync(path.join(directory, 'chromium-worker.js'), `importScripts('chromium-alias.js', ${manifest.background.scripts.map(name => `'${name}'`).join()});\n`);
  manifest.key = key.toString('base64');
  manifest.background = { service_worker: 'chromium-worker.js' };
  manifest.content_scripts[0].js.unshift('chromium-alias.js');
  fs.writeFileSync(filename, JSON.stringify(manifest));
  return [...crypto.createHash('sha256').update(key).digest('hex').slice(0, 32)].map(digit => String.fromCharCode(97 + parseInt(digit, 16))).join('');
}

async function connect(url) {
  const socket = new WebSocket(url), pending = new Map(), listeners = [];
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('DevTools connection failed')); });
  let sequence = 0;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data), request = pending.get(message.id);
    if (!request) { for (const listener of listeners) listener(message); return; }
    pending.delete(message.id);
    if (message.error) request.reject(new Error(`${request.method}: ${message.error.message}`)); else request.resolve(message.result);
  };
  socket.onclose = () => { for (const { reject, method } of pending.values()) reject(new Error(`${method}: browser closed`)); };
  return { listen: listener => listeners.push(listener), send: (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    pending.set(++sequence, { resolve, reject, method });
    socket.send(JSON.stringify({ id: sequence, method, params, sessionId }));
  }) };
}

/** Adds to `faults` every uncaught exception and console error of one target, those from before this call included. */
async function watchFaults(devtools, sessionId, target, faults) {
  devtools.listen(({ method, params, sessionId: source }) => {
    if (source !== sessionId) return;
    if (method === 'Runtime.exceptionThrown') {
      const { exception, text } = params.exceptionDetails;
      faults.push(`${target} exception: ${exception?.description ?? text}`);
    }
    if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      faults.push(`${target} console.error: ${params.args.map(argument => argument.description ?? argument.value).join(' ')}`);
    }
  });
  await devtools.send('Runtime.enable', {}, sessionId);
}

/** A fresh browser with one flavor of the extension, and a fresh container that the app has set to ask on focus. */
async function launch(context, artifactFlavor) {
  const home = fs.mkdtempSync(path.join(root, `${artifactFlavor}-`));
  const [extension, profile, container] = ['extension', 'profile', 'container'].map(name => path.join(home, name));
  const transcript = path.join(home, 'transcript.jsonl');
  fs.mkdirSync(container);
  const env = { ...process.env, IFAKERX_E2E_CONTAINER: container, IFAKERX_E2E_TRANSCRIPT: transcript };
  const app = (command, value = '') => run(bridge, [command, value], { env: { ...env, IFAKERX_E2E_ROLE: 'app' } });
  app('ask-on-focus');
  const id = await stageForChromium(extension, artifactFlavor);
  fs.mkdirSync(path.join(profile, 'NativeMessagingHosts'), { recursive: true });
  fs.writeFileSync(path.join(profile, 'NativeMessagingHosts/application.id.json'), JSON.stringify({ name: 'application.id',
    description: 'iFakerX', path: bridge, type: 'stdio', allowed_origins: [`chrome-extension://${id}/`] }));
  const browser = spawn(chromium, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, `--load-extension=${extension}`,
    `--disable-extensions-except=${extension}`, `--host-resolver-rules=MAP ${HOST} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
    `--ignore-certificate-errors-spki-list=${spki}`, '--no-first-run', '--no-default-browser-check', '--use-mock-keychain', '--disable-breakpad',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--window-size=1000,900', 'about:blank'],
  { env, stdio: ['ignore', 'ignore', 'pipe'] });
  const exited = once(browser, 'exit'), kill = () => browser.kill('SIGKILL');
  process.once('exit', kill);
  let devtools, log = '';
  context.after(async () => {
    await Promise.race([devtools?.send('Browser.close').catch(() => {}), delay(3000, null, { ref: false })]);
    const timer = setTimeout(kill, devtools ? 5000 : 0);
    await exited;
    clearTimeout(timer);
    process.removeListener('exit', kill);
  });
  browser.stderr.setEncoding('utf8').on('data', chunk => { log += chunk; });
  const endpoint = await waitFor(() => {
    assert.equal(browser.exitCode, null, `Chromium exited: ${log}`);
    return /DevTools listening on (ws:\S+)/.exec(log)?.[1];
  }, 'DevTools');
  devtools = await connect(endpoint);
  const worker = await waitFor(async () => (await devtools.send('Target.getTargets')).targetInfos.find(target => target.type === 'service_worker' && target.url.includes(id)),
    'the background of the extension');
  const faults = [];
  const background = (await devtools.send('Target.attachToTarget', { targetId: worker.targetId, flatten: true })).sessionId;
  await watchFaults(devtools, background, 'background', faults);
  const exchanges = () => fs.existsSync(transcript) ? fs.readFileSync(transcript, 'utf8').split('\n').slice(0, -1).map(line => JSON.parse(line)) : [];
  const page = await openPage(devtools, id, faults);
  async function assertNoFaults() {
    // Each answer arrives after the events that its target sent before it.
    for (const sessionId of [background, page.sessionId]) await devtools.send('Runtime.evaluate', { expression: '0' }, sessionId);
    assert.deepEqual([...faults, ...serverErrors], []);
  }
  return { app, exchanges, page, assertNoFaults };
}

async function openPage(devtools, id, faults) {
  const { targetId } = await devtools.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await devtools.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => devtools.send(method, params, sessionId);
  const dialogs = [], worlds = new Map();
  let loads = 0;
  devtools.listen(({ method, params, sessionId: source }) => {
    if (source !== sessionId) return;
    if (method === 'Page.javascriptDialogOpening') dialogs.push(params);
    if (method === 'Page.loadEventFired') loads++;
    if (method === 'Runtime.executionContextsCleared') worlds.clear();
    if (method === 'Runtime.executionContextCreated') worlds.set(params.context.origin, params.context.id);
  });
  await send('Page.enable');
  await watchFaults(devtools, sessionId, 'page', faults);
  async function evaluate(expression) {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true });
    assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
    return result.value;
  }
  // The page script listens for gestures from its start, and for typing once a policy lets it act. Without either it has ended for good.
  async function extensionState() {
    const contextId = worlds.get(`chrome-extension://${id}`);
    if (contextId === undefined) return null;
    const { result } = await send('Runtime.evaluate', { expression: 'globalThis.__iFakerXInlineStarted === true && document', contextId });
    if (!result.objectId) return null;
    const { listeners } = await send('DOMDebugger.getEventListeners', { objectId: result.objectId });
    const types = listeners.map(listener => listener.type);
    return !types.includes('pointerdown') ? 'ended' : types.includes('input') ? 'ready' : null;
  }
  return {
    sessionId, dialogs, evaluate,
    /** Loads the page anew, and tells whether the extension waits for a gesture or has ended. */
    async load() {
      const before = loads;
      dialogs.length = 0;
      const { errorText } = await send('Page.navigate', { url: `${origin}/signup` });
      assert.equal(errorText, undefined);
      await waitFor(() => loads > before, 'the page');
      return waitFor(extensionState, 'the page script to settle');
    },
    async click(field) {
      const point = await evaluate(`(({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 }))(document.getElementById('${field}').getBoundingClientRect())`);
      for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
      return evaluate('document.activeElement.id');
    },
    /** Accepts the question that the page shows, and returns its text. */
    async accept() {
      const { type, message } = await waitFor(() => dialogs.shift(), 'the question of the extension');
      assert.equal(type, 'confirm');
      await send('Page.handleJavaScriptDialog', { accept: true });
      return message;
    },
    values: () => evaluate(`Object.fromEntries(${JSON.stringify(FIELDS)}.map(id => [id, document.getElementById(id).value]))`),
    async filled(field) {
      await waitFor(() => evaluate(`document.getElementById('${field}').value !== ''`), `a value in ${field}`);
      return this.values();
    },
  };
}

function assertSyntheticPerson(values) {
  const { family, given, postal, prefecture, city, town } = values;
  assert.ok(names.family.some(([name, kana]) => name === family && kana === values['family-kana']), `${family} is not in names.json`);
  assert.ok([...names.male, ...names.female, ...names.neutral].some(([name, kana]) => name === given && kana === values['given-kana']), `${given} is not in names.json`);
  const data = path.join(repositoryRoot, 'extension/data');
  const file = JSON.parse(fs.readFileSync(path.join(data, 'index.json'), 'utf8')).files.find(entry => entry.prefecture === prefecture);
  assert.ok(file, `${prefecture} has no address file`);
  const { rows } = JSON.parse(fs.readFileSync(path.join(repositoryRoot, 'extension', file.path), 'utf8'));
  assert.ok(rows.some(row => row[0] === postal && row[1] === city && row[2] === town), `${postal} ${city} ${town} is not in ${file.path}`);
}

async function assertUntouched(page) {
  assert.equal(await page.load(), 'ended', 'the extension still acts on an excluded site');
  for (const field of FIELDS) assert.equal(await page.click(field), field);
  assert.deepEqual(await page.values(), EMPTY);
  assert.deepEqual(await page.evaluate('window.writes'), []);
  assert.deepEqual(page.dialogs, []);
}

async function fillBySignupGesture(page) {
  assert.equal(await page.load(), 'ready');
  assert.deepEqual(await page.values(), EMPTY);
  assert.equal(await page.click('family'), 'family');
  const question = await page.accept();
  return { question, values: await page.filled('town') };
}

before(async () => {
  if (unavailable) {
    assert.ok(!required, `The browser test is required here and cannot run: ${unavailable}`);
    return;
  }
  root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ifakerx-e2e-'));
  bridge = compileBridge();
  await serveSignup();
}, { timeout: COMPILE_MS + 30000 });

after(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  if (root) fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function scenario(name, artifactFlavor, body) {
  test(name, options, async context => {
    const session = await launch(context, artifactFlavor);
    await body(session);
    await session.assertNoFaults();
  });
}

scenario('a gesture and a confirmation fill the rendered form with the shipped names and addresses', 'standard', async ({ page, exchanges }) => {
  const { question, values } = await fillBySignupGesture(page);
  assert.match(question, /^iFakerX/);
  assertSyntheticPerson(values);
  assert.equal(values.email, '');
  assert.deepEqual([...new Set(await page.evaluate('window.writes'))].sort(), [...TEXT_FIELDS].sort());
  assert.ok(exchanges().some(({ reply }) => reply.snapshot?.policy.defaultBehavior.trigger === 'focus'), 'the Swift store was never asked');
});

scenario('a site that the app excludes gets nothing after a reload until the app includes it again', 'standard', async ({ app, page, exchanges }) => {
  assertSyntheticPerson((await fillBySignupGesture(page)).values);
  const before = exchanges().length;
  app('exclude-site', origin);
  // The running background refuses the first load after any change and reads the policy again. Only a later load is judged by the exclusion.
  await assertUntouched(page);
  await waitFor(() => exchanges().length >= before + 2, 'the background to read the changed policy');
  const seen = exchanges().length;
  await assertUntouched(page);
  const replies = exchanges().slice(seen).map(({ reply }) => reply.snapshot?.policy.excludedOrigins);
  assert.ok(replies.length > 0 && replies.every(origins => origins?.includes(origin)), 'the exclusion did not come from the Swift store');
  app('include-site', origin);
  await waitFor(async () => await page.load() === 'ready', 'the included site to be allowed');
  assertSyntheticPerson((await fillBySignupGesture(page)).values);
});

scenario('the selected alias fills the email field unless the app excludes the site from it', 'public-hme', async ({ app, page, exchanges }) => {
  app('select-alias', ALIAS);
  const { question } = await fillBySignupGesture(page);
  assert.match(question, /匿名メールアドレス|anonymous email address/);
  const filled = await page.filled('email');
  assert.equal(filled.email, ALIAS);
  assertSyntheticPerson(filled);
  app('exclude-alias-site', origin);
  const seen = exchanges().length;
  // The question names the address only while it may be used, so without that the ordinary fill is all that follows.
  const excluded = await fillBySignupGesture(page);
  assert.doesNotMatch(excluded.question, /匿名メールアドレス|anonymous email address/);
  assertSyntheticPerson(excluded.values);
  assert.equal(excluded.values.email, '');
  assert.ok(!(await page.evaluate('window.writes')).includes('email'));
  const replies = exchanges().slice(seen).map(({ reply }) => reply);
  assert.ok(replies.some(({ siteRules }) => siteRules?.excludedOrigins.includes(origin)), 'the exclusion did not come from the Swift store');
  assert.ok(!JSON.stringify(replies).includes(ALIAS), 'the alias left the Swift store for an excluded site');
});
