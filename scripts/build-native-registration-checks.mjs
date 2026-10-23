import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SCENARIOS } from '../tests/fixtures/registration-corpus.js';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const ALLOWED_EXTENSIONS = new Set(['.html', '.js', '.css', '.json']);
const BASE_COUNT = 107;
const TIMER_MS = 2000;
const LOG_PREFIX = 'IFXFIXTURE:';
const UTME = { number: 103, id: 'observed-semantic-utme-signup', path: 'jp/front/member/sign_up/registration.html' };
const FIELD_IDS = ['family', 'given', 'username', 'password'];

// Timer pages: literal copies of the corpus afterScan actions.
const TIMER_CHECKS = [
  { number: 63, id: 'stale-node-removed', ids: FIELD_IDS,
    action: "document.getElementById('given').remove();" },
  { number: 64, id: 'stale-label-text-changed', ids: FIELD_IDS,
    action: "document.querySelector('label[for=family]').textContent = '苗字';" },
  { number: 65, id: 'stale-type-changed-to-checkbox', ids: FIELD_IDS,
    action: "document.getElementById('username').type = 'checkbox';" },
  { number: 66, id: 'stale-disabled-after-scan', ids: FIELD_IDS,
    action: "document.getElementById('username').disabled = true;" },
  { number: 67, id: 'stale-value-entered-by-page-after-scan', ids: FIELD_IDS,
    action: "document.getElementById('family').value = '手入力';" },
  { number: 68, id: 'stale-login-field-added-after-scan', ids: [...FIELD_IDS, 'current'],
    action: "document.getElementById('signup').insertAdjacentHTML('beforeend', '<input id=current type=password autocomplete=current-password>');" },
];

// Listener pages: literal copies of the corpus arrange listeners, installed synchronously.
const LISTENER_CHECKS = [
  { number: 69, id: 'listener-page-fills-later-field-is-not-overwritten', ids: FIELD_IDS, expectedEvents: ['family:input', 'family:change'],
    install: "document.getElementById('family').addEventListener('input', function () { document.getElementById('given').value = '既存'; });" },
  { number: 70, id: 'listener-change-clears-earlier-written-field', ids: FIELD_IDS, expectedEvents: ['family:input', 'family:change', 'given:input', 'given:change'],
    install: "document.getElementById('given').addEventListener('change', function () { document.getElementById('family').value = ''; });" },
  { number: 71, id: 'listener-address-mutation-stops-with-partial-report', ids: ['family', 'postal', 'prefecture', 'city', 'town', 'password'],
    expectedEvents: ['family:input', 'family:change', 'town:input', 'town:change'],
    install: "document.getElementById('town').addEventListener('input', function () { document.getElementById('city').value = '既存'; });" },
  { number: 72, id: 'listener-events-fire-once-per-filled-field', ids: FIELD_IDS,
    expectedEvents: ['family:input', 'family:change', 'given:input', 'given:change', 'username:input', 'username:change'],
    install: '' },
];

const CHECKS = [...TIMER_CHECKS, ...LISTENER_CHECKS];

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

function assertNoSymlinkPath(path, label, allowMissing) {
  const parts = resolve(path).split(sep).filter(Boolean);
  let current = sep;
  for (const part of parts) {
    current = join(current, part);
    let stat;
    try { stat = lstatSync(current); } catch (error) {
      if (allowMissing && error.code === 'ENOENT') return;
      throw new Error(`${label} is not accessible: ${current}`);
    }
    if (stat.isSymbolicLink()) throw new Error(`${label} must not traverse a symlink: ${current}`);
  }
}

function readBase(directory) {
  const files = new Map();
  const walk = (relative) => {
    const absolute = relative ? join(directory, relative) : directory;
    for (const entry of readdirSync(absolute, { withFileTypes: true })) {
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      const stat = lstatSync(join(directory, child));
      if (stat.isSymbolicLink()) throw new Error(`base contains a symlink: ${child}`);
      if (stat.isDirectory()) walk(child);
      else if (stat.isFile()) {
        const extension = /\.[^./]+$/.exec(entry.name)?.[0];
        if (!ALLOWED_EXTENSIONS.has(extension)) throw new Error(`base contains a disallowed file type: ${child}`);
        files.set(child, readFileSync(join(directory, child)));
      } else throw new Error(`base contains a special file: ${child}`);
    }
  };
  walk('');
  return files;
}

