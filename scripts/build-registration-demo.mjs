import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SCENARIOS as CANONICAL } from '../tests/fixtures/registration-corpus.js';
import {
  TITLES, CATEGORY_LABELS, PROVENANCE_LABELS, ROLE_LABELS, SCAN_REASONS, FILL_REASONS, SKIP_REASONS, AUTO_REASON_LABELS,
} from '../probe/registration-demo/catalog.mjs';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)+$/;
const PROVENANCE = { 'source-observed': 'observed', 'source-derived': 'derived', synthetic: 'synthetic' };
const STATUS = '実機未確認';
const COVERAGE_MODES = ['manual-static', 'manual-frame', 'auto-test-only'];
const CSP = (frameSrc) => `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-src ${frameSrc}`;

const PREFECTURE_ENGLISH = ['Hokkaido', 'Aomori', 'Iwate', 'Miyagi', 'Akita', 'Yamagata', 'Fukushima', 'Ibaraki', 'Tochigi', 'Gunma', 'Saitama', 'Chiba', 'Tokyo', 'Kanagawa', 'Niigata', 'Toyama', 'Ishikawa', 'Fukui', 'Yamanashi', 'Nagano', 'Gifu', 'Shizuoka', 'Aichi', 'Mie', 'Shiga', 'Kyoto', 'Osaka', 'Hyogo', 'Nara', 'Wakayama', 'Tottori', 'Shimane', 'Okayama', 'Hiroshima', 'Yamaguchi', 'Tokushima', 'Kagawa', 'Ehime', 'Kochi', 'Fukuoka', 'Saga', 'Nagasaki', 'Kumamoto', 'Oita', 'Miyazaki', 'Kagoshima', 'Okinawa'];
const EXPANDED_PREFECTURE_SELECTS = {
  'address-japanese-labels-fill-whole-group': (name) => `<option>${name}</option>`,
  'address-autocomplete-tokens-fill-whole-group': (name) => `<option>${name}</option>`,
  'option-prefecture-matches-by-value-text': (name, english) => `<option value="${english.toLowerCase()}">${name}</option>`,
  'option-prefecture-matches-by-option-value': (name, english) => `<option value="${name}">${english}</option>`,
};

function expandPrefectures(scenario) {
  const option = EXPANDED_PREFECTURE_SELECTS[scenario.id];
  if (!option) return scenario.html;
  const names = JSON.parse(readFileSync(here('../extension/data/index.json'), 'utf8')).files.map((file) => file.prefecture);
  if (names.length !== 47 || new Set(names).size !== 47) throw new Error('data index must list 47 unique prefectures');
  const expanded = scenario.html.replace(/(<select id=prefecture[^>]*>)(<option value="">[^<]*<\/option>)[\s\S]*?(<\/select>)/, (_, open, placeholder, close) => open + placeholder + names.map((name, index) => option(escapeHtml(name), escapeHtml(PREFECTURE_ENGLISH[index]))).join('') + close);
  if (expanded === scenario.html) throw new Error(`${scenario.id}: prefecture select not found`);
  return expanded;
}

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

