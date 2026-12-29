import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const keyboard = path.join(root, 'release/keyboard');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const ownedTemporaryDirectories = [];
const temp = () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ifakerx-keyboard-'));
  ownedTemporaryDirectories.push(directory);
  return directory;
};
test.after(() => {
  for (const directory of ownedTemporaryDirectories) fs.rmSync(directory, { recursive: true, force: true });
});
const { prepareKeyboardData } = await import('./release/keyboard-data.mjs');
const { NAME_DATA } = await import('../extension/name-data.js');
const canonicalIndex = JSON.parse(fs.readFileSync(path.join(root, 'extension/data/index.json'), 'utf8'));

let prepared;
async function preparedData() {
  if (!prepared) {
    const outputDir = path.join(temp(), 'KeyboardData');
    prepared = { outputDir, ...(await prepareKeyboardData({ repositoryRoot: root, outputDir })) };
  }
  return prepared;
}

function fakeRepository() {
  const repo = temp();
  fs.mkdirSync(path.join(repo, 'extension'), { recursive: true });
  fs.copyFileSync(path.join(root, 'extension/name-data.js'), path.join(repo, 'extension/name-data.js'));
  fs.cpSync(path.join(root, 'extension/data'), path.join(repo, 'extension/data'), { recursive: true });
  return repo;
}

test('resources map exactly names, index and the 47 canonical shards to their SHA256', async () => {
  const { resources, provenance, outputDir } = await preparedData();
  const expected = ['index.json', 'names.json', ...canonicalIndex.files.map(file => file.path)].sort();
  assert.deepEqual(Object.keys(resources).sort(), expected);
  assert.equal(canonicalIndex.files.length, 47);
  for (const [relative, hash] of Object.entries(resources)) {
    assert.match(relative, /^(?:index\.json|names\.json|data\/addresses-[0-9]{2}\.json)$/);
    assert.equal(sha(fs.readFileSync(path.join(outputDir, relative))), hash);
  }
  for (const file of canonicalIndex.files) assert.equal(resources[file.path], file.sha256);
  const onDisk = fs.readdirSync(outputDir, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile());
  assert.equal(onDisk.length, expected.length);
  assert.equal(provenance.total, canonicalIndex.total);
  assert.equal(provenance.shardCount, 47);
  assert.equal(provenance.nameDataSha256, sha(fs.readFileSync(path.join(root, 'extension/name-data.js'))));
  assert.equal(provenance.indexSha256, sha(fs.readFileSync(path.join(root, 'extension/data/index.json'))));
});

test('generated names are exactly the canonical name data', async () => {
  const { outputDir } = await preparedData();
  const names = JSON.parse(fs.readFileSync(path.join(outputDir, 'names.json'), 'utf8'));
  assert.deepEqual(Object.keys(names).sort(), ['family', 'female', 'male', 'neutral']);
  for (const group of Object.keys(NAME_DATA)) {
    assert.deepEqual(names[group].map(entry => entry[0]), NAME_DATA[group].map(entry => entry[0]));
  }
});

test('postal, prefecture and city tuples are the canonical rows', async () => {
  const { outputDir } = await preparedData();
  const index = JSON.parse(fs.readFileSync(path.join(outputDir, 'index.json'), 'utf8'));
  let rows = 0;
  for (const file of index.files) {
    const copy = fs.readFileSync(path.join(outputDir, file.path));
    assert.deepEqual(copy, fs.readFileSync(path.join(root, 'extension', file.path)));
    const shard = JSON.parse(copy.toString('utf8'));
    assert.equal(shard.prefecture, file.prefecture);
    for (const row of shard.rows) {
      assert.equal(row.length, 3);
      assert.match(row[0], /^[0-9]{7}$/);
      assert.ok(row[1] && row[2]);
    }
    rows += shard.rows.length;
  }
  assert.equal(rows, canonicalIndex.total);
});

