// The scripts of the two workflows, run as written there, and what may start the slow or publishing jobs.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const workflow = name => fs.readFileSync(path.join(root, `.github/workflows/${name}.yaml`), 'utf8');
const deployment = workflow('deployment'), integration = workflow('integration');
const job = (source, name) => source.split(/^(?= {2}[a-z][a-z-]*:\n)/m).find(part => part.startsWith(`  ${name}:\n`));
const steps = part => part.split(/^(?= {6}- name: )/m).slice(1);
const step = (part, name) => steps(part).find(text => text.includes(`      - name: ${name}\n`));
const unindent = text => text.replaceAll(/^ {10}/gm, '');
const script = text => unindent(text.match(/\n {8}run: \|\n((?:(?: {10}[^\n]*)?\n)+)/)[1]);
const python = text => unindent(text.match(/<<'PY'\n([\s\S]*?)\n +PY\n/)[1]);

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'ifakerx-workflows-'));
after(() => fs.rmSync(temporary, { recursive: true, force: true }));
function write(filename, content) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, content);
}

// One repository serves every gate case. Its tags are written as packed refs, and its commits with plumbing, which runs no hook.
const repository = path.join(temporary, 'gate');
const gitEnvironment = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid' };
fs.mkdirSync(repository);
function git(...args) {
  const result = spawnSync('git', args, { cwd: repository, encoding: 'utf8', env: gitEnvironment });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
git('init', '-q');
function commit(files) {
  for (const name of files) write(path.join(repository, name), `${name}\n`);
  if (files.length) git('add', '--', ...files);
  return git('commit-tree', git('write-tree'), '-m', 'test');
}
const base = commit([]);

function runGate({ version = '1.2.0', configured = version, tags = [], event = 'push', branch = 'master', before = '', head = base }) {
  const output = path.join(repository, 'output');
  fs.rmSync(output, { force: true });
  write(path.join(repository, 'VERSION'), `${version}\n`);
  write(path.join(repository, 'release/config.json'), JSON.stringify({ version: configured }));
  write(path.join(repository, '.git/packed-refs'), tags.toSorted().map(tag => `${'1'.repeat(40)} refs/tags/${tag}\n`).join(''));
  const result = spawnSync('python3', ['-'], { cwd: repository, input: python(job(deployment, 'check-release')), encoding: 'utf8',
    env: { ...gitEnvironment, GITHUB_OUTPUT: output, GITHUB_EVENT_NAME: event, GITHUB_REF_NAME: branch, GITHUB_SHA: head, BEFORE_SHA: before } });
  return { status: result.status, output: fs.existsSync(output) ? Object.fromEntries(fs.readFileSync(output, 'utf8').trim().split('\n').map(line => line.split('='))) : null };
}

const deploy = { should_deploy: 'true', should_tag: 'false', tag: '' };
const tagged = tag => ({ should_deploy: 'false', should_tag: 'true', tag });
const skipped = { should_deploy: 'false', should_tag: 'false', tag: '' };

test('a master push never uploads, and tags only a version strictly newer than every SemVer tag', () => {
  for (const [version, tags, expected] of [['1.1.0', ['v1.1.0'], skipped], ['1.0.9', ['v1.1.0'], skipped], ['1.1.1', ['v1.1.0'], tagged('v1.1.1')],
    ['1.10.0', ['v1.9.0', 'v1.2.0'], tagged('v1.10.0')], ['1.9.0', ['v1.10.0', 'v1.2.0'], skipped], ['1.1.0', ['1.1.0'], skipped],
    ['1.0.0', [], tagged('v1.0.0')], ['1.0.0', ['nightly', 'v9', 'v2.0.0-beta.1'], tagged('v1.0.0')]]) {
    assert.deepEqual(runGate({ version, tags }), { status: 0, output: expected }, `${version} after ${tags}`);
  }
});

test('a develop push uploads and never tags, whether or not the version is new', () => {
  for (const tags of [[], ['v1.2.0'], ['v9.0.0']]) assert.deepEqual(runGate({ branch: 'develop', tags }).output, deploy, `${tags}`);
});

test('a develop push of documentation alone is skipped, and every doubt uploads', () => {
  const run = (files, before) => {
    const parent = commit([]);
    return runGate({ branch: 'develop', before: before ?? parent, head: commit(files) }).output;
  };
  assert.deepEqual(run(['README.md', 'docs/note.txt', 'LICENSE', '.github/ISSUE_TEMPLATE/bug.yml', 'fastlane/SETUP.md']), skipped);
  for (const files of [['app.js'], ['notes.md', 'fastlane/Fastfile'], ['extension/notes.md'], ['tests/fixtures/page.md'], ['docs/Sample.swift'],
    ['iFakerX/App/notes.md'], ['.github/workflows/other.yaml'], []]) {
    assert.deepEqual(run(files.map(name => name.replace(/(\.\w+)?$/, `-${files.length}$1`))), deploy, `${files}`);
  }
  for (const before of ['0'.repeat(40), '2'.repeat(40), '']) assert.deepEqual(run([`docs/${before.length}${before[0]}.md`], before), deploy, before);
});

test('a manual run uploads and never tags', () => {
  for (const branch of ['develop', 'master']) assert.deepEqual(runGate({ event: 'workflow_dispatch', branch, tags: ['v0.1.0'] }).output, deploy);
});

test('a malformed VERSION, or one that differs from the release config, fails instead of being skipped', () => {
  for (const options of [{ branch: 'master' }, { branch: 'develop' }, { event: 'workflow_dispatch' }]) {
    for (const version of ['1.2', 'v1.2.0', '1.2.0-beta', '01.2.0', '']) assert.deepEqual(runGate({ ...options, version }), { status: 1, output: null }, version);
    assert.deepEqual(runGate({ ...options, version: '1.2.0', configured: '1.1.0' }), { status: 1, output: null });
  }
  assert.equal(fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim(), JSON.parse(fs.readFileSync(path.join(root, 'release/config.json'), 'utf8')).version);
});

test('only branch pushes and manual runs start a deployment, and each job depends on the gate', () => {
  assert.match(deployment, /\non:\n {2}push:\n {4}branches:\n {6}- develop\n {6}- master\n {2}workflow_dispatch:/);
  assert.doesNotMatch(deployment, /\n {4}tags:/);
  assert.doesNotMatch(deployment, /^concurrency:/m);
  assert.match(job(deployment, 'preflight'), /needs: check-release\n {4}if: needs\.check-release\.outputs\.should_deploy == 'true'/);
  const testflight = job(deployment, 'testflight'), release = job(deployment, 'release');
  assert.match(testflight, /needs: preflight\n {4}concurrency:\n {6}group: ifakerx-testflight\n {6}cancel-in-progress: false\n/);
  assert.match(release, /needs: check-release\n {4}if: needs\.check-release\.outputs\.should_tag == 'true'\n {4}concurrency:\n {6}group: ifakerx-release\n {6}cancel-in-progress: false\n/);
  assert.match(step(testflight, 'Upload to TestFlight'), /if: github\.event_name == 'push' \|\| inputs\.upload\n[\s\S]*fastlane pilot upload/);
  assert.doesNotMatch(release, /pilot|secrets\./);
  assert.equal(deployment.split('contents: write').length, 2);
  assert.match(release, /contents: write/);
  assert.doesNotMatch(deployment, /git tag -f|--force|--clobber/);
});

test('the required checks keep their names, and UI tests run only weekly or when a manual run asks for them', () => {
  for (const [id, name] of [['commitlint', 'Commit Lint'], ['test', 'Test'], ['hme', 'HME Test'], ['preflight', 'Release Preflight']]) {
    assert.ok(job(integration, id).startsWith(`  ${id}:\n    name: ${name}\n`), name);
  }
  const ui = job(integration, 'ui');
  assert.match(ui, /\n {4}if: \(github\.event_name == 'workflow_dispatch' && inputs\.run_ui_tests\) \|\| github\.event_name == 'schedule'\n/);
  assert.match(integration, /\n {2}schedule:\n {4}- cron: '0 3 \* \* 1'\n {2}workflow_dispatch:\n/);
  assert.match(integration, /run_ui_tests:\n[^\n]+\n {8}type: boolean\n {8}default: false/);
  assert.equal(integration.split('bash scripts/test-native-host-ui.sh').length, 2);
  assert.match(script(step(ui, 'Native UI tests')), /^mkdir -p artifacts\nbash scripts\/test-native-host-ui\.sh iFakerX\.xcodeproj artifacts\/ui-results\n/);
  assert.doesNotMatch(ui, /release\.mjs|native-host-ui-project/);
  assert.match(ui, /\n {6}IFAKERX_NATIVE_ARTIFACT_FLAVOR: public-hme\n/);
  assert.match(ui, /\n {6}IFAKERX_TEST_DEVICE: \$\{\{ inputs\.ui_test_device \}\}\n/);
  const upload = step(ui, 'Upload the UI test results');
  assert.match(upload, /\n {8}if: always\(\)\n/);
  assert.match(upload, /name: native-ui-tests-\$\{\{ inputs\.ui_test_device \|\| 'matrix' \}\}\n/);
  assert.match(upload, /\n {12}artifacts\/ui-results\n/);
});

test('the UI job installs the older runtime only when every device runs', () => {
  const install = script(step(job(integration, 'ui'), 'Install the iOS Simulator runtimes'));
  const tools = path.join(temporary, 'runtimes'), downloads = path.join(tools, 'downloads');
  write(path.join(tools, 'xcrun'), '#!/bin/sh\necho "$INSTALLED"\n');
  write(path.join(tools, 'xcodebuild'), '#!/bin/sh\necho "$*" >> "$DOWNLOADS"\n');
  for (const name of ['xcrun', 'xcodebuild']) fs.chmodSync(path.join(tools, name), 0o755);
  for (const [device, installed, expected] of [['', '', ['26.5', '17.5']], ['iphone', '', ['26.5']], ['ipad', '', ['26.5']],
    ['', 'com.apple.CoreSimulator.SimRuntime.iOS-26-5', ['17.5']]]) {
    fs.rmSync(downloads, { force: true });
    const result = spawnSync('bash', ['-e', '-c', install], { encoding: 'utf8',
      env: { ...process.env, PATH: `${tools}:${process.env.PATH}`, DOWNLOADS: downloads, INSTALLED: installed, IFAKERX_TEST_DEVICE: device } });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.readFileSync(downloads, 'utf8'), expected.map(version => `-downloadPlatform iOS -buildVersion ${version}\n`).join(''));
  }
});

