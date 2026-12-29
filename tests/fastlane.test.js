import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '');
const support = path.join(root, 'fastlane/release_support.rb');

function ruby(expression, { loadSupport = true } = {}) {
  const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ASC_|MATCH_|FASTLANE_)/.test(name)));
  return spawnSync('ruby', ['-rjson', '-e', `${loadSupport ? `require ${JSON.stringify(support)}; ` : ''}${expression}`], {
    cwd: os.tmpdir(), env: environment, encoding: 'utf8', timeout: 10000,
  });
}

function rejects(expression, expected) {
  const result = ruby(expression);
  assert.equal(result.status, 1, result.error?.message || result.stderr);
  assert.match(result.stderr, expected);
  return result;
}

function evaluate(expression) {
  const result = ruby(`puts JSON.generate(${expression})`);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('fastlane commands use the existing release validator and absolute repository paths', () => {
  assert.deepEqual(evaluate("IfakerxRelease.command('preflight')"), [
    'node', path.join(root, 'scripts/release/release.mjs'), 'preflight', '--root', root, '--config', path.join(root, 'release/config.json'),
  ]);
  assert.deepEqual(evaluate("IfakerxRelease.command('prepare', {output: 'artifacts/space name;not-a-shell'})").slice(-2), [
    '--output', path.join(root, 'artifacts/space name;not-a-shell'),
  ]);
  assert.deepEqual(evaluate("IfakerxRelease.command('archive', {prepared: 'artifacts/prepared', output: 'artifacts/archive'})").slice(3), [
    '--root', root, '--prepared', path.join(root, 'artifacts/prepared'), '--output', path.join(root, 'artifacts/archive'),
  ]);
  assert.deepEqual(evaluate("IfakerxRelease.command('export', {archive: 'artifacts/archive', output: 'artifacts/export'})").slice(3), [
    '--root', root, '--archive', path.join(root, 'artifacts/archive'), '--output', path.join(root, 'artifacts/export'),
  ]);
});

test('fastlane export forwards an optional signing path as one expanded argument', () => {
  const exportCommand = evaluate("IfakerxRelease.command('export', {archive: 'artifacts/archive', output: 'artifacts/export', signing: 'artifacts/signing with space.json'})");
  assert.deepEqual(exportCommand.slice(3), [
    '--root', root, '--archive', path.join(root, 'artifacts/archive'), '--output', path.join(root, 'artifacts/export'),
    '--signing', path.join(root, 'artifacts/signing with space.json'),
  ]);
  assert.equal(evaluate("IfakerxRelease.command('export', {'signing' => 'artifacts/signing.json', 'archive' => 'artifacts/archive', 'output' => 'artifacts/export'})").at(-1), path.join(root, 'artifacts/signing.json'));
  assert.equal(evaluate("IfakerxRelease.command('export', {archive: 'artifacts/archive', output: 'artifacts/export'})").includes('--signing'), false);
});

test('fastlane pins the current source root for every phase and flavor, and passes a flavor only when asked', () => {
  for (const [phase, options] of [
    ['prepare', "output: 'artifacts/out'"],
    ['archive', "prepared: 'artifacts/in', output: 'artifacts/out'"],
    ['export', "archive: 'artifacts/in', output: 'artifacts/out'"],
  ]) {
    for (const flavor of [undefined, 'standard', 'public-hme']) {
      const command = evaluate(`IfakerxRelease.command('${phase}', {${options}${flavor ? `, flavor: '${flavor}'` : ''}})`);
      assert.equal(command[command.indexOf('--root') + 1], root);
      assert.equal(command.filter(argument => argument === '--root').length, 1);
      assert.equal(command.includes('--flavor') ? command[command.indexOf('--flavor') + 1] : undefined, flavor);
    }
  }
});

test('fastlane rejects experimental or malformed release flavors', () => {
  for (const value of ["'debug-hme'", "'other'", "''", "7", "nil"]) {
    rejects(`IfakerxRelease.command('prepare', {output: 'artifacts/out', flavor: ${value}})`, /Invalid release flavor/);
  }
  rejects("IfakerxRelease.command('preflight', {flavor: 'public-hme'})", /Unknown release option/);
});

test('fastlane archive forwards an optional signing path only for public-hme', () => {
  const command = evaluate("IfakerxRelease.command('archive', {prepared: 'artifacts/in', output: 'artifacts/out', signing: 'artifacts/archive signing.json', flavor: 'public-hme'})");
  assert.deepEqual(command.slice(3), [
    '--root', root, '--prepared', path.join(root, 'artifacts/in'), '--output', path.join(root, 'artifacts/out'),
    '--signing', path.join(root, 'artifacts/archive signing.json'), '--flavor', 'public-hme',
  ]);
  assert.equal(evaluate("IfakerxRelease.command('archive', {prepared: 'artifacts/in', output: 'artifacts/out', flavor: 'public-hme'})").includes('--signing'), false);
  rejects("IfakerxRelease.command('archive', {prepared: 'artifacts/in', output: 'artifacts/out', signing: 'artifacts/s.json', flavor: 'standard'})", /Unknown release option/);
  rejects("IfakerxRelease.command('archive', {prepared: 'artifacts/in', output: 'artifacts/out', signing: '', flavor: 'public-hme'})", /Explicit signing path is required/);
});

test('fastlane rejects blank or NUL signing paths and signing for every other phase', () => {
  for (const [expression, expected] of [
    ["IfakerxRelease.command('export', {archive: 'artifacts/archive', output: 'artifacts/export', signing: ''})", /Explicit signing path is required/],
    ["IfakerxRelease.command('export', {archive: 'artifacts/archive', output: 'artifacts/export', signing: '  '})", /Explicit signing path is required/],
    ["IfakerxRelease.command('export', {archive: 'artifacts/archive', output: 'artifacts/export', signing: \"bad\\0path\"})", /Explicit signing path is required/],
    ["IfakerxRelease.command('export', {archive: 'artifacts/archive', output: 'artifacts/export', signing: 7})", /Explicit signing path is required/],
    ["IfakerxRelease.command('prepare', {output: 'artifacts/out', signing: 'artifacts/signing.json'})", /Unknown release option/],
    ["IfakerxRelease.command('archive', {prepared: 'artifacts/in', output: 'artifacts/out', signing: 'artifacts/signing.json'})", /Unknown release option/],
    ["IfakerxRelease.command('preflight', {signing: 'artifacts/signing.json'})", /Unknown release option/],
    ["IfakerxRelease.command('export', {archive: 'artifacts/archive', output: 'artifacts/export', certificate: 'x'})", /Unknown release option/],
  ]) {
    rejects(expression, expected);
  }
});

test('fastlane rejects missing, unknown and unsafe command options', () => {
  for (const [expression, expected] of [
    ["IfakerxRelease.command('upload')", /Unsupported local release phase/],
    ["IfakerxRelease.command('prepare')", /Explicit output path is required/],
    ["IfakerxRelease.command('archive', {output: 'artifacts/out'})", /Explicit prepared path is required/],
    ["IfakerxRelease.command('export', {archive: 'artifacts/in', output: ' '})", /Explicit output path is required/],
    ["IfakerxRelease.command('prepare', {output: 'artifacts/out', team: 'other'})", /Unknown release option/],
    ["IfakerxRelease.command('prepare', {output: \"bad\\0path\"})", /Explicit output path is required/],
  ]) {
    rejects(expression, expected);
  }
});

test('Appfile loads in the filename-less eval context used by fastlane', async () => {
  const configuration = JSON.parse(await fs.readFile(path.join(root, 'release/config.json'), 'utf8'));
  const result = ruby(`def app_identifier(value); $identifier = value; end; def team_id(value); $team = value; end;
    Dir.chdir(${JSON.stringify(path.join(root, 'fastlane'))}) { eval(File.read('Appfile'), TOPLEVEL_BINDING) };
    puts JSON.generate([$identifier, $team])`, { loadSupport: false });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [configuration.bundleId, configuration.teamId]);
});