test('refuses a tampered shard, count, name file or unsafe path', async () => {
  const mutate = async (change, pattern) => {
    const repo = fakeRepository();
    change(repo);
    await assert.rejects(prepareKeyboardData({ repositoryRoot: repo, outputDir: path.join(temp(), 'out') }), pattern);
  };
  await mutate(repo => fs.appendFileSync(path.join(repo, 'extension/data/addresses-05.json'), ' '), /hash|bytes/i);
  await mutate(repo => fs.rmSync(path.join(repo, 'extension/data/addresses-12.json')), /ENOENT|missing|shard/i);
  await mutate(repo => {
    const file = path.join(repo, 'extension/data/index.json');
    const index = JSON.parse(fs.readFileSync(file, 'utf8'));
    index.files[0].path = '../name-data.js';
    fs.writeFileSync(file, JSON.stringify(index));
  }, /unsafe|path/i);
  await mutate(repo => {
    const file = path.join(repo, 'extension/data/index.json');
    const index = JSON.parse(fs.readFileSync(file, 'utf8'));
    index.files.pop();
    fs.writeFileSync(file, JSON.stringify(index));
  }, /47|count|total/i);
  await mutate(repo => {
    const target = path.join(repo, 'extension/data/addresses-03.json');
    const bytes = fs.readFileSync(target);
    fs.rmSync(target);
    fs.writeFileSync(path.join(repo, 'elsewhere.json'), bytes);
    fs.symlinkSync(path.join(repo, 'elsewhere.json'), target);
  }, /symlink|regular/i);
  await mutate(repo => fs.writeFileSync(path.join(repo, 'extension/name-data.js'), 'export const NAME_DATA = { family: [] };'), /name/i);
});

test('refuses a non-empty output directory', async () => {
  const outputDir = temp();
  fs.writeFileSync(path.join(outputDir, 'stale'), 'x');
  await assert.rejects(prepareKeyboardData({ repositoryRoot: root, outputDir }), /empty|exist/i);
});

const swiftSources = [
  ...fs.readdirSync(path.join(root, 'tests/native-keyboard')).filter(name => name.endsWith('.swift')).sort()
    .map(name => path.join(root, 'tests/native-keyboard', name)),
  path.join(keyboard, 'ProfileDataset.swift'),
  path.join(keyboard, 'AliasSelection.swift'),
  path.join(keyboard, 'KeyboardAliasPresenter.swift'),
  path.join(root, 'release/host/Policy/NativeOrigin.swift'),
  path.join(root, 'release/host/Policy/NativePolicyCore.swift'),
  path.join(root, 'experimental/hme/native/HmeStore.swift'),
];
const swiftc = spawnSync('swiftc', ['--version'], { encoding: 'utf8' });
test('Swift reader/dataset contract against the real NativeHmeStore writer', { skip: swiftc.status === 0 ? false : 'swiftc unavailable on this host; run natively' }, async () => {
  const { outputDir } = await preparedData();
  const work = temp();
  const binary = path.join(work, 'keyboard-contract');
  const built = spawnSync('swiftc', ['-O', '-D', 'IFAKERX_HME_PUBLIC', '-o', binary, ...swiftSources], { encoding: 'utf8', timeout: 300000 });
  assert.equal(built.status, 0, built.stderr);
  const run = spawnSync(binary, [], { encoding: 'utf8', env: { ...process.env, KEYBOARD_DATA_DIR: outputDir, KEYBOARD_TEST_ROOT: work }, timeout: 120000 });
  assert.equal(run.status, 0, run.stderr);
});

const read = relative => fs.readFileSync(path.join(keyboard, relative), 'utf8');
const swiftFiles = ['ProfileDataset', 'AliasSelection', 'KeyboardAliasPresenter', 'KeyboardEnvironment', 'KeyboardViewController'].map(name => `${name}.swift`);

