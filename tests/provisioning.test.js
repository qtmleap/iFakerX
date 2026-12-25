import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '');
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ASC_|MATCH_|FASTLANE_)/.test(name)));

test('native Ruby provisioning suite passes with fake clients only', async () => {
  const fastlane = spawnSync('which', ['fastlane'], { encoding: 'utf8', env: environment });
  assert.equal(fastlane.status, 0, 'Install fastlane before running release tests');
  const executable = await fs.realpath(fastlane.stdout.trim());
  // Homebrew keeps the gems under ../libexec; a RubyGems install keeps them next to bin/.
  const bin = path.dirname(executable);
  const gemHome = [path.resolve(bin, '../libexec'), path.resolve(bin, '..')].find(home => existsSync(path.join(home, 'specifications')));
  assert.ok(gemHome, `No gem home found next to ${executable}`);
  const launcher = await fs.readFile(path.join(gemHome, 'bin/fastlane'), 'utf8');
  const [ruby, ...rubyOptions] = launcher.split('\n')[0].replace(/^#!/, '').trim().split(/\s+/);
  assert.equal(path.isAbsolute(ruby), true, 'Expected an absolute fastlane Ruby interpreter');
  const paths = spawnSync(ruby, [...rubyOptions, '-e', 'print Gem.path.join(File::PATH_SEPARATOR)'], { env: environment, encoding: 'utf8' });
  assert.equal(paths.status, 0, paths.stderr);
  const gemEnvironment = { ...environment, GEM_HOME: gemHome, GEM_PATH: [gemHome, paths.stdout].join(path.delimiter) };
  for (const script of ['scripts/test_provisioning.rb', 'scripts/test_provisioning_spaceship.rb']) {
    const result = spawnSync(ruby, [...rubyOptions, path.join(root, script)], { env: gemEnvironment, encoding: 'utf8', timeout: 120000 });
    assert.equal(result.error, undefined, result.error?.message);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});

test('Fastfile adds one explicit provision lane without weakening ASC_/MATCH_ stripping of build lanes', async () => {
  const fastfile = await fs.readFile(path.join(root, 'fastlane/Fastfile'), 'utf8');
  assert.equal((fastfile.match(/lane :provision do/g) || []).length, 1);
  assert.equal((fastfile.match(/without_credentials do/g) || []).length, 4);
  const lane = fastfile.slice(fastfile.indexOf('lane :provision')).split(/\n  end/)[0];
  assert.doesNotMatch(lane, /without_credentials|\b(?:cert|match|sigh|produce|pilot|deliver)\b/);
  assert.match(lane, /apply: options\[:apply\] == true/);
});

