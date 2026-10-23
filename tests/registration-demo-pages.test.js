import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, existsSync, lstatSync, mkdirSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { JSDOM } from 'jsdom';
import { SCENARIOS, CATEGORIES, DEFAULT_VALUES } from './fixtures/registration-corpus.js';
import { buildRegistrationDemo } from '../scripts/build-registration-demo.mjs';
import { SOURCES, SCRIPT, ROOT, OUT, read, manifest, entryOf, JAPANESE, listFiles, open, isAuto } from './helpers/registration-demo.js';

test('fixture: nothing is injected into candidate forms and chrome stays neutral', () => {
  for (const scenario of SCENARIOS) {
    const doc = open(entryOf(scenario.id).page);
    for (const form of doc.querySelectorAll('form')) {
      assert.equal(form.closest('#fixture') !== null || scenario.frame, true, scenario.id);
    }
    const toolbar = doc.querySelector('nav.toolbar');
    assert.ok(toolbar);
    assert.doesNotMatch(toolbar.textContent, /登録|会員|サインアップ|ユーザー名|パスワード|メール|住所|氏名/, scenario.id);
    assert.equal(doc.querySelector('#fixture').closest('nav, header'), null);
    assert.equal(toolbar.querySelector('form, input, button, select, textarea'), null);
  }
});

test('fixture: existing consent and prefilled state is untouched', () => {
  const hatena = open(entryOf('observed-hatena-username-webauthn-new-password').page);
  assert.equal(hatena.getElementById('announce').checked, true);
  assert.equal(hatena.getElementById('country').value, 'JP');
  const uniqlo = open(entryOf('observed-uniqlo-postal-tel-birthday-tel-without-new-password').page);
  assert.equal(uniqlo.getElementById('other').checked, true);
  assert.equal(uniqlo.getElementById('newsletter').checked, true);
});

test('expectations: mapped from canonical expect, with no values or secrets', () => {
  for (const scenario of SCENARIOS) {
    const entry = entryOf(scenario.id);
    const doc = open(entry.page);
    const panel = doc.getElementById('expected');
    assert.ok(panel, scenario.id);
    assert.equal(panel.dataset.scanOk, String(scenario.expect.scan.ok));
    assert.equal(panel.dataset.scanReason ?? '', scenario.expect.scan.reason ?? '');
    assert.equal(panel.dataset.fillOk ?? '', scenario.expect.fill ? String(scenario.expect.fill.ok) : '');
    assert.equal(panel.dataset.fillReason ?? '', scenario.expect.fill?.reason ?? '');
    assert.deepEqual(entry.expected.scan, scenario.expect.scan);
    assert.deepEqual(entry.expected.scanSkipped ?? null, scenario.expect.scanSkipped ?? null);
    assert.deepEqual(entry.expected.fillSkipped ?? null, scenario.expect.fillSkipped ?? null);
    assert.equal('values' in entry.expected, false);
    assert.match(panel.textContent, JAPANESE);
    const settings = doc.getElementById('settings');
    assert.ok(settings, scenario.id);
    assert.equal(settings.dataset.fillPassword, String(Boolean(scenario.options?.fillPassword)));
    assert.equal(settings.dataset.fillTel, String(Boolean(scenario.options?.fillTel)));
    assert.deepEqual(entry.options, { fillPassword: Boolean(scenario.options?.fillPassword), fillTel: Boolean(scenario.options?.fillTel) });
  }
});

test('secrets: default values and credentials never appear in any output file', () => {
  const secrets = [DEFAULT_VALUES.tel, 'SENTINEL', DEFAULT_VALUES.password, 'taro-abc123', 'taro:secret@'];
  for (const file of listFiles(OUT)) {
    const text = read(file);
    for (const secret of secrets) assert.equal(text.includes(secret), false, `${file}: ${secret}`);
  }
});