// The Test job has no actionlint; Release Preflight runs the pinned image there.
const actionlintMissing = spawnSync('actionlint', ['-version']).error?.code === 'ENOENT';
test('actionlint accepts the workflows', { skip: actionlintMissing && 'actionlint is not installed' }, () => {
  const result = spawnSync('actionlint', [], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('the app build of the Test job compiles the checked-in project against the pinned packages, unsigned', () => {
  const build = script(step(job(integration, 'test'), 'Build iOS App & Extension (Simulator)')).replaceAll(/\\\n\s*/g, '');
  assert.equal(build.trim(), "xcodebuild build -project iFakerX.xcodeproj -scheme iFakerX -destination 'generic/platform=iOS Simulator' " +
    '-scmProvider system IFAKERX_ARTIFACT_FLAVOR=public-hme ' +
    'IFAKERX_FLAVOR_CONDITIONS="DEBUG IFAKERX_HME_PUBLIC" CODE_SIGNING_ALLOWED=NO');
});

test('the Test job installs the full Chromium and does not let the browser test skip', () => {
  const part = job(integration, 'test');
  assert.match(part, /\n {6}PLAYWRIGHT_VERSION: "\d+\.\d+\.\d+"\n/);
  assert.match(step(part, 'Cache Chromium'), /uses: actions\/cache@v6\n[\s\S]*path: ~\/Library\/Caches\/ms-playwright\n {10}key: [^\n]*\$\{\{ env\.PLAYWRIGHT_VERSION \}\}\n/);
  assert.match(step(part, 'Install Chromium'),
    /run: PLAYWRIGHT_BROWSERS_PATH="\$HOME\/Library\/Caches\/ms-playwright" bunx "playwright@\$PLAYWRIGHT_VERSION" install chromium --no-shell\n/);
  assert.match(step(part, 'Unit tests'), /\n {8}env:\n {10}IFAKERX_REQUIRE_BROWSER_E2E: '1'\n {8}run: \|\n/);
  const names = steps(part).map(text => text.match(/ {6}- name: ([^\n]+)/)[1]);
  assert.ok(names.indexOf('Cache Chromium') < names.indexOf('Install Chromium') && names.indexOf('Install Chromium') < names.indexOf('Unit tests'));
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts['test:e2e:browser'],
    'IFAKERX_REQUIRE_BROWSER_E2E=1 node --test tests/e2e-real-browser-bridge.test.js');
});

const macJobs = [['test', integration], ['ui', integration], ['testflight', deployment]].map(([name, source]) => job(source, name));

test('every job that fetches QuantumLeap holds its credential itself and keeps it out of Git configuration and caches', () => {
  for (const part of macJobs) {
    assert.match(step(part, 'Checkout'), /persist-credentials: false/);
    const mint = step(part, 'Mint QuantumLeap token (GitHub App)');
    assert.match(mint, /uses: actions\/create-github-app-token@acaece7d8da19e4b5d04e168913c70a76932682e # v3\.5\.0\n/);
    assert.match(mint, /owner: qtmleap\n {10}repositories: QuantumLeap\n {10}permission-contents: read\n/);
    // The App token is the only credential: no personal access token stands in for it.
    assert.match(step(part, 'Configure QuantumLeap package access'), /QUANTUMLEAP_TOKEN: \$\{\{ steps\.quantumleap-token\.outputs\.token \}\}\n/);
    assert.match(step(part, 'Cache Swift packages'), /uses: actions\/cache@v6\n[\s\S]*path: ~\/Library\/Caches\/org\.swift\.swiftpm\n[\s\S]*hashFiles\('\*\*\/Package\.resolved'\)/);
    const names = steps(part).map(text => text.match(/ {6}- name: ([^\n]+)/)[1]);
    assert.ok(names.indexOf('Configure QuantumLeap package access') < names.indexOf('Cache Swift packages'));
    assert.ok(names.indexOf('Remove the private package from the SwiftPM cache') > names.indexOf('Cache Swift packages'));
  }
  assert.doesNotMatch(integration + deployment, /git config/);
  assert.doesNotMatch(integration + deployment, /QUANTUMLEAP_READ_TOKEN/);
});

test('the package credential reaches Git for QuantumLeap only, and a missing one fails', () => {
  const configure = macJobs.map(part => script(step(part, 'Configure QuantumLeap package access')));
  assert.equal(new Set(configure).size, 1);
  const environment = path.join(temporary, 'github-env');
  const run = token => {
    fs.rmSync(environment, { force: true });
    return spawnSync('bash', ['-c', configure[0]], { encoding: 'utf8', env: { ...gitEnvironment, GITHUB_ENV: environment, QUANTUMLEAP_TOKEN: token } });
  };
  const missing = run('');
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /::error::No credential/);
  assert.equal(fs.existsSync(environment), false);
  const result = run('test-token');
  assert.equal(result.status, 0, result.stderr);
  const header = Buffer.from('x-access-token:test-token').toString('base64');
  assert.equal(result.stdout, `::add-mask::${header}\n`);
  const exported = Object.fromEntries(fs.readFileSync(environment, 'utf8').trim().split('\n').map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
  assert.equal(exported.GIT_TERMINAL_PROMPT, '0');
  const sent = url => spawnSync('git', ['config', '--get-urlmatch', 'http.extraheader', url], { encoding: 'utf8', cwd: temporary,
    env: { ...gitEnvironment, ...exported } }).stdout.trim();
  for (const url of ['https://github.com/qtmleap/QuantumLeap.git', 'https://github.com/qtmleap/QuantumLeap']) assert.equal(sent(url), `AUTHORIZATION: basic ${header}`, url);
  for (const url of ['https://github.com/qtmleap/match.git', 'https://github.com/cybozu/LicenseList.git']) assert.equal(sent(url), '', url);
});

test('every Xcode job selects the newest non-beta Xcode, preferring Xcode 27', () => {
  const selectors = [...macJobs, job(integration, 'hme')].map(part => script(step(part, 'Select latest Xcode')));
  assert.equal(new Set(selectors).size, 1);
  write(path.join(temporary, 'bin/xcodebuild'), '#!/bin/sh\n');
  fs.chmodSync(path.join(temporary, 'bin/xcodebuild'), 0o755);
  for (const [index, [installed, expected]] of [
    [['Xcode_26.3', 'Xcode_27', 'Xcode_27.2', 'Xcode_27.3_beta', 'Xcode'], 'Xcode_27.2'],
    [['Xcode_26.2', 'Xcode_26.10', 'Xcode_26', 'Xcode_27_Beta', 'Xcode'], 'Xcode_26.10'],
    [['Xcode', 'Xcode_27.0_beta'], 'Xcode'],
    [['Xcode_27_beta'], null],
  ].entries()) {
    const applications = path.join(temporary, `applications-${index}`), environment = path.join(applications, 'github-env');
    for (const name of installed) fs.mkdirSync(path.join(applications, `${name}.app`), { recursive: true });
    const result = spawnSync('bash', ['-c', selectors[0].replaceAll('/Applications', applications)], { encoding: 'utf8',
      env: { ...process.env, GITHUB_ENV: environment, PATH: `${path.join(temporary, 'bin')}:${process.env.PATH}` } });
    assert.equal(result.status, expected ? 0 : 1, `${installed}: ${result.stderr}`);
    assert.equal(fs.existsSync(environment) ? fs.readFileSync(environment, 'utf8') : null,
      expected && `DEVELOPER_DIR=${applications}/${expected}.app/Contents/Developer\n`, `${installed}`);
  }
});

test('Release Preflight checks the data and the native resources on Ubuntu', () => {
  const preflight = job(integration, 'preflight');
  assert.match(preflight, /runs-on: ubuntu-latest/);
  assert.match(preflight, /bun run test:data/);
  assert.match(preflight, /rhysd\/actionlint:1\.7\.12@sha256:b1934ee5f1c509618f2508e6eb47ee0d3520686341fec936f3b79331f9315667/);
  const run = (name, cwd) => {
    const source = step(preflight, name);
    return source.includes("<<'PY'") ? spawnSync('python3', ['-'], { cwd, input: python(source), encoding: 'utf8' })
      : spawnSync('bash', ['-c', script(source)], { cwd, encoding: 'utf8' });
  };
  const checks = ['Check Ruby syntax', 'Validate Info.plist files', 'Check the app icon is opaque'];
  for (const name of checks) assert.equal(run(name, root).status, 0, name);

  // Each check must also reject: a broken file that is not the first, a broken property list and an icon with alpha.
  const broken = path.join(temporary, 'broken');
  write(path.join(broken, 'fastlane/Fastfile'), 'puts 1\n');
  write(path.join(broken, 'fastlane/Appfile'), 'def (\n');
  write(path.join(broken, 'fastlane/release_support.rb'), 'puts 1\n');
  write(path.join(broken, 'iFakerX/App/Info.plist'), '<plist version="1.0"><dict>');
  const icon = fs.readFileSync(path.join(root, 'iFakerX/App/Assets.xcassets/AppIcon.appiconset/icon-1024.png'));
  icon[25] = 6;
  write(path.join(broken, 'iFakerX/App/Assets.xcassets/AppIcon.appiconset/icon-1024.png'), icon);
  for (const name of checks) assert.notEqual(run(name, broken).status, 0, name);
});
