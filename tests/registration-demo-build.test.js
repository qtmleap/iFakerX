import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, existsSync, lstatSync, mkdirSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { JSDOM } from 'jsdom';
import { SCENARIOS, CATEGORIES, DEFAULT_VALUES } from './fixtures/registration-corpus.js';
import { buildRegistrationDemo } from '../scripts/build-registration-demo.mjs';
import { EXPANDED, NATIONWIDE, NEGATIVE, ROOT, OUT, read, manifest, entryOf, CONTROLS, JAPANESE, PROVENANCE, NEW_IDS, listFiles, open, signature, prefectureOptions } from './helpers/registration-demo.js';

test('catalog: every canonical scenario has one page, unique ids and links', () => {
  assert.ok(SCENARIOS.length >= 96);
  assert.equal(manifest.cases.length, SCENARIOS.length);
  assert.deepEqual(manifest.cases.map((entry) => entry.id), SCENARIOS.map((scenario) => scenario.id));
  assert.equal(new Set(manifest.cases.map((entry) => entry.page)).size, SCENARIOS.length);
  for (const entry of manifest.cases) assert.match(entry.page, /^cases\/[a-z0-9]+(-[a-z0-9]+)+\.html$/);
  const index = open('index.html');
  const links = [...index.querySelectorAll('a[href^="cases/"]')].map((link) => link.getAttribute('href'));
  assert.equal(links.length, SCENARIOS.length);
  assert.equal(new Set(links).size, links.length);
  assert.deepEqual(links.sort(), manifest.cases.map((entry) => entry.page).sort());
});

test('catalog: observed document titles survive the viewer wrapper', async context => {
  const output = join(ROOT, 'semantic-title');
  const scenario = { ...SCENARIOS[0], documentTitle: '新規会員登録：検証' };
  await buildRegistrationDemo({ outputDirectory: output, scenarios: [scenario] });
  const dom = new JSDOM(readFileSync(join(output, `cases/${scenario.id}.html`), 'utf8'));
  context.after(() => dom.window.close());
  assert.equal(dom.window.document.title, scenario.documentTitle);
});

test('catalog: the four newly added cases are present once Codex has landed them', () => {
  for (const id of NEW_IDS) {
    if (!SCENARIOS.some((scenario) => scenario.id === id)) continue;
    assert.ok(entryOf(id), id);
    assert.match(entryOf(id).title, JAPANESE);
  }
});

test('catalog: Japanese titles, categories and provenance follow canonical evidence', () => {
  for (const scenario of SCENARIOS) {
    const entry = entryOf(scenario.id);
    assert.match(entry.title, JAPANESE, scenario.id);
    assert.ok(CATEGORIES.includes(entry.category));
    assert.equal(entry.category, scenario.category);
    assert.equal(entry.provenance, PROVENANCE[scenario.evidence.kind]);
    assert.equal(entry.sourceId ?? null, scenario.evidence.sourceId ?? null);
    assert.equal(entry.status, '実機未確認');
    const doc = open(entry.page);
    assert.equal(doc.querySelector('h1').textContent, entry.title);
    assert.equal(doc.body.dataset.provenance, entry.provenance);
    assert.equal(doc.body.dataset.category, entry.category);
    assert.match(doc.body.textContent, /実機未確認/);
    assert.doesNotMatch(doc.body.textContent, /合格|成功しました|\bpass(ed)?\b/i);
  }
});

test('output: self-contained flat static shape, relative references only', () => {
  const files = listFiles(OUT);
  const frames = SCENARIOS.filter((scenario) => scenario.frame).length;
  assert.equal(files.filter((file) => file.startsWith('cases/')).length, SCENARIOS.length + frames);
  const allowed = new Set(['index.html', 'manifest.json', 'assets/fixture.css', 'assets/demo.css', 'assets/guard.js', 'assets/index.js']);
  for (const file of files) assert.ok(allowed.has(file) || /^cases\/[a-z0-9-]+\.html$/.test(file), file);
  assert.equal(readFileSync(join(OUT, 'assets/fixture.css'), 'utf8'), readFileSync(new URL('../probe/fixture.css', import.meta.url), 'utf8'));
  for (const file of files.filter((name) => name.endsWith('.html'))) {
    const doc = open(file);
    for (const element of doc.querySelectorAll('[src], [href], [action], [formaction], [srcset], [poster]')) {
      for (const name of ['src', 'href', 'action', 'formaction']) {
        const value = element.getAttribute(name);
        if (value === null) continue;
        assert.doesNotMatch(value, /^([a-z][a-z0-9+.-]*:|\/)/i, `${file}: ${name}=${value}`);
      }
      assert.equal(element.getAttribute('srcset'), null);
    }
    assert.equal(doc.querySelector('base'), null);
    assert.equal(doc.querySelector('img, video, audio, object, embed, link[rel=preload], link[rel=prefetch]'), null, file);
    assert.equal(doc.querySelectorAll('script:not([src])').length, 0, `${file}: inline script`);
    assert.equal(doc.querySelector('[onclick], [onload], [onerror], [onsubmit], [onfocus], [oninput], [onchange]'), null, file);
    assert.doesNotMatch(read(file), /javascript:/i);
  }
});