function timerScript(check) {
  return `(function () {
  'use strict';
  var NUMBER = '${check.number}';
  var DELAY = ${TIMER_MS};
  var IDS = ${JSON.stringify(check.ids)};
  var log = document.getElementById('fixture-log');
  var sequence = 0;
  function record(event) {
    sequence += 1;
    var line = JSON.stringify({ fixture: NUMBER, event: event, sequence: sequence, now: performance.now() });
    log.textContent += line + '\\n';
    console.debug('${LOG_PREFIX}' + line);
  }
  function onField(event) {
    var id = event.target && event.target.id;
    record((IDS.indexOf(id) >= 0 ? id : 'other') + ':' + event.type);
  }
  function mutate() {
    ${check.action}
  }
  function arm() {
    record('dom-content-loaded');
    window.setTimeout(function () {
      mutate();
      record('mutation-applied');
    }, DELAY);
  }
  document.addEventListener('input', onField, true);
  document.addEventListener('change', onField, true);
  record('script-ready');
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arm);
  else arm();
})();
`;
}

function listenerScript(check) {
  return `(function () {
  'use strict';
  var NUMBER = '${check.number}';
  var IDS = ${JSON.stringify(check.ids)};
  var log = document.getElementById('fixture-log');
  var sequence = 0;
  function record(event) {
    sequence += 1;
    var line = JSON.stringify({ fixture: NUMBER, event: event, sequence: sequence, now: performance.now() });
    log.textContent += line + '\\n';
    console.debug('${LOG_PREFIX}' + line);
  }
  record('script-ready');
${check.install ? `  ${check.install}\n` : ''}  IDS.forEach(function (id) {
    var element = document.getElementById(id);
    ['input', 'change'].forEach(function (type) {
      element.addEventListener(type, function () { record(id + ':' + type); });
    });
  });
  record('listeners-installed');
})();
`;
}

function noteSection(text) {
  return `<section id="coverage-note"><h2>実機補助確認</h2><p>${escapeHtml(text)}</p></section>`;
}

function supplementPage(base, { attributes, note, withLog, script }) {
  let html = base.replace(/(href|src)="\.\.\/([^"]*)"/g, '$1="/$2"');
  if (/(?:href|src)="(?!\/)/.test(html)) throw new Error('unresolved relative resource link');
  const replaceOnce = (pattern, replacement, what) => {
    if ((html.match(pattern) || []).length !== 1) throw new Error(`base page shape changed: ${what}`);
    html = html.replace(pattern, () => replacement);
  };
  replaceOnce(/<section id="coverage-note">[\s\S]*?<\/section>/, noteSection(note), 'coverage note');
  replaceOnce(/<body /, `<body ${attributes} `, 'body');
  if (withLog) {
    replaceOnce(/<\/main><\/body>/, `<section class="meta" id="native-log"><h2>ネイティブ確認ログ</h2><p class="hint">イベント名と固定欄IDのみ。生成値は記録しません。</p><pre id="fixture-log"></pre></section></main><script src="/checks/assets/${script}.js"></script></body>`, 'main end');
  }
  return html;
}

function prefectureNames() {
  const names = JSON.parse(readFileSync(here('../extension/data/index.json'), 'utf8')).files.map((file) => file.prefecture);
  if (names.length !== 47 || new Set(names).size !== 47 || names.some((name) => typeof name !== 'string' || name === '')) {
    throw new Error('data index must list 47 unique prefectures');
  }
  return names;
}

