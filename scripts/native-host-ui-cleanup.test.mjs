import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hmeCompilationArguments } from './release/artifact-flavor.mjs';

// Each of the shell runs can take seconds on a loaded machine, so the suite-wide test timeout is too short.
const PASSED_CASE = "Test Case '-[NativeHostFlowTests testSmoke]' passed (0.100 seconds).";
const SUMMARY = '\t Executed 1 test, with 0 failures (0 unexpected) in 0.100 (0.110) seconds';
const EXECUTED = `${PASSED_CASE}\n${SUMMARY}`;
const NOTHING_EXECUTED = '\t Executed 0 tests, with 0 failures (0 unexpected) in 0.000 (0.001) seconds';
const ALL_SKIPPED = ["Test Case '-[NativeHostFlowTests testSmoke]' skipped (0.001 seconds).",
  '\t Executed 4 tests, with 4 tests skipped and 0 failures (0 unexpected) in 0.004 (0.005) seconds'].join('\n');
test('native UI harness propagates failures and cleans up only its owned fake devices', { timeout: 420000 }, () => {
  const directory = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ifakerx-ui-cleanup-'));
  const script = fileURLToPath(new URL('./test-native-host-ui.sh', import.meta.url));
  try {
    fs.writeFileSync(path.join(directory, 'xcrun'), '#!/bin/bash\necho "$*" >> "$FAKE_COMMANDS"\nif [[ "$1" == simctl && "$2" == --set ]]; then shift 3; fi\nif [[ "$1" == create ]]; then echo "owned-$$"; fi\nif [[ "$1" == list && "$2" == devices ]]; then echo "{}"; fi\nif [[ "$1" == shutdown && "$FAKE_ALREADY_SHUTDOWN" == 1 ]]; then exit 65; fi\nif [[ "$1" == delete && "$FAKE_CLEANUP_FAIL" == 1 ]]; then exit 1; fi\n', { mode: 0o755 });
    fs.writeFileSync(path.join(directory, 'xcodebuild'), '#!/bin/bash\necho "xcodebuild $*" >> "$FAKE_COMMANDS"\nprintf "%s\\n" "$FAKE_TEST_LOG"\nexit "$FAKE_TEST_EXIT"\n', { mode: 0o755 });
    const run = (label, variables = {}) => {
      const output = path.join(directory, label);
      const commands = path.join(directory, `${label}-commands.txt`);
      const result = spawnSync('/bin/bash', [script, 'fake-project', output], { encoding: 'utf8', timeout: 30000,
        env: { ...process.env, PATH: `${directory}:${process.env.PATH}`, FAKE_COMMANDS: commands, FAKE_CLEANUP_FAIL: '0', FAKE_TEST_EXIT: '0',
          FAKE_ALREADY_SHUTDOWN: '0', FAKE_TEST_LOG: EXECUTED, IFAKERX_TEST_DEVICE: undefined, IFAKERX_NATIVE_ARTIFACT_FLAVOR: undefined, ...variables } });
      const observed = fs.readFileSync(commands, 'utf8');
      const lines = observed.split('\n');
      return { ...result, output, observed, builds: lines.filter(line => line.startsWith('xcodebuild ')),
        created: lines.filter(line => /^simctl --set .+ create /.test(line)), cleanup: fs.readFileSync(path.join(output, 'cleanup.log'), 'utf8') };
    };
    for (const [label, cleanupFailure, testExit, expected, { flavor, device, alreadyStopped = '0', log = EXECUTED } = {}] of [
      ['default-flavor', '0', '0', 0], ['already-stopped', '0', '0', 0, { alreadyStopped: '1' }], ['cleanup-failure', '1', '0', 1],
      ['test-failure', '0', '17', 17], ['both-fail', '1', '17', 17], ['standard', '0', '0', 0, { flavor: 'standard' }],
      ['debug-hme', '0', '0', 0, { flavor: 'debug-hme' }], ['public-hme', '0', '0', 0, { flavor: 'public-hme' }],
      ['passed-case-only', '0', '0', 0, { log: PASSED_CASE }], ['older-iphone-only', '0', '0', 0, { device: 'older-iphone' }]]) {
      const result = run(label, { FAKE_CLEANUP_FAIL: cleanupFailure, FAKE_TEST_EXIT: testExit, FAKE_ALREADY_SHUTDOWN: alreadyStopped,
        FAKE_TEST_LOG: log, IFAKERX_TEST_DEVICE: device, IFAKERX_NATIVE_ARTIFACT_FLAVOR: flavor });
      assert.equal(result.status, expected, `${label}: ${result.stdout}\n${result.stderr}`);
      assert.match(result.observed, /simctl --set [^\n]+ delete owned-/);
      assert.match(result.observed, /CODE_SIGNING_ALLOWED=YES/);
      assert.match(result.observed, /CODE_SIGN_INJECT_BASE_ENTITLEMENTS=NO/);
      assert.equal(result.created.length, testExit !== '0' || device ? 1 : 3, label);
      assert.equal(result.builds.length, result.created.length, label);
      const effective = flavor ?? 'public-hme';
      assert.equal(fs.readFileSync(path.join(result.output, 'artifact-flavor.txt'), 'utf8'), `${effective}\n`);
      for (const build of result.builds) {
        assert.match(build, /-scheme iFakerXUITests -configuration Debug -scmProvider system /);
        // The conditions hold a space, and are the last setting, so what follows them must be the first test argument.
        const selected = hmeCompilationArguments(effective, 'Debug').join(' ');
        assert.ok(build.includes(` ${selected} test`), `${effective}: canonical flavor settings`);
        if (effective === 'standard') assert.doesNotMatch(build, /IFAKERX_HME/);
        assert.doesNotMatch(build, /SWIFT_ACTIVE_COMPILATION_CONDITIONS/, 'package targets keep their own conditions');
      }
      assert.doesNotMatch(result.observed, /simctl (?:shutdown|delete) all/);
      assert.match(result.cleanup, new RegExp(`cleanup_failed=${cleanupFailure}`));
    }

    const unknown = run('unknown-device', { IFAKERX_TEST_DEVICE: 'bogus' });
    assert.equal(unknown.status, 2, unknown.stderr);
    assert.match(unknown.stderr, /Unknown IFAKERX_TEST_DEVICE "bogus"/);
    assert.deepEqual([unknown.created, unknown.builds], [[], []]);
    assert.match(unknown.cleanup, /cleanup_failed=0/);

    for (const [label, log] of [['zero-tests', NOTHING_EXECUTED], ['silent-log', ''], ['all-skipped', ALL_SKIPPED], ['summary-only', SUMMARY]]) {
      const empty = run(label, { FAKE_TEST_LOG: log });
      assert.equal(empty.status, 1, `${label}: ${empty.stderr}`);
      assert.match(empty.stderr, /No test passed on iphone/);
      assert.equal(empty.builds.length, 1, 'the matrix stops at the first device that ran nothing');
      assert.match(empty.observed, /simctl --set [^\n]+ delete owned-/);
      assert.match(empty.cleanup, /cleanup_failed=0/);
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