test('offline credentials validation uses root-relative paths without exposing or reading key contents', async () => {
  await fs.mkdir(path.join(root, 'artifacts'), { recursive: true });
  const temporary = await fs.mkdtemp(path.join(root, 'artifacts/fastlane-key-test-'));
  const filename = path.join(temporary, 'AuthKey_ABCDEFGHIJ.p8');
  let outsideDirectory;
  try {
    await fs.writeFile(filename, 'not a private key; offline check must not read contents', { mode: 0o600 });
    const environment = { ASC_KEY_ID: 'ABCDEFGHIJ', ASC_ISSUER_ID: '12345678-1234-1234-1234-123456789abc', ASC_FILE_PATH: path.relative(root, filename) };
    const encoded = JSON.stringify(JSON.stringify(environment));
    assert.equal(evaluate(`IfakerxRelease.validate_credentials!(JSON.parse(${encoded}))`), true);
    for (const [changed, expected] of [[{ ASC_KEY_ID: '' }, /ASC_KEY_ID must/], [{ ASC_KEY_ID: 'bad' }, /ASC_KEY_ID must/], [{ ASC_ISSUER_ID: 'bad' }, /ASC_ISSUER_ID must/], [{ ASC_FILE_PATH: 'missing-secret-key.p8' }, /ASC_FILE_PATH must reference a regular/]]) {
      const result = rejects(`IfakerxRelease.validate_credentials!(JSON.parse(${JSON.stringify(JSON.stringify({ ...environment, ...changed }))}))`, expected);
      assert.doesNotMatch(result.stderr + result.stdout, /not a private key|missing-secret-key|123456789abc/);
    }
    const linked = path.join(temporary, 'linked.p8');
    await fs.symlink(filename, linked);
    rejects(`IfakerxRelease.validate_credentials!(JSON.parse(${JSON.stringify(JSON.stringify({ ...environment, ASC_FILE_PATH: linked }))}))`, /ASC_FILE_PATH must reference a regular/);
    outsideDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'ifakerx-outside-key-'));
    const outsideFile = path.join(outsideDirectory, 'outside-key.p8');
    await fs.writeFile(outsideFile, 'test-only dummy file', { mode: 0o600 });
    rejects(`IfakerxRelease.validate_credentials!(JSON.parse(${JSON.stringify(JSON.stringify({ ...environment, ASC_FILE_PATH: outsideFile }))}))`, /ASC_FILE_PATH must reference a regular/);
    await fs.chmod(filename, 0o644);
    rejects(`IfakerxRelease.validate_credentials!(JSON.parse(${encoded}))`, /0600/);
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
    if (outsideDirectory) await fs.rm(outsideDirectory, { recursive: true, force: true });
  }
});

