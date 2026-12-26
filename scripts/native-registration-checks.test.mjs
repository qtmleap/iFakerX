import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync, lstatSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { JSDOM, ResourceLoader, VirtualConsole } from 'jsdom';
import { scanDocument, fillScanned } from '../extension/src/analyzer.ts';
import { SCENARIOS, DEFAULT_URL, DEFAULT_VALUES } from '../tests/fixtures/registration-corpus.js';
import { buildRegistrationDemo } from './build-registration-demo.mjs';
import { buildNativeRegistrationChecks } from './build-native-registration-checks.mjs';

const root = mkdtempSync(join(realpathSync(tmpdir()), 'native-checks-'));
const base = join(root, 'base');
const out = join(root, 'out');
const script = fileURLToPath(new URL('./build-native-registration-checks.mjs', import.meta.url));
await buildRegistrationDemo({ outputDirectory: base, numberedNavigation: true });
const result = await buildNativeRegistrationChecks({ baseDirectory: base, outputDirectory: out });
process.on('exit', () => rmSync(root, { recursive: true, force: true }));

const list = (directory, prefix = '') => readdirSync(directory, { withFileTypes: true })
  .flatMap((entry) => (entry.isDirectory() ? list(join(directory, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`])).sort();
const NEW_PAGES = [63, 64, 65, 66, 67, 68, 69, 70, 71, 72].map((number) => `checks/${number}.html`);
const NEW_SCRIPTS = [63, 64, 65, 66, 67, 68, 69, 70, 71, 72].map((number) => `checks/assets/${number}.js`);
const NEW_FILES = [...NEW_PAGES, ...NEW_SCRIPTS, 'jp/front/member/sign_up/registration.html', 'native-checks.json'].sort();
const metadata = JSON.parse(readFileSync(join(out, 'native-checks.json'), 'utf8'));
const baseManifest = JSON.parse(readFileSync(join(base, 'manifest.json'), 'utf8'));
const canonicalPage = (number) => readFileSync(join(base, baseManifest.cases[number - 1].page), 'utf8');

// ---- copy semantics ----

test('every base file is copied byte-identical and only the declared files are added', () => {
  const baseFiles = list(base);
  assert.equal(result.baseFiles, baseFiles.length);
  assert.deepEqual(list(out), [...baseFiles, ...NEW_FILES].sort());
  for (const file of baseFiles) assert.ok(readFileSync(join(base, file)).equals(readFileSync(join(out, file))), file);
  assert.equal(baseManifest.count, 107);
  assert.deepEqual(result.addedFiles, NEW_FILES);
});

test('refuses existing output, output inside base, symlinked base and symlinked parents', async () => {
  const fresh = (name) => join(root, name);
  await assert.rejects(buildNativeRegistrationChecks({ baseDirectory: base, outputDirectory: out }), /already exists/);
  await assert.rejects(buildNativeRegistrationChecks({ baseDirectory: base, outputDirectory: join(base, 'nested') }), /inside base/);
  await assert.rejects(buildNativeRegistrationChecks({ baseDirectory: base, outputDirectory: base }), /inside base/);
  assert.equal(existsSync(join(base, 'nested')), false);
  symlinkSync(base, fresh('link-base'));
  await assert.rejects(buildNativeRegistrationChecks({ baseDirectory: fresh('link-base'), outputDirectory: fresh('o1') }), /symlink/);
  mkdirSync(fresh('real-parent'));
  symlinkSync(fresh('real-parent'), fresh('link-parent'));
  await assert.rejects(buildNativeRegistrationChecks({ baseDirectory: base, outputDirectory: join(fresh('link-parent'), 'o2') }), /symlink/);
  assert.equal(readdirSync(fresh('real-parent')).length, 0);
  symlinkSync(fresh('nowhere'), fresh('dangling'));
  await assert.rejects(buildNativeRegistrationChecks({ baseDirectory: base, outputDirectory: fresh('dangling') }), /already exists/);
  assert.equal(existsSync(fresh('nowhere')), false);
});

test('refuses symlinks, disallowed types and overwrites inside the base tree', async () => {
  const copy = join(root, 'tainted');
  await buildRegistrationDemo({ outputDirectory: copy, numberedNavigation: true });
  symlinkSync(join(copy, 'index.html'), join(copy, 'checks-link.html'));
  await assert.rejects(buildNativeRegistrationChecks({ baseDirectory: copy, outputDirectory: join(root, 'o3') }), /symlink/);
  rmSync(join(copy, 'checks-link.html'));
  writeFileSync(join(copy, 'assets', 'x.svg'), '<svg/>');
  await assert.rejects(buildNativeRegistrationChecks({ baseDirectory: copy, outputDirectory: join(root, 'o4') }), /disallowed file type/);
  rmSync(join(copy, 'assets', 'x.svg'));
  mkdirSync(join(copy, 'checks'));
  writeFileSync(join(copy, 'checks', '63.html'), '<p>existing</p>');
  await assert.rejects(buildNativeRegistrationChecks({ baseDirectory: copy, outputDirectory: join(root, 'o5') }), /overwrite/);
  assert.equal(existsSync(join(root, 'o5')), false);
  assert.equal(existsSync(join(root, 'o3')) || existsSync(join(root, 'o4')), false);
});

test('preserves pre-existing checks files byte-identical', async () => {
  const copy = join(root, 'with-checks');
  await buildRegistrationDemo({ outputDirectory: copy, numberedNavigation: true });
  mkdirSync(join(copy, 'checks'));
  writeFileSync(join(copy, 'checks', 'address-labels.html'), '<!doctype html><title>x</title>');
  const target = join(root, 'o6');
  await buildNativeRegistrationChecks({ baseDirectory: copy, outputDirectory: target });
  assert.equal(readFileSync(join(target, 'checks', 'address-labels.html'), 'utf8'), '<!doctype html><title>x</title>');
});

test('CLI builds a new directory and rejects bad usage', () => {
  const target = join(root, 'cli');
  const ok = spawnSync(process.execPath, [script, base, target], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(existsSync(join(target, 'checks', '63.html')));
  assert.equal(spawnSync(process.execPath, [script, base, target], { encoding: 'utf8' }).status, 1);
  assert.equal(spawnSync(process.execPath, [script, base], { encoding: 'utf8' }).status, 2);
});

// ---- static safety ----

test('base canonical 107 manifest is untouched and carries no supplemental coverage', () => {
  assert.equal(baseManifest.count, 107);
  assert.equal(baseManifest.cases.length, 107);
  assert.equal(readFileSync(join(out, 'manifest.json'), 'utf8'), readFileSync(join(base, 'manifest.json'), 'utf8'));
  assert.doesNotMatch(readFileSync(join(out, 'manifest.json'), 'utf8'), /native-timing|IFXFIXTURE/);
});

test('supplemental scripts are literal, local and free of dangerous APIs', () => {
  for (const file of NEW_SCRIPTS) {
    const source = readFileSync(join(out, file), 'utf8');
    assert.doesNotMatch(source, /\beval\b|\bFunction\b|toString|fetch|XMLHttpRequest|WebSocket|sendBeacon|localStorage|sessionStorage|indexedDB|cookie|\bchrome\b|\bbrowser\b|importScripts|\.submit\b|requestSubmit|import\(|\bscanDocument\b|\bfillScanned\b|innerHTML|\bsetInterval\b/, file);
    assert.doesNotMatch(source, /https?:|\/\/\s*[a-z]/i, file);
    assert.match(source, /performance\.now\(\)/, file);
    assert.match(source, /console\.debug\('IFXFIXTURE:'/, file);
  }
});

test('supplemental pages: same CSP, early guard, external scripts only, root-relative links that resolve', () => {
  const pages = [...NEW_PAGES, 'jp/front/member/sign_up/registration.html'];
  for (const file of pages) {
    const html = readFileSync(join(out, file), 'utf8');
    const doc = new JSDOM(html).window.document;
    assert.match(html, /<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-src 'none'">/, file);
    const scripts = [...doc.querySelectorAll('script')];
    assert.ok(scripts.every((element) => element.getAttribute('src') && !element.textContent.trim()), `${file}: inline script`);
    assert.equal(scripts[0].getAttribute('src'), '/assets/guard.js', `${file}: guard first`);
    assert.ok(doc.head.contains(scripts[0]), `${file}: guard in head`);
    assert.equal(doc.querySelectorAll('[onclick],[onchange],[oninput],[onload],[onerror],[onsubmit]').length, 0, file);
    assert.doesNotMatch(html, /\son[a-z]+=|javascript:|<iframe|<img|<object|<embed/i, file);
    for (const element of doc.querySelectorAll('[href],[src]')) {
      const value = element.getAttribute('href') ?? element.getAttribute('src');
      assert.match(value, /^\/(?!\/)/, `${file}: not root-relative ${value}`);
      const path = value.replace(/^\//, '');
      if (/^\d+$/.test(path)) assert.ok(Number(path) >= 1 && Number(path) <= 107, `${file}: ${value}`);
      else assert.ok(existsSync(join(out, path)) && lstatSync(join(out, path)).isFile(), `${file}: missing ${value}`);
    }
    assert.ok(doc.querySelector('form'), `${file}: form`);
  }
  for (const number of [63, 64, 65, 66, 67, 68, 69, 70, 71, 72]) {
    const doc = new JSDOM(readFileSync(join(out, `checks/${number}.html`), 'utf8')).window.document;
    assert.ok(doc.querySelector(`script[src="/checks/assets/${number}.js"]`), String(number));
    assert.ok(doc.getElementById('fixture-log'), `${number}: log element`);
    assert.equal(doc.body.dataset.nativeCheck, String(number));
  }
});

test('timer pages are marked timing-dependent and never claim a pass; listener pages do not either', () => {
  for (const number of [63, 64, 65, 66, 67, 68]) {
    const html = readFileSync(join(out, `checks/${number}.html`), 'utf8');
    assert.match(html, /data-native-timing-dependent="true"/);
    assert.match(html, /タイミング依存/);
    assert.match(html, /保証しません/);
  }
  for (const number of [69, 70, 71, 72]) assert.doesNotMatch(readFileSync(join(out, `checks/${number}.html`), 'utf8'), /timing-dependent/);
  for (const file of NEW_PAGES) assert.doesNotMatch(readFileSync(join(out, file), 'utf8'), /合格しました|PASS/);
  assert.equal(metadata.nativePassClaimed, false);
  assert.ok(metadata.checks.every((check) => check.nativePass === false));
});

test('coverage metadata is separate, explicit and leaves 6 origin/candidate cases unit-only', () => {
  assert.equal(metadata.baseCount, 107);
  assert.equal(metadata.checks.length, 11);
  assert.deepEqual(metadata.checks.map((check) => check.number), [63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 103]);
  for (const check of metadata.checks) assert.equal(check.canonicalId, SCENARIOS[check.number - 1].id);
  assert.deepEqual(metadata.checks.slice(0, 6).map((check) => [check.mode, check.timerMs, check.guaranteedRace]), Array(6).fill(['native-timing-dependent', 2000, false]));
  assert.deepEqual(metadata.unitOnly.map((entry) => entry.number), [58, 59, 60, 61, 78, 79]);
  assert.ok(metadata.unitOnly.every((entry) => entry.native === false && entry.nativePass === false && SCENARIOS[entry.number - 1].id === entry.id));
  assert.match(metadata.logGate.note, /Final DOM alone does not prove/);
  assert.equal(metadata.checks[10].urlPath, '/jp/front/member/sign_up/registration.html');
});

// ---- jsdom behaviour ----

class RootLoader extends ResourceLoader {
  constructor() { super(); this.requested = []; }
  fetch(url) {
    const { pathname } = new URL(url);
    this.requested.push(pathname);
    const file = join(out, decodeURIComponent(pathname));
    if (!file.startsWith(out) || !existsSync(file) || !lstatSync(file).isFile()) return Promise.reject(new Error(`unknown resource ${pathname}`));
    return Promise.resolve(readFileSync(file));
  }
}

const stubLayout = (window) => {
  window.Element.prototype.getBoundingClientRect = () => ({ left: 10, top: 10, right: 180, bottom: 38, width: 170, height: 28 });
};

async function openPage(path, { origin = 'http://localhost:8769', hookTimers = true } = {}) {
  const loader = new RootLoader();
  const debug = [];
  const timers = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('debug', (text) => debug.push(text));
  virtualConsole.on('jsdomError', (error) => { throw error; });
  const dom = new JSDOM(readFileSync(join(out, path), 'utf8'), {
    url: `${origin}/${path}`, runScripts: 'dangerously', resources: loader, pretendToBeVisual: true, virtualConsole,
    beforeParse(window) {
      stubLayout(window);
      if (!hookTimers) return;
      const real = window.setTimeout.bind(window);
      window.setTimeout = (callback, delay, ...rest) => {
        if (delay === 2000) { timers.push({ callback, delay }); return -1; }
        return real(callback, delay, ...rest);
      };
    },
  });
  await new Promise((resolve) => dom.window.addEventListener('load', resolve));
  return { dom, window: dom.window, document: dom.window.document, loader, debug, timers };
}

const logLines = (document) => document.getElementById('fixture-log').textContent.split('\n').filter(Boolean).map((line) => JSON.parse(line));
const readValues = (document, ids) => Object.fromEntries(ids.map((id) => [id, document.getElementById(id)?.value]));
const FIELD_EVENT = /^(family|given|username|password|postal|prefecture|city|town|current|other):(input|change)$/;

test('external resources load only from the local tree and the log mirrors console output', async () => {
  for (const number of [63, 69, 72]) {
    const page = await openPage(`checks/${number}.html`);
    try {
      assert.deepEqual([...new Set(page.loader.requested)].sort(), ['/assets/demo.css', '/assets/fixture.css', '/assets/guard.js', `/checks/assets/${number}.js`].sort());
      const lines = logLines(page.document);
      assert.deepEqual(page.debug, lines.map((line) => `IFXFIXTURE:${JSON.stringify(line)}`));
      assert.deepEqual(lines.map((line) => line.sequence), lines.map((_, index) => index + 1));
      assert.ok(lines.every((line) => line.fixture === String(number) && typeof line.now === 'number' && line.now >= 0));
    } finally { page.window.close(); }
  }
});

for (const number of [63, 64, 65, 66, 67, 68]) {
  test(`timer page ${number}: 2000ms after DOMContentLoaded, mutation identical to corpus afterScan`, async () => {
    const scenario = SCENARIOS[number - 1];
    const page = await openPage(`checks/${number}.html`);
    try {
      assert.equal(page.timers.length, 1);
      assert.equal(page.timers[0].delay, 2000);
      assert.deepEqual(logLines(page.document).map((line) => line.event), ['script-ready', 'dom-content-loaded']);
      const reference = new JSDOM(`<!doctype html><body>${scenario.html}</body>`, { url: DEFAULT_URL }).window.document;
      const fixture = page.document.getElementById('fixture');
      assert.equal(fixture.innerHTML, reference.body.innerHTML, 'initial fixture markup equals corpus');
      scenario.afterScan(reference);
      page.timers[0].callback();
      assert.equal(fixture.innerHTML, reference.body.innerHTML, 'mutated markup equals corpus afterScan result');
      const ids = [...reference.querySelectorAll('input,select')].map((element) => element.id);
      assert.deepEqual(readValues(page.document, ids), readValues(reference, ids));
      assert.equal(page.document.getElementById('signup') !== null || number !== 68, true);
      const events = logLines(page.document).map((line) => line.event);
      assert.deepEqual(events, ['script-ready', 'dom-content-loaded', 'mutation-applied']);
    } finally { page.window.close(); }
  });
}

test('timer page log records only sanitized field events, in order, with no values', async () => {
  const page = await openPage('checks/67.html');
  try {
    const family = page.document.getElementById('family');
    family.value = 'SECRET-VALUE';
    family.dispatchEvent(new page.window.Event('input', { bubbles: true }));
    family.dispatchEvent(new page.window.Event('change', { bubbles: true }));
    page.document.body.insertAdjacentHTML('beforeend', '<input id="stranger">');
    page.document.getElementById('stranger').dispatchEvent(new page.window.Event('input', { bubbles: true }));
    const lines = logLines(page.document);
    assert.deepEqual(lines.map((line) => line.event).slice(2), ['family:input', 'family:change', 'other:input']);
    assert.doesNotMatch(page.document.getElementById('fixture-log').textContent, /SECRET|stranger/);
    assert.deepEqual(lines.map((line) => line.sequence), lines.map((_, index) => index + 1));
    assert.ok(lines.every((line, index) => index === 0 || line.now >= lines[index - 1].now));
  } finally { page.window.close(); }
});

const LISTENER_NUMBERS = [69, 70, 71, 72];

function corpusRun(scenario) {
  const dom = new JSDOM(`<!doctype html><body>${scenario.html}</body>`, { url: DEFAULT_URL });
  const doc = dom.window.document;
  const events = [];
  const ids = [...doc.querySelectorAll('input,select')].map((element) => element.id);
  scenario.arrange(doc, () => {});
  for (const id of ids) for (const type of ['input', 'change']) doc.getElementById(id).addEventListener(type, () => events.push(`${id}:${type}`));
  assert.equal(scanDocument(doc).ok, true);
  const filled = fillScanned(doc, { ...DEFAULT_VALUES }, scenario.options || {});
  const run = { ids, events, filled, values: readValues(doc, ids) };
  dom.window.close();
  return run;
}

for (const number of LISTENER_NUMBERS) {
  test(`listener page ${number}: listeners installed synchronously and match the corpus contract`, async () => {
    const scenario = SCENARIOS[number - 1];
    const reference = corpusRun(scenario);
    const page = await openPage(`checks/${number}.html`, { hookTimers: false });
    try {
      const lines = logLines(page.document);
      assert.deepEqual(lines.map((line) => line.event).slice(0, 1), ['script-ready']);
      assert.equal(lines.at(-1).event, 'listeners-installed');
      assert.equal(lines.length, 2, 'nothing but the two setup records before any interaction');
      assert.equal(page.document.getElementById('fixture').querySelectorAll('input,select').length, reference.ids.length);
      // The page's fixture ids and markup shape equal the corpus (select options excepted for 71).
      const strip = (html) => html.replace(/<select id="prefecture">[\s\S]*?<\/select>/, '<select/>');
      assert.equal(strip(page.document.getElementById('fixture').innerHTML), strip(new JSDOM(`<body>${scenario.html}</body>`).window.document.body.innerHTML));
      const scan = scanDocument(page.document);
      assert.equal(scan.ok, true, JSON.stringify(scan));
      assert.deepEqual(scan.fields.map((field) => field.role).sort(), scenario.expect.scan.roles);
      const filled = fillScanned(page.document, { ...DEFAULT_VALUES }, scenario.options || {});
      assert.equal(filled.ok, reference.filled.ok);
      assert.equal(filled.reason, reference.filled.reason);
      assert.deepEqual(filled.filled.map((field) => field.role), scenario.expect.filled ?? reference.filled.filled.map((field) => field.role));
      const events = logLines(page.document).map((line) => line.event).filter((event) => FIELD_EVENT.test(event));
      assert.deepEqual(events, reference.events);
      if (scenario.expect.events) assert.deepEqual(events, scenario.expect.events);
      assert.deepEqual(readValues(page.document, reference.ids), reference.values);
      assert.deepEqual(readValues(page.document, reference.ids), scenario.expect.values);
      const check = metadata.checks.find((entry) => entry.number === number);
      assert.deepEqual(check.requiredFieldEvents, events.length > 0 ? events.filter((event, index) => events.indexOf(event) === index) : []);
    } finally { page.window.close(); }
  });
}

test('page 71 fires the town input (not vacuous), mutates city, and offers 47 unique Japanese prefectures', async () => {
  const page = await openPage('checks/71.html', { hookTimers: false });
  try {
    const index = JSON.parse(readFileSync(new URL('../extension/data/index.json', import.meta.url), 'utf8')).files.map((file) => file.prefecture);
    const options = [...page.document.getElementById('prefecture').options];
    assert.equal(options.length, 48);
    assert.deepEqual(options.slice(1).map((option) => [option.value, option.textContent]), index.map((name) => [name, name]));
    assert.equal(new Set(options.slice(1).map((option) => option.value)).size, 47);
    assert.ok(options.slice(1).every((option) => !option.disabled && /[぀-ヿ一-鿿]/.test(option.value)));
    assert.equal(options[0].value, '');
    scanDocument(page.document);
    const filled = fillScanned(page.document, { ...DEFAULT_VALUES }, { fillPassword: true });
    assert.equal(filled.reason, 'stale');
    const events = logLines(page.document).map((line) => line.event);
    assert.ok(events.includes('town:input'), 'town input event recorded');
    assert.ok(events.indexOf('town:input') > events.indexOf('listeners-installed'));
    assert.equal(page.document.getElementById('city').value, '既存');
    assert.equal(page.document.getElementById('town').value, '北一条西');
    // Only the 71 supplemental page widens the select; the canonical page stays two-prefecture.
    assert.equal(new JSDOM(canonicalPage(71)).window.document.getElementById('prefecture').options.length, 3);
  } finally { page.window.close(); }
});

test('listener pages never log generated values or unknown ids', async () => {
  const page = await openPage('checks/72.html', { hookTimers: false });
  try {
    scanDocument(page.document);
    fillScanned(page.document, { ...DEFAULT_VALUES }, { fillPassword: false });
    const text = page.document.getElementById('fixture-log').textContent;
    for (const value of [DEFAULT_VALUES.family, DEFAULT_VALUES.username, DEFAULT_VALUES.password]) assert.ok(!text.includes(value));
    assert.ok(logLines(page.document).every((line) => /^(script-ready|listeners-installed)$|^(family|given|username|password):(input|change)$/.test(line.event)));
  } finally { page.window.close(); }
});

test('103: canonical title, form and body preserved; /sign_up/ URL branch scans like the corpus', async () => {
  const supplement = readFileSync(join(out, 'jp/front/member/sign_up/registration.html'), 'utf8');
  const canonical = canonicalPage(103);
  const parse = (html) => new JSDOM(html).window.document;
  assert.equal(parse(supplement).title, parse(canonical).title);
  assert.equal(parse(supplement).querySelector('form').outerHTML, parse(canonical).querySelector('form').outerHTML);
  assert.equal(parse(supplement).getElementById('fixture').innerHTML, parse(canonical).getElementById('fixture').innerHTML);
  assert.equal(parse(supplement).querySelectorAll('script').length, 1);
  assert.equal(readFileSync(join(out, baseManifest.cases[102].page), 'utf8'), canonical);
  const scenario = SCENARIOS[102];
  const page = await openPage('jp/front/member/sign_up/registration.html', { origin: 'http://127.0.0.1:8769', hookTimers: false });
  try {
    assert.match(page.window.location.pathname, /\/sign_up\//);
    const scan = scanDocument(page.document);
    assert.equal(scan.ok, true, JSON.stringify(scan));
    assert.deepEqual(scan.fields.map((field) => field.role).sort(), scenario.expect.scan.roles);
    // Without the /sign_up/ path segment the same markup is not a sign-up page.
    const elsewhere = new JSDOM(supplement, { url: 'http://127.0.0.1:8769/jp/front/member/profile/registration.html' }).window.document;
    assert.notDeepEqual(scanDocument(elsewhere).fields?.map((field) => field.role).sort(), scenario.expect.scan.roles);
    assert.equal(page.loader.requested.filter((path) => !path.startsWith('/assets/')).length, 0);
  } finally { page.window.close(); }
});

test('build is deterministic for identical bases', async () => {
  const again = join(root, 'again');
  await buildNativeRegistrationChecks({ baseDirectory: base, outputDirectory: again });
  for (const file of list(out)) assert.ok(readFileSync(join(out, file)).equals(readFileSync(join(again, file))), file);
});