test('security: early restrictive CSP meta on every page', () => {
  for (const file of listFiles(OUT).filter((name) => name.endsWith('.html'))) {
    const html = read(file);
    const doc = open(file);
    const meta = doc.querySelector('meta[http-equiv="Content-Security-Policy" i]');
    assert.ok(meta, file);
    const head = [...doc.head.children];
    assert.ok(head.indexOf(meta) <= 1, `${file}: CSP must be first or after charset`);
    assert.ok(html.indexOf('Content-Security-Policy') < html.search(/<link|<script|<title/), `${file}: CSP before resources`);
    const directives = Object.fromEntries(meta.content.split(';').map((part) => part.trim().split(/\s+/)).filter((part) => part[0]).map(([name, ...values]) => [name, values.join(' ')]));
    assert.equal(directives['default-src'], "'none'");
    assert.equal(directives['script-src'], "'self'");
    assert.equal(directives['style-src'], "'self' 'unsafe-inline'");
    assert.equal(directives['connect-src'], "'none'");
    assert.equal(directives['form-action'], "'none'");
    assert.equal(directives['base-uri'], "'none'");
    assert.equal(directives['object-src'], "'none'");
    assert.equal(directives['frame-src'], doc.querySelector('iframe') ? "'self'" : "'none'", file);
    assert.equal(directives['img-src'], undefined);
    const firstScript = doc.querySelector('script');
    if (firstScript) {
      assert.ok(firstScript.getAttribute('src').endsWith('guard.js'));
      assert.equal(firstScript.hasAttribute('async') || firstScript.hasAttribute('defer') || firstScript.type === 'module', false);
    }
  }
});

test('security: guard script is registered first and blocks every submit path', () => {
  for (const file of listFiles(OUT).filter((name) => name.endsWith('.html'))) {
    const doc = open(file);
    const scripts = [...doc.querySelectorAll('script')];
    assert.match(scripts[0].getAttribute('src'), /(^|\/)assets\/guard\.js$|^\.\.\/assets\/guard\.js$/, file);
    assert.ok(doc.head.contains(scripts[0]), `${file}: guard in head`);
  }
  const guard = read('assets/guard.js');
  const dom = new JSDOM('<!doctype html><form id=f><input id=t><button id=b type=submit>x</button></form>', { runScripts: 'outside-only' });
  dom.window.eval(guard);
  const doc = dom.window.document;
  let prevented = null;
  doc.addEventListener('submit', (event) => { prevented = event.defaultPrevented; }, false);
  const event = new dom.window.Event('submit', { bubbles: true, cancelable: true });
  doc.getElementById('f').dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  assert.doesNotThrow(() => { doc.getElementById('f').submit(); doc.getElementById('f').requestSubmit(); });
  dom.window.close();
});