function head(title, root, frameSrc) {
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP(frameSrc)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="${root}assets/fixture.css"><link rel="stylesheet" href="${root}assets/demo.css">
<script src="${root}assets/guard.js"></script></head>`;
}

function autoReasons(scenario) {
  return [scenario.url && 'origin', scenario.values && 'values', scenario.afterScan && 'after-scan', scenario.arrange && 'listener'].filter(Boolean);
}

function coverageOf(scenario) {
  if (scenario.frame) return { coverage: 'manual-frame', readiness: 'ready', autoReasons: [] };
  const reasons = autoReasons(scenario);
  return reasons.length
    ? { coverage: 'auto-test-only', readiness: 'auto-test-only', autoReasons: reasons }
    : { coverage: 'manual-static', readiness: 'ready', autoReasons: [] };
}

function describeExpected(expect) {
  const lines = [];
  const roles = (list) => list.map((role) => ROLE_LABELS[role] ?? role).join('、');
  const skipped = (list) => list.map((item) => {
    const [target, reason] = item.split(':');
    return `${target}(${SKIP_REASONS[reason] ?? reason})`;
  }).join('、');
  if (expect.scan.ok) lines.push(`検出される役割: ${roles(expect.scan.roles)}`);
  else lines.push(`検出結果: ${SCAN_REASONS[expect.scan.reason] ?? expect.scan.reason}`);
  if (expect.scanSkipped) lines.push(`検出時に見送る欄: ${skipped(expect.scanSkipped)}`);
  if (expect.scan.ok && expect.fill) {
    lines.push(expect.fill.ok ? '入力処理: 正常に完了' : `入力処理: ${FILL_REASONS[expect.fill.reason] ?? expect.fill.reason}`);
    if (expect.filled) lines.push(`書き込む役割: ${expect.filled.length ? roles(expect.filled) : 'なし'}`);
    if (expect.fillSkipped) lines.push(`入力時に見送る欄: ${skipped(expect.fillSkipped)}`);
  }
  return lines;
}

function expectedOf(expect) {
  const out = { scan: expect.scan };
  for (const key of ['scanSkipped', 'fill', 'filled', 'fillSkipped']) if (expect[key] !== undefined) out[key] = expect[key];
  return out;
}

function provenanceNote(scenario, sources) {
  const kind = scenario.evidence.kind;
  if (kind === 'synthetic') return '<p>合成: この構造は検証のために作った合成フィクスチャです。実サイトの結果ではありません。</p>';
  const source = sources.get(scenario.evidence.sourceId);
  if (!source) throw new Error(`${scenario.id}: unknown source ${scenario.evidence.sourceId}`);
  const lead = kind === 'source-observed'
    ? '観測: 実サイトの公開DOMを読み取り専用で観測した構造を再現しています。'
    : '派生: 観測を基にした派生フィクスチャです。実サイトに存在する構造ではありません。';
  return `<p>${lead}</p><p class="hint">元サイト: <code>${escapeHtml(source.url)}</code></p><p class="hint">これは実サイトでの動作確認ではありません。</p>`;
}

function renderCase(entry, scenario, position, all, sources, numberedNavigation) {
  const previous = all[position - 1];
  const next = all[position + 1];
  const link = (target, number, label) => (target ? `<a href="../${numberedNavigation ? number : target.page}">${label}</a>` : '');
  const options = entry.options;
  const onOff = (flag) => (flag ? '有効' : '無効');
  const frame = scenario.frame;
  const fixture = frame
    ? `<iframe src="../${entry.framePage}" title="埋め込みフレーム"></iframe>`
    : expandPrefectures(scenario);
  const expected = entry.expected;
  const panelAttributes = [
    `data-scan-ok="${expected.scan.ok}"`,
    expected.scan.reason ? `data-scan-reason="${escapeHtml(expected.scan.reason)}"` : '',
    expected.fill ? `data-fill-ok="${expected.fill.ok}"` : '',
    expected.fill?.reason ? `data-fill-reason="${escapeHtml(expected.fill.reason)}"` : '',
  ].filter(Boolean).join(' ');
  const expectedHeading = entry.coverage === 'auto-test-only' ? '期待結果(jsdom自動テストでの期待のみ)' : '期待結果';
  const coverage = entry.coverage === 'auto-test-only'
    ? `<section id="coverage-note"><h2>自動テスト専用</h2><p>この静的ページは初期DOMだけを表示します。次の条件は手動では再現していません: ${entry.autoReasons.map((reason) => escapeHtml(AUTO_REASON_LABELS[reason])).join('、')}。</p></section>`
    : frame
      ? '<section id="coverage-note"><h2>フレーム確認</h2><p>フォームは同一オリジンの子フレーム内にあり、このページ自体にはフォームがありません。</p></section>'
      : '';
  return `${head(scenario.documentTitle || entry.title, '../', frame ? "'self'" : "'none'")}
<body data-provenance="${entry.provenance}" data-category="${escapeHtml(entry.category)}"><main>
<nav class="toolbar" aria-label="ケース移動"><a href="../index.html">一覧へ</a>${link(previous, position, '前へ')}${link(next, position + 2, '次へ')}<span class="position">${position + 1} / ${all.length}</span></nav>
<header><h1>${escapeHtml(entry.title)}</h1><p class="subtitle"><code>${escapeHtml(entry.id)}</code></p>
<div class="actions"><span class="badge">${PROVENANCE_LABELS[entry.provenance]}</span><span class="badge">${escapeHtml(CATEGORY_LABELS[entry.category] ?? entry.category)}</span><span class="badge">${STATUS}</span></div></header>
<p class="notice">合成データ専用。入力値は送信・保存しません。</p>
${coverage}
<div id="fixture">${fixture}</div>
<details><summary>期待結果と条件</summary>
<section class="meta" id="provenance-note"><h2>由来</h2>${provenanceNote(scenario, sources)}</section>
<section class="meta" id="settings" data-fill-password="${options.fillPassword}" data-fill-tel="${options.fillTel}"><h2>必要な設定</h2><dl><dt>パスワード入力</dt><dd>${onOff(options.fillPassword)}</dd><dt>電話番号入力</dt><dd>${onOff(options.fillTel)}</dd></dl></section>
<section class="meta" id="expected" ${panelAttributes}><h2>${expectedHeading}</h2><ul>${describeExpected(scenario.expect).map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul><p class="hint">実機結果: ${STATUS}</p></section>
</details>
</main></body></html>
`;
}

function renderFrame(entry, scenario) {
  return `${head(entry.title, '../', "'none'")}
<body><main><div id="fixture">${scenario.html}</div></main></body></html>
`;
}

function renderIndex(entries, sources, numberedNavigation) {
  const categories = [...new Set(entries.map((entry) => entry.category))];
  const items = entries.map((entry, position) => {
    const search = [entry.id, entry.title, entry.category, CATEGORY_LABELS[entry.category] ?? '', entry.sourceId ?? ''].join(' ').toLowerCase();
    const coverage = entry.coverage === 'auto-test-only' ? '<span class="badge">自動テスト専用</span>' : '';
    return `<li data-id="${escapeHtml(entry.id)}" data-category="${escapeHtml(entry.category)}" data-provenance="${entry.provenance}" data-search="${escapeHtml(search)}"><a href="${numberedNavigation ? position + 1 : entry.page}"><span class="title">${position + 1}. ${escapeHtml(entry.title)}</span><span class="tags"><span class="badge">${PROVENANCE_LABELS[entry.provenance]}</span><span class="badge">${escapeHtml(CATEGORY_LABELS[entry.category] ?? entry.category)}</span>${coverage}<span class="badge">${STATUS}</span></span></a></li>`;
  }).join('\n');
  return `${head('登録フォーム検証ケース一覧', '', "'none'")}
<body><main>
<header><h1>登録フォーム検証ケース一覧</h1><p class="subtitle">ローカル検証用の静的フィクスチャ(合成データのみ)。実機結果はすべて${STATUS}です。</p></header>
<p class="notice">観測元 ${sources.size} 件の公開DOMを基にした構造と合成ケースの一覧です。実サイトや拡張機能の動作確認結果ではありません。</p>
<div class="filters">
<label>検索<input id="search" type="search" autocomplete="off"></label>
<label>分類<select id="category"><option value="">すべて</option>${categories.map((category) => `<option value="${escapeHtml(category)}">${escapeHtml(CATEGORY_LABELS[category] ?? category)}</option>`).join('')}</select></label>
<label>由来<select id="provenance"><option value="">すべて</option><option value="observed">観測</option><option value="derived">派生</option><option value="synthetic">合成</option></select></label>
</div>
<div class="actions"><button id="clear" type="button" class="secondary">条件をクリア</button><p id="count" class="hint" role="status">${entries.length} / ${entries.length} 件</p></div>
<ul class="cases">
${items}
</ul>
</main><script src="assets/index.js"></script></body></html>
`;
}

function validate(scenarios, titles) {
  const seen = new Set();
  for (const scenario of scenarios) {
    if (typeof scenario.id !== 'string' || !ID_PATTERN.test(scenario.id)) throw new Error(`invalid scenario id: ${JSON.stringify(scenario.id)}`);
    if (seen.has(scenario.id)) throw new Error(`duplicate scenario id: ${scenario.id}`);
    seen.add(scenario.id);
    if (!Object.hasOwn(titles, scenario.id) || typeof titles[scenario.id] !== 'string' || titles[scenario.id] === '') {
      throw new Error(`${scenario.id}: missing Japanese title`);
    }
    if (!PROVENANCE[scenario.evidence?.kind]) throw new Error(`${scenario.id}: unknown evidence kind`);
  }
}

export async function buildRegistrationDemo({ outputDirectory, scenarios = CANONICAL, titles = {}, numberedNavigation = false } = {}) {
  if (!outputDirectory || typeof outputDirectory !== 'string') throw new Error('outputDirectory is required');
  const output = resolve(outputDirectory);
  const allTitles = { ...TITLES, ...titles };
  validate(scenarios, allTitles);
  const sourceList = JSON.parse(readFileSync(here('../tests/fixtures/registration-sources.json'), 'utf8')).sources;
  const sources = new Map(sourceList.map((source) => [source.id, source]));

  const entries = scenarios.map((scenario) => ({
    id: scenario.id,
    title: allTitles[scenario.id],
    category: scenario.category,
    provenance: PROVENANCE[scenario.evidence.kind],
    sourceId: scenario.evidence.sourceId ?? null,
    status: STATUS,
    page: `cases/${scenario.id}.html`,
    ...(scenario.frame ? { framePage: `cases/${scenario.id}-child.html` } : {}),
    ...coverageOf(scenario),
    options: { fillPassword: Boolean(scenario.options?.fillPassword), fillTel: Boolean(scenario.options?.fillTel) },
    expected: expectedOf(scenario.expect),
  }));
  const files = new Map([
    ['index.html', renderIndex(entries, sources, numberedNavigation)],
    ['manifest.json', `${JSON.stringify({ schema: 1, status: STATUS, count: entries.length, coverageModes: COVERAGE_MODES, cases: entries }, null, 2)}\n`],
    ['assets/fixture.css', readFileSync(here('../probe/fixture.css'), 'utf8')],
    ['assets/demo.css', readFileSync(here('../probe/registration-demo/assets/demo.css'), 'utf8')],
    ['assets/guard.js', readFileSync(here('../probe/registration-demo/assets/guard.js'), 'utf8')],
    ['assets/index.js', readFileSync(here('../probe/registration-demo/assets/index.js'), 'utf8')],
  ]);
  entries.forEach((entry, position) => {
    files.set(entry.page, renderCase(entry, scenarios[position], position, entries, sources, numberedNavigation));
    if (entry.framePage) files.set(entry.framePage, renderFrame(entry, scenarios[position]));
  });

  if (existsSync(output) || isLink(output)) throw new Error(`output directory already exists: ${output}`);
  mkdirSync(dirname(output), { recursive: true });
  mkdirSync(output);
  for (const [relative, content] of files) {
    const target = join(output, relative);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, { flag: 'wx' });
  }
  return { outputDirectory: output, count: entries.length, files: [...files.keys()].sort() };
}

function isLink(path) {
  try { return lstatSync(path).isSymbolicLink(); } catch { return false; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const target = process.argv[2];
  const flag = process.argv[3];
  if (!target || process.argv.length > 4 || (flag !== undefined && flag !== '--numbered-navigation')) {
    console.error('usage: node scripts/build-registration-demo.mjs NEW_OUTPUT_DIRECTORY [--numbered-navigation]');
    process.exit(2);
  }
  buildRegistrationDemo({ outputDirectory: target, numberedNavigation: flag === '--numbered-navigation' }).then(
    (result) => console.log(`built ${result.count} cases (${result.files.length} files) at ${result.outputDirectory}`),
    (error) => { console.error(error.message); process.exit(1); },
  );
}
