import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hmeCompilationArguments } from './release/artifact-flavor.mjs';

// Seven shell runs can each take seconds on a loaded machine, so the suite-wide test timeout is too short.
test('native UI harness propagates failures and cleans up only its owned fake devices', { timeout: 240000 }, () => {
  const directory = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ifakerx-ui-cleanup-'));
  const script = fileURLToPath(new URL('./test-native-host-ui.sh', import.meta.url));
  try {
    fs.writeFileSync(path.join(directory, 'xcrun'), '#!/bin/bash\necho "$*" >> "$FAKE_COMMANDS"\nif [[ "$1" == simctl && "$2" == --set ]]; then shift 3; fi\nif [[ "$1" == create ]]; then echo "owned-$$"; fi\nif [[ "$1" == list && "$2" == devices ]]; then echo "{}"; fi\nif [[ "$1" == shutdown && "$FAKE_ALREADY_SHUTDOWN" == 1 ]]; then exit 65; fi\nif [[ "$1" == delete && "$FAKE_CLEANUP_FAIL" == 1 ]]; then exit 1; fi\n', { mode: 0o755 });
    fs.writeFileSync(path.join(directory, 'xcodebuild'), '#!/bin/bash\necho "xcodebuild $*" >> "$FAKE_COMMANDS"\nexit "$FAKE_TEST_EXIT"\n', { mode: 0o755 });
    for (const [label, cleanupFailure, testExit, expected, alreadyStopped = '0', flavor = 'standard'] of [['success', '0', '0', 0], ['already-stopped', '0', '0', 0, '1'], ['cleanup-failure', '1', '0', 1], ['test-failure', '0', '17', 17], ['both-fail', '1', '17', 17], ['debug-hme', '0', '0', 0, '0', 'debug-hme'], ['public-hme', '0', '0', 0, '0', 'public-hme']]) {
      const output = path.join(directory, label);
      const commands = path.join(directory, `${label}-commands.txt`);
      const result = spawnSync('/bin/bash', [script, 'fake-project', output], { encoding: 'utf8', timeout: 30000,
        env: { ...process.env, PATH: `${directory}:${process.env.PATH}`, FAKE_COMMANDS: commands, FAKE_CLEANUP_FAIL: cleanupFailure, FAKE_TEST_EXIT: testExit, FAKE_ALREADY_SHUTDOWN: alreadyStopped, IFAKERX_NATIVE_ARTIFACT_FLAVOR: flavor } });
      assert.equal(result.status, expected, `${label}: ${result.stdout}\n${result.stderr}`);
      const observed = fs.readFileSync(commands, 'utf8');
      assert.match(observed, /simctl --set [^\n]+ delete owned-/);
      assert.match(observed, /CODE_SIGNING_ALLOWED=YES/);
      assert.match(observed, /CODE_SIGN_INJECT_BASE_ENTITLEMENTS=NO/);
      const builds = observed.split('\n').filter(line => line.startsWith('xcodebuild '));
      assert.ok(builds.length > 0);
      for (const build of builds) {
        assert.match(build, /-scheme iFakerXUITests -configuration Debug -onlyUsePackageVersionsFromResolvedFile /);
        // The conditions hold a space, and are the last setting, so what follows them must be the first test argument.
        const selected = hmeCompilationArguments(flavor, 'Debug').join(' ');
        assert.ok(build.includes(` ${selected} test`), `${flavor}: canonical flavor settings`);
        if (flavor === 'standard') assert.doesNotMatch(build, /IFAKERX_HME/);
        assert.doesNotMatch(build, /SWIFT_ACTIVE_COMPILATION_CONDITIONS/, 'package targets keep their own conditions');
      }
      assert.doesNotMatch(observed, /simctl (?:shutdown|delete) all/);
      assert.match(fs.readFileSync(path.join(output, 'cleanup.log'), 'utf8'), new RegExp(`cleanup_failed=${cleanupFailure}`));
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