test('coverage: conditional cases are labelled auto-test-only, never faked', () => {
  assert.deepEqual(manifest.coverageModes.sort(), ['auto-test-only', 'manual-frame', 'manual-static']);
  for (const scenario of SCENARIOS) {
    const entry = entryOf(scenario.id);
    const doc = open(entry.page);
    const notice = doc.getElementById('coverage-note');
    if (scenario.frame) {
      assert.equal(entry.coverage, 'manual-frame');
      assert.equal(entry.readiness, 'ready');
      assert.equal(doc.querySelectorAll('form').length, 0, 'top page has no form');
      const frame = doc.querySelector('#fixture iframe');
      assert.equal(frame.getAttribute('src'), `../${entry.framePage}`);
      assert.ok(existsSync(join(OUT, entry.framePage)));
      assert.ok(open(entry.framePage).querySelector('#fixture form'));
      assert.equal(doc.querySelector('script').getAttribute('src'), '../assets/guard.js');
    } else if (isAuto(scenario)) {
      assert.equal(entry.coverage, 'auto-test-only', scenario.id);
      assert.equal(entry.readiness, 'auto-test-only');
      assert.match(notice.textContent, /自動テスト専用/);
      assert.deepEqual(entry.autoReasons, [scenario.url && 'origin', scenario.values && 'values', scenario.afterScan && 'after-scan', scenario.arrange && 'listener'].filter(Boolean));
      if (scenario.expect.scan.reason === 'stale' || scenario.expect.fill?.reason === 'stale') assert.doesNotMatch(doc.body.textContent, /再現(済|され)/);
    } else {
      assert.equal(entry.coverage, 'manual-static');
      assert.equal(entry.readiness, 'ready');
      assert.equal(notice, null);
    }
  }
  const counts = { 'auto-test-only': 0 };
  for (const entry of manifest.cases) if (entry.coverage === 'auto-test-only') counts['auto-test-only'] += 1;
  assert.equal(counts['auto-test-only'], SCENARIOS.filter((scenario) => isAuto(scenario) && !scenario.frame).length);
});

test('provenance: observed and derived cases name their sources without claiming real-site results', () => {
  for (const scenario of SCENARIOS.filter((item) => item.evidence.sourceId)) {
    const text = open(entryOf(scenario.id).page).body.textContent;
    const source = SOURCES.sources.find((item) => item.id === scenario.evidence.sourceId);
    assert.ok(text.includes(source.url), scenario.id);
    assert.match(text, scenario.evidence.kind === 'source-observed' ? /実サイトの公開DOM/ : /観測を基にした派生/);
    assert.match(text, /実サイトでの動作確認ではありません|実サイトの結果ではありません/);
  }
  for (const scenario of SCENARIOS.filter((item) => item.evidence.kind === 'synthetic')) {
    assert.match(open(entryOf(scenario.id).page).body.textContent, /合成/);
  }
});

test('navigation: previous, next and back links are relative and consistent', () => {
  manifest.cases.forEach((entry, position) => {
    const doc = open(entry.page);
    const nav = doc.querySelector('nav.toolbar');
    const hrefs = [...nav.querySelectorAll('a')].map((link) => link.getAttribute('href'));
    assert.ok(hrefs.includes('../index.html'));
    const previous = manifest.cases[position - 1];
    const next = manifest.cases[position + 1];
    assert.equal(hrefs.includes(previous ? `../${previous.page}` : '\0'), Boolean(previous));
    assert.equal(hrefs.includes(next ? `../${next.page}` : '\0'), Boolean(next));
  });
});

test('index: search without form, filters, count and clear work in jsdom', () => {
  const dom = new JSDOM(read('index.html'), { runScripts: 'outside-only' });
  dom.window.eval(read('assets/index.js'));
  const doc = dom.window.document;
  assert.equal(doc.querySelector('form'), null);
  assert.equal(doc.querySelector('meta[http-equiv="Content-Security-Policy" i]') !== null, true);
  const items = [...doc.querySelectorAll('li[data-id]')];
  const visible = () => items.filter((item) => !item.hidden).length;
  const count = doc.getElementById('count');
  const search = doc.getElementById('search');
  assert.equal(search.tagName, 'INPUT');
  assert.equal(visible(), SCENARIOS.length);
  assert.match(count.textContent, new RegExp(`${SCENARIOS.length}\\s*/\\s*${SCENARIOS.length}`));
  const fire = (element, type) => element.dispatchEvent(new dom.window.Event(type, { bubbles: true }));
  const category = doc.getElementById('category');
  category.value = 'telephone';
  fire(category, 'change');
  assert.equal(visible(), SCENARIOS.filter((scenario) => scenario.category === 'telephone').length);
  const provenance = doc.getElementById('provenance');
  provenance.value = 'observed';
  fire(provenance, 'change');
  assert.equal(visible(), 0);
  category.value = '';
  fire(category, 'change');
  assert.equal(visible(), SCENARIOS.filter((scenario) => scenario.evidence.kind === 'source-observed').length);
  provenance.value = '';
  fire(provenance, 'change');
  search.value = 'HATENA';
  fire(search, 'input');
  const expectedHits = items.filter((item) => item.dataset.search.includes('hatena')).length;
  assert.ok(expectedHits >= 2);
  assert.equal(visible(), expectedHits);
  search.value = 'zzzz-no-such-case';
  fire(search, 'input');
  assert.equal(visible(), 0);
  assert.match(count.textContent, /0/);
  doc.getElementById('clear').click();
  assert.equal(visible(), SCENARIOS.length);
  assert.equal(search.value, '');
  assert.equal(category.value, '');
  assert.equal(provenance.value, '');
  dom.window.close();
});