test('security: scripts have no storage, network, extension API or analyzer', () => {
  for (const file of ['assets/guard.js', 'assets/index.js']) {
    assert.doesNotMatch(read(file), /fetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|localStorage|sessionStorage|indexedDB|document\.cookie|\b(?:browser|chrome)\.|scanDocument|fillScanned|analyzer|eval\s*\(|new Function|import\s*\(|location\s*(=|\.)/, file);
  }
  for (const file of listFiles(OUT).filter((name) => name.endsWith('.html'))) {
    assert.doesNotMatch(read(file), /analyzer|scanDocument|fillScanned|autofill|simulate/i, file);
  }
});

test('fixture: #fixture holds the canonical markup byte-equivalent after parsing', () => {
  for (const scenario of SCENARIOS) {
    const entry = entryOf(scenario.id);
    const file = scenario.frame ? entry.framePage : entry.page;
    const doc = open(file);
    const expected = new JSDOM(`<!doctype html><body><div id=fixture>${scenario.html}</div>`).window.document.getElementById('fixture');
    const fixture = doc.getElementById('fixture');
    if (EXPANDED[scenario.id]) {
      const trim = (root) => { for (const option of [...root.querySelectorAll('#prefecture option')].slice(1)) option.remove(); };
      trim(fixture); trim(expected);
    }
    assert.equal(fixture.innerHTML, expected.innerHTML, scenario.id);
    assert.deepEqual([...fixture.querySelectorAll(CONTROLS)].map(signature), [...expected.querySelectorAll(CONTROLS)].map(signature), scenario.id);
    assert.equal(doc.querySelectorAll('#fixture').length, 1);
    assert.equal(doc.querySelectorAll(CONTROLS).length, expected.querySelectorAll(CONTROLS).length, `${scenario.id}: no controls outside #fixture`);
    assert.equal(fixture.querySelectorAll('[action], [method]').length, 0);
  }
});

test('demo: expanded prefecture selects list all 47 unique enabled prefectures from the data index', () => {
  assert.equal(NATIONWIDE.length, 47);
  assert.equal(new Set(NATIONWIDE).size, 47);
  for (const [id, shape] of Object.entries(EXPANDED)) {
    const { select, placeholder, options } = prefectureOptions(id);
    assert.equal(select.options.length, 48, id);
    const original = new JSDOM(SCENARIOS.find((scenario) => scenario.id === id).html).window.document.getElementById('prefecture');
    assert.equal(placeholder.outerHTML, original.options[0].outerHTML, id);
    assert.equal(options.every((option) => !option.disabled), true, id);
    assert.deepEqual(select.getAttributeNames(), original.getAttributeNames(), id);
    if (shape === 'text-only' || shape === 'text') {
      assert.deepEqual(options.map((option) => option.textContent), NATIONWIDE, id);
      if (shape === 'text') assert.equal(options.every((option) => !option.hasAttribute('value')), true, id);
    }
    if (shape === 'text-only') {
      const values = options.map((option) => option.value);
      assert.equal(new Set(values).size, 47, id);
      for (const value of values) assert.doesNotMatch(value, JAPANESE, id);
      assert.deepEqual(values.slice(0, 1), ['hokkaido']);
      assert.equal(values[12], 'tokyo');
    }
    if (shape === 'value-only') {
      assert.deepEqual(options.map((option) => option.value), NATIONWIDE, id);
      const labels = options.map((option) => option.textContent);
      assert.equal(new Set(labels).size, 47, id);
      for (const label of labels) assert.doesNotMatch(label, JAPANESE, id);
      assert.deepEqual([labels[0], labels[12]], ['Hokkaido', 'Tokyo']);
    }
  }
});

test('demo: canonical scenarios are not mutated and unrelated/negative pages are unchanged', () => {
  for (const id of Object.keys(EXPANDED)) {
    assert.equal(new JSDOM(SCENARIOS.find((scenario) => scenario.id === id).html).window.document.querySelectorAll('#prefecture option').length <= 3, true, id);
  }
  for (const scenario of SCENARIOS.filter((item) => !EXPANDED[item.id])) {
    const page = readFileSync(join(OUT, scenario.frame ? entryOf(scenario.id).framePage : entryOf(scenario.id).page), 'utf8');
    const fixture = new JSDOM(page).window.document.getElementById('fixture').innerHTML;
    assert.equal(fixture, new JSDOM(`<div id=fixture>${scenario.html}</div>`).window.document.getElementById('fixture').innerHTML, scenario.id);
  }
  for (const id of NEGATIVE) assert.equal(prefectureOptions(id).select.options.length <= 3, true, id);
  assert.equal(prefectureOptions('option-prefecture-without-placeholder-is-nonempty').select.options.length, 2);
});

test('demo: expansion keeps case order, 107 entries and numeric navigation', async () => {
  assert.equal(SCENARIOS.length, 107);
  assert.equal(manifest.cases.length, 107);
  assert.deepEqual(manifest.cases.map((entry) => entry.id), SCENARIOS.map((scenario) => scenario.id));
  const numbered = join(ROOT, 'numbered');
  await buildRegistrationDemo({ outputDirectory: numbered, numberedNavigation: true });
  const doc = new JSDOM(readFileSync(join(numbered, 'cases', `${SCENARIOS[86].id}.html`), 'utf8')).window.document;
  assert.deepEqual([...doc.querySelectorAll('nav.toolbar a')].map((link) => link.getAttribute('href')), ['../index.html', '../86', '../88']);
  assert.match(doc.querySelector('.position').textContent, /87 \/ 107/);
});