test('source guards: no network, clipboard, document context or writer', () => {
  const forbidden = /URLSession|NWConnection|NWPath|CFNetwork|WKWebView|UIPasteboard|documentContext|NativeHmeStore|HmeSystemIO|HmeFileIO|createFile|FileHandle\(forWriting|O_WRONLY|O_RDWR|O_CREAT|O_TRUNC|\.write\(|rename\(|unlink|ftruncate|setEnabled|addAndSelect|NSLog|print\(|os_log|Logger|@available\(iOS 1[7-9]|#available\(iOS 1[7-9]/;
  for (const file of swiftFiles) {
    const text = read(file);
    assert.doesNotMatch(text, forbidden, file);
    assert.ok(text.split('\n').length < 400, file);
  }
  assert.doesNotMatch(read('KeyboardAliasPresenter.swift'), /UIKit|KeyboardEnvironment/);
  assert.match(read('AliasSelection.swift'), /O_NOFOLLOW/);
  assert.match(read('AliasSelection.swift'), /LOCK_SH \| LOCK_NB/);
});

test('keyboard exposes its actual read-only Full Access state without requesting it', () => {
  const source = read('KeyboardViewController.swift');
  assert.equal((source.match(/status\.accessibilityValue = localized\(hasFullAccess \? "keyboard\.fullAccess\.on" : "keyboard\.fullAccess\.off"\)/g) || []).length, 1);
  assert.equal((source.match(/status\.(?:text|accessibilityValue) = /g) || []).length, 2, 'every status goes through one place');
  assert.doesNotMatch(source, /hasFullAccess\s*=|RequestsOpenAccess/);
});

test('VoiceOver reads localized labels and values, never debug state', () => {
  const source = read('KeyboardViewController.swift');
  assert.doesNotMatch(source, /fullAccess=|alias=|accessibility(?:Label|Value|Hint) = [^\n]*String\(/);
  const configure = source.slice(source.indexOf('private func configure('), source.indexOf('private func refreshAlias('));
  assert.match(configure, /let detail = value \?\? localized\("keyboard\.unavailable"\)/);
  assert.match(configure, /button\.accessibilityLabel = title\n\s*button\.accessibilityValue = detail\n/);
});

test('town shares the third split row with city and inserts only the town', () => {
  const source = read('KeyboardViewController.swift');
  assert.match(source, /\[\(cityButton, #selector\(insertCity\), "ifakerxKeyboardInsertCity"\),\s*\(townButton, #selector\(insertTown\), "ifakerxKeyboardInsertTown"\)\]/);
  assert.match(source, /configure\(townButton, title: localized\("keyboard\.town"\), value: profile\?\.town\)/);
  assert.match(source, /func insertTown\(\) \{ insert\(profile\?\.town\) \}/);
  assert.match(read('en.lproj/Localizable.strings'), /^"keyboard\.town" = "Town";$/m);
  assert.match(read('ja.lproj/Localizable.strings'), /^"keyboard\.town" = "町域";$/m);
});

test('plist and entitlements pin the keyboard identity without Full Access', () => {
  const plist = read('Info.plist');
  assert.match(plist, /<key>RequestsOpenAccess<\/key><false\/>/);
  assert.match(plist, /com\.apple\.keyboard-service/);
  assert.match(plist, /\$\(PRODUCT_MODULE_NAME\)\.KeyboardViewController/);
  assert.match(plist, /<string>XPC!<\/string>/);
  assert.doesNotMatch(plist, /MinimumOSVersion|Probe/);
  const entitlements = read('Keyboard.entitlements');
  assert.deepEqual([...entitlements.matchAll(/<key>([^<]+)<\/key>/g)].map(match => match[1]), ['com.apple.security.application-groups']);
  assert.deepEqual([...entitlements.matchAll(/<string>([^<]+)<\/string>/g)].map(match => match[1]), ['group.jp.qleap.ifakerx']);
});

test('accessibility identifiers are unique, new and exact', () => {
  const text = read('KeyboardViewController.swift');
  const ids = [...text.matchAll(/"(ifakerx[A-Za-z]+)"/g)].map(match => match[1]);
  assert.deepEqual(ids.sort(), [
    'ifakerxKeyboardDelete',
    'ifakerxKeyboardInsertAddress', 'ifakerxKeyboardInsertCity', 'ifakerxKeyboardInsertEmail', 'ifakerxKeyboardInsertFamily',
    'ifakerxKeyboardInsertGiven', 'ifakerxKeyboardInsertName', 'ifakerxKeyboardInsertPostal', 'ifakerxKeyboardInsertPrefecture',
    'ifakerxKeyboardInsertTown',
    'ifakerxKeyboardReload', 'ifakerxKeyboardReturn', 'ifakerxKeyboardStatus', 'ifakerxNextKeyboard',
  ]);
  assert.doesNotMatch(text, /"probe|"keyboardInsert/);
  assert.match(read('KeyboardEnvironment.swift'), /group\.jp\.qleap\.ifakerx/);
  assert.match(read('KeyboardEnvironment.swift'), /KeyboardData/);
});

test('editing keys only delete backward and insert a line break', () => {
  const source = read('KeyboardViewController.swift');
  assert.match(source, /textDocumentProxy\.deleteBackward\(\)/);
  assert.match(source, /textDocumentProxy\.insertText\("\\n"\)/);
});

test('ja and en localizations have identical keys and every used key exists', () => {
  const keys = lang => {
    const text = read(`${lang}.lproj/Localizable.strings`);
    const entries = [...text.matchAll(/^"([^"]+)"\s*=\s*"((?:[^"\\]|\\.)*)";$/gm)];
    assert.equal(entries.length, text.split('\n').filter(line => line.startsWith('"')).length, `${lang} syntax`);
    assert.ok(entries.every(entry => entry[2].length > 0));
    return entries.map(entry => entry[1]).sort();
  };
  const en = keys('en');
  assert.deepEqual(keys('ja'), en);
  assert.equal(new Set(en).size, en.length);
  const used = [...read('KeyboardViewController.swift').matchAll(/"(keyboard\.[A-Za-z.]+)"/g)].map(match => match[1]);
  assert.ok(used.length >= 8);
  for (const key of used) assert.ok(en.includes(key), key);
  assert.match(read('ja.lproj/Localizable.strings'), /[぀-ヿ]/);
});