test('index: every category option exists and a categories-by-provenance legend is present', () => {
  const doc = open('index.html');
  const options = [...doc.querySelectorAll('#category option')].map((option) => option.value).filter(Boolean);
  assert.deepEqual(options.sort(), [...new Set(SCENARIOS.map((scenario) => scenario.category))].sort());
  assert.deepEqual([...doc.querySelectorAll('#provenance option')].map((option) => option.value).filter(Boolean).sort(), ['derived', 'observed', 'synthetic']);
  assert.match(doc.body.textContent, /実機未確認/);
});

test('builder: refuses an existing output directory, via API and CLI', async () => {
  const existing = join(ROOT, 'existing');
  mkdirSync(existing);
  await assert.rejects(() => buildRegistrationDemo({ outputDirectory: existing }));
  await assert.rejects(() => buildRegistrationDemo({ outputDirectory: OUT }));
  assert.notEqual(spawnSync(process.execPath, [SCRIPT, existing]).status, 0);
  assert.notEqual(spawnSync(process.execPath, [SCRIPT]).status, 0);
  const fresh = join(ROOT, 'cli');
  const run = spawnSync(process.execPath, [SCRIPT, fresh], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(listFiles(fresh).length, listFiles(OUT).length);
});

test('builder: invalid ids cannot traverse paths and hostile text is escaped', async () => {
  const base = SCENARIOS.find((scenario) => !scenario.frame);
  for (const id of ['../evil-case', 'a/b-c', 'evil', 'Evil-Case', 'a-b.html', '']) {
    const target = join(ROOT, `bad-${Math.abs(id.length * 31 + id.charCodeAt(0) || 0)}`);
    await assert.rejects(() => buildRegistrationDemo({ outputDirectory: target, scenarios: [{ ...base, id }], titles: { [id]: 'x' } }), undefined, id);
    assert.equal(existsSync(target), false, `${id}: leftover output`);
    assert.equal(existsSync(join(ROOT, 'evil-case.html')), false);
  }
  const hostile = join(ROOT, 'hostile');
  const title = '<img src=x onerror=alert(1)>"&</script><script>alert(2)</script>';
  await buildRegistrationDemo({ outputDirectory: hostile, scenarios: [{ ...base, id: 'hostile-case' }], titles: { 'hostile-case': title } });
  const page = readFileSync(join(hostile, 'cases/hostile-case.html'), 'utf8');
  const doc = new JSDOM(page).window.document;
  assert.equal(doc.querySelector('h1').textContent, title);
  assert.equal(doc.querySelector('img'), null);
  assert.equal(doc.querySelectorAll('script:not([src])').length, 0);
  assert.equal(JSON.parse(readFileSync(join(hostile, 'manifest.json'), 'utf8')).cases[0].title, title);
  assert.equal(new JSDOM(readFileSync(join(hostile, 'index.html'), 'utf8')).window.document.querySelector('img'), null);
});

test('builder: missing Japanese title fails the build instead of guessing', async () => {
  const base = SCENARIOS[0];
  await assert.rejects(() => buildRegistrationDemo({ outputDirectory: join(ROOT, 'untitled'), scenarios: [{ ...base, id: 'untitled-case' }] }));
  assert.equal(existsSync(join(ROOT, 'untitled')), false);
});
