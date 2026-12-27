// The release gate of the deployment workflow, run as written there, and what may start the slow or publishing jobs.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const workflow = name => fs.readFileSync(new URL(`../.github/workflows/${name}.yaml`, import.meta.url), 'utf8');
const deployment = workflow('deployment'), integration = workflow('integration');
const job = (source, name) => source.split(/^(?= {2}[a-z][a-z-]*:\n)/m).find(part => part.startsWith(`  ${name}:\n`));
const gate = job(deployment, 'check-release').match(/<<'PY'\n([\s\S]*?)\n +PY\n/)[1].replaceAll(/^ {10}/gm, '');

// One repository serves every case: its tags are written as packed refs, which takes no Git process.
const repository = fs.mkdtempSync(path.join(os.tmpdir(), 'ifakerx-gate-'));
after(() => fs.rmSync(repository, { recursive: true, force: true }));
fs.mkdirSync(path.join(repository, 'release'));
assert.equal(spawnSync('git', ['init', '-q'], { cwd: repository }).status, 0);

function runGate({ version = '1.2.0', tags = [], event = 'push', ref = 'branch' }) {
  const output = path.join(repository, 'output');
  fs.rmSync(output, { force: true });
  fs.writeFileSync(path.join(repository, 'release/config.json'), JSON.stringify({ version }));
  fs.writeFileSync(path.join(repository, '.git/packed-refs'), tags.toSorted().map(tag => `${'1'.repeat(40)} refs/tags/${tag}\n`).join(''));
  const result = spawnSync('python3', ['-'], { cwd: repository, input: gate, encoding: 'utf8',
    env: { ...process.env, GITHUB_OUTPUT: output, GITHUB_EVENT_NAME: event, GITHUB_REF_TYPE: ref } });
  return { status: result.status, output: fs.existsSync(output) ? Object.fromEntries(fs.readFileSync(output, 'utf8').trim().split('\n').map(line => line.split('='))) : null };
}

const released = tag => ({ should_release: 'true', create_tag: 'true', tag });
const skipped = { should_release: 'false', create_tag: 'false', tag: '' };

test('a merge releases only a version strictly newer than every SemVer tag', () => {
  for (const [version, tags, expected] of [['1.1.0', ['v1.1.0'], skipped], ['1.0.9', ['v1.1.0'], skipped], ['1.1.1', ['v1.1.0'], released('v1.1.1')],
    ['1.10.0', ['v1.9.0', 'v1.2.0'], released('v1.10.0')], ['1.9.0', ['v1.10.0', 'v1.2.0'], skipped], ['1.1.0', ['1.1.0'], skipped],
    ['1.0.0', [], released('v1.0.0')], ['1.0.0', ['nightly', 'v9', 'v2.0.0-beta.1'], released('v1.0.0')]]) {
    assert.deepEqual(runGate({ version, tags }), { status: 0, output: expected }, `${version} after ${tags}`);
  }
});

test('tag pushes and manual runs always pass the gate without creating a tag', () => {
  for (const options of [{ ref: 'tag' }, { event: 'workflow_dispatch' }, { event: 'workflow_dispatch', ref: 'tag' }])
    assert.deepEqual(runGate({ version: '1.1.0', tags: ['v1.1.0'], ...options }).output, { should_release: 'true', create_tag: 'false', tag: '' });
});

test('a malformed version fails instead of being skipped', () => {
  for (const version of ['1.2', 'v1.2.0', '1.2.0-beta', '01.2.0', '']) assert.deepEqual(runGate({ version }), { status: 1, output: null }, version);
});

test('every deployment job depends on the gate, and only the last one may write', () => {
  assert.match(deployment, /push:\n {4}branches:\n {6}- master\n {4}tags:\n {6}- "v\*"\n {2}workflow_dispatch:/);
  assert.match(job(deployment, 'preflight'), /needs: check-release\n {4}if: needs\.check-release\.outputs\.should_release == 'true'/);
  assert.match(job(deployment, 'testflight'), /needs: preflight\n/);
  const release = job(deployment, 'release');
  assert.match(release, /needs: \[check-release, testflight\]\n {4}if: needs\.check-release\.outputs\.create_tag == 'true'/);
  assert.equal(deployment.split('contents: write').length, 2);
  assert.match(release, /contents: write/);
  assert.doesNotMatch(deployment, /git tag -f|--force|--clobber/);
});

test('UI tests run only when a manual run asks for them, and the data checks run on Ubuntu', () => {
  assert.match(job(integration, 'ui'), /if: github\.event_name == 'workflow_dispatch' && inputs\.run_ui_tests\n/);
  assert.equal(integration.split('test-native-host-ui.sh artifacts').length, 2);
  assert.match(job(integration, 'ui'), /run: bash scripts\/test-native-host-ui\.sh /);
  assert.match(integration, /run_ui_tests:\n[^\n]+\n {8}type: boolean\n {8}default: false/);
  const preflight = job(integration, 'preflight');
  assert.match(preflight, /runs-on: ubuntu-latest/);
  assert.match(preflight, /bun run test:data/);
});