test('release subprocesses do not inherit ASC or MATCH credentials and restore the environment after errors', () => {
  const result = evaluate(`begin
    ENV['ASC_TEST_KEY'] = 'test-only'; ENV['MATCH_TEST_PASSWORD'] = 'test-only'; ENV['IFAKERX_KEEP'] = 'yes';
    inside = IfakerxRelease.without_credentials { [ENV.key?('ASC_TEST_KEY'), ENV.key?('MATCH_TEST_PASSWORD'), ENV['IFAKERX_KEEP']] };
    begin; IfakerxRelease.without_credentials { raise 'expected failure' }; rescue RuntimeError; end;
    [inside, ENV['ASC_TEST_KEY'] == 'test-only', ENV['MATCH_TEST_PASSWORD'] == 'test-only']
  end`);
  assert.deepEqual(result, [[false, false, 'yes'], true, true]);
});

test('fastlane pins app identity, uses argument arrays and has no upload or signing-mutating action', async () => {
  const fastfile = await fs.readFile(path.join(root, 'fastlane/Fastfile'), 'utf8');
  const appfile = await fs.readFile(path.join(root, 'fastlane/Appfile'), 'utf8');
  assert.match(fastfile, /sh\(\*IfakerxRelease\.command/);
  assert.match(fastfile, /opt_out_usage/);
  // prepare records the checked-in project that archive builds; it generates no project of its own.
  assert.match(fastfile, /desc 'Check the checked-in Xcode project and stage a fresh release input; requires output'\n {2}lane :prepare do/);
  assert.doesNotMatch(fastfile, /\b(?:pilot|deliver|upload_to_testflight|produce|cert|match|sigh|gym|build_app|app_store_connect_api_key)\b|-allowProvisioningUpdates/);
  assert.equal((fastfile.match(/sh\(\*IfakerxRelease\.command/g) || []).length, 4);
  assert.equal((fastfile.match(/without_credentials do/g) || []).length, 4);
  assert.match(appfile, /config\.fetch\('bundleId'\)/);
  assert.match(appfile, /config\.fetch\('teamId'\)/);
  const ignore = await fs.readFile(path.join(root, '.gitignore'), 'utf8');
  for (const rule of ['.env', '.env.*', '!.env.example', '*.p8', 'fastlane/api_key*.json']) assert.ok(ignore.split('\n').includes(rule));
});