export async function buildNativeRegistrationChecks({ baseDirectory, outputDirectory } = {}) {
  if (!baseDirectory || typeof baseDirectory !== 'string') throw new Error('baseDirectory is required');
  if (!outputDirectory || typeof outputDirectory !== 'string') throw new Error('outputDirectory is required');
  const base = resolve(baseDirectory);
  const output = resolve(outputDirectory);
  assertNoSymlinkPath(base, 'base', false);
  if (!lstatSync(base).isDirectory()) throw new Error('base is not a directory');
  if (output === base || output.startsWith(base + sep)) throw new Error('output must not be inside base');
  if (base.startsWith(output + sep)) throw new Error('base must not be inside output');
  if (existsSync(output) || lstatSyncOrNull(output)) throw new Error(`output directory already exists: ${output}`);
  assertNoSymlinkPath(dirname(output), 'output parent', true);

  const files = readBase(base);
  const manifest = JSON.parse(files.get('manifest.json')?.toString('utf8') ?? 'null');
  if (!manifest || manifest.count !== BASE_COUNT || manifest.cases?.length !== BASE_COUNT) throw new Error(`base manifest must list ${BASE_COUNT} cases`);
  const casePage = (number, id) => {
    const entry = manifest.cases[number - 1];
    if (entry?.id !== id) throw new Error(`base case ${number} must be ${id}`);
    const page = files.get(entry.page);
    if (!page) throw new Error(`base page missing: ${entry.page}`);
    return page.toString('utf8');
  };

  const added = new Map();
  const names = prefectureNames();
  for (const check of CHECKS) {
    const timer = TIMER_CHECKS.includes(check);
    let page = supplementPage(casePage(check.number, check.id), {
      attributes: `data-native-check="${check.number}" data-native-mode="${timer ? 'timing-dependent' : 'listener'}"${timer ? ' data-native-timing-dependent="true"' : ''}`,
      note: timer
        ? `スキャン後の変化を、ページ読み込み(DOMContentLoaded)の${TIMER_MS}ミリ秒後に外部スクリプトで再現します。タイミング依存で、競合の成立は保証しません。この表示だけでは合格と判定しません。実行の有無はログ(#fixture-log)で確認します。`
        : 'ページ側リスナーを外部スクリプトで同期的に登録します。ログには固定の欄IDとイベント名のみを記録します。この表示だけでは合格と判定しません。',
      withLog: true,
      script: String(check.number),
    });
    if (check.number === 71) {
      const select = /(<select id=prefecture>)<option value="">選択してください<\/option><option>北海道<\/option><option>東京都<\/option>(<\/select>)/;
      if (!select.test(page)) throw new Error('base page shape changed: prefecture select');
      page = page.replace(select, (_, open, close) => `${open}<option value="">選択してください</option>${names.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('')}${close}`);
    }
    added.set(`checks/${check.number}.html`, page);
    added.set(`checks/assets/${check.number}.js`, timer ? timerScript(check) : listenerScript(check));
  }
  added.set(UTME.path, supplementPage(casePage(UTME.number, UTME.id), {
    attributes: `data-native-check="${UTME.number}" data-native-mode="url-branch"`,
    note: '接続元URLのパスが /sign_up/ を含む分岐を、実際のURLで確認するための補助ページです。入力値の上書きは自動テスト専用で、この表示だけでは合格と判定しません。',
    withLog: false,
  }));

  const unitOnly = SCENARIOS.map((scenario, index) => ({ scenario, number: index + 1 }))
    .filter(({ scenario }) => (scenario.url || scenario.values) && scenario.id !== UTME.id)
    .map(({ scenario, number }) => ({ number, id: scenario.id, reasons: [scenario.url && 'origin', scenario.values && 'candidate-values'].filter(Boolean), native: false, nativePass: false }));
  if (unitOnly.length !== 6) throw new Error(`expected 6 unit-only origin/candidate cases, found ${unitOnly.length}`);
  added.set('native-checks.json', `${JSON.stringify({
    schema: 1,
    kind: 'native-supplemental-checks',
    baseManifest: 'manifest.json',
    baseCount: BASE_COUNT,
    nativePassClaimed: false,
    logGate: {
      element: '#fixture-log',
      consolePrefix: LOG_PREFIX,
      note: 'Actual physical coverage is decided only from the recorded log. Final DOM alone does not prove the scan ran before the mutation.',
    },
    checks: [
      ...TIMER_CHECKS.map((check) => ({
        number: check.number, canonicalId: check.id, page: `checks/${check.number}.html`, script: `checks/assets/${check.number}.js`,
        mode: 'native-timing-dependent', timerMs: TIMER_MS, timerAnchor: 'DOMContentLoaded', guaranteedRace: false, nativePass: false,
        requiredLogEvents: ['script-ready', 'dom-content-loaded', 'mutation-applied'], forbiddenBeforeMutation: 'field input/change events',
      })),
      ...LISTENER_CHECKS.map((check) => ({
        number: check.number, canonicalId: check.id, page: `checks/${check.number}.html`, script: `checks/assets/${check.number}.js`,
        mode: 'native-listener', nativePass: false,
        requiredLogEvents: ['script-ready', 'listeners-installed'], requiredFieldEvents: check.expectedEvents, fieldEventsNote: 'Events the real fill is expected to log when it runs; absence means the fill did not happen.',
      })),
      { number: UTME.number, canonicalId: UTME.id, page: UTME.path, mode: 'native-url-branch', urlPath: `/${UTME.path}`, nativePass: false, candidateValuesUnitOnly: true },
    ],
    unitOnly,
  }, null, 2)}\n`);

  for (const path of added.keys()) if (files.has(path)) throw new Error(`refusing to overwrite existing file: ${path}`);

  mkdirSync(dirname(output), { recursive: true });
  mkdirSync(output);
  try {
    for (const [relative, content] of [...files, ...added]) {
      const target = join(output, relative);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, { flag: 'wx' });
    }
  } catch (error) {
    rmSync(output, { recursive: true, force: true });
    throw error;
  }
  return { outputDirectory: output, baseFiles: files.size, addedFiles: [...added.keys()].sort() };
}

function lstatSyncOrNull(path) {
  try { return lstatSync(path); } catch { return null; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [base, target] = process.argv.slice(2);
  if (!base || !target || process.argv.length > 4) {
    console.error('usage: node scripts/build-native-registration-checks.mjs BASE_DIRECTORY NEW_OUTPUT_DIRECTORY');
    process.exit(2);
  }
  buildNativeRegistrationChecks({ baseDirectory: base, outputDirectory: target }).then(
    (result) => console.log(`copied ${result.baseFiles} base files, added ${result.addedFiles.length} at ${result.outputDirectory}`),
    (error) => { console.error(error.message); process.exit(1); },
  );
}
