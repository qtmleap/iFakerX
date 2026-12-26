import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { loadAddressCandidate, resetAddressCache, selectFile } from '../extension/src/address-data.ts';

const extensionRoot = new URL('../extension/', import.meta.url);
const index = JSON.parse(fs.readFileSync(new URL('data/index.json', extensionRoot), 'utf8'));
const BASE = 'safari-web-extension://own/';

const runtime = { getURL: (relative) => `${BASE}${relative}` };

function bundleFetch(overrides = {}, requested = []) {
  return async (url) => {
    requested.push(url);
    const relative = url.slice(BASE.length);
    if (relative in overrides) return { ok: true, json: async () => structuredClone(overrides[relative]) };
    if (!url.startsWith(BASE)) return { ok: false };
    return { ok: true, json: async () => JSON.parse(fs.readFileSync(new URL(relative, extensionRoot), 'utf8')) };
  };
}

function fixedCrypto(value) {
  return { getRandomValues(buffer) { buffer[0] = value; return buffer; } };
}

function readShard(file) {
  return JSON.parse(fs.readFileSync(new URL(file.path, extensionRoot), 'utf8'));
}

beforeEach(() => resetAddressCache());

test('index counts match shards, totals and prefectures', () => {
  assert.equal(index.version, 1);
  assert.equal(index.files.length, 47);
  assert.match(index.archiveSha256, /^[0-9a-f]{64}$/);
  assert.match(index.csvSha256, /^[0-9a-f]{64}$/);
  assert.ok(index.source && index.license && index.processing);
  let total = 0;
  for (const file of index.files) {
    const shard = readShard(file);
    assert.equal(shard.prefecture, file.prefecture);
    assert.equal(shard.rows.length, file.count);
    total += file.count;
  }
  assert.equal(index.total, total);
});

test('shard bytes and sha256 match the index', () => {
  for (const file of index.files) {
    const bytes = fs.readFileSync(new URL(file.path, extensionRoot));
    assert.equal(bytes.length, file.bytes, file.path);
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), file.sha256, file.path);
  }
});

test('every shard row is a well formed strict tuple', () => {
  for (const file of index.files) {
    for (const [postalCode, city, town] of readShard(file).rows) {
      assert.match(postalCode, /^[0-9]{7}$/);
      assert.ok(city && town, postalCode);
      assert.doesNotMatch(town, /[（）、〜～]|番地|階|ビル|区画/);
    }
  }
});

test('leading zero postal codes survive and real Kosuge explanations are excluded', () => {
  const hokkaido = readShard(index.files[0]).rows;
  assert.ok(hokkaido.some(([postalCode]) => postalCode.startsWith('0')));
  assert.ok(hokkaido.some(([postalCode, city, town]) => postalCode === '0640941' && city === '札幌市中央区' && town === '旭ケ丘'));
  const all = index.files.flatMap((file) => readShard(file).rows);
  assert.ok(all.some(([postalCode, city, town]) => postalCode === '1240001' && city === '葛飾区' && town === '小菅'));
  for (const code of ['4090142', '4090211', '4090200', '2860127', '2820027', '0600042']) {
    assert.ok(!all.some(([postalCode]) => postalCode === code), code);
  }
  assert.ok(!all.some(([, , town]) => town.includes('次に') || town.includes('以下に掲載がない場合')));
});

test('loader picks the weighted global row and fetches only own index plus one shard', async () => {
  const requested = [];
  const last = index.files[index.files.length - 1];
  const lastRows = readShard(last).rows;
  const candidate = await loadAddressCandidate({ crypto: fixedCrypto(index.total - 1), runtime, fetchImpl: bundleFetch({}, requested) });
  assert.deepEqual(candidate, {
    postalCode: lastRows[last.count - 1][0], prefecture: last.prefecture,
    city: lastRows[last.count - 1][1], town: lastRows[last.count - 1][2],
  });
  assert.deepEqual(requested, [`${BASE}data/index.json`, `${BASE}${last.path}`]);
  assert.deepEqual(Object.keys(candidate), ['postalCode', 'prefecture', 'city', 'town']);

  const first = await loadAddressCandidate({ crypto: fixedCrypto(0), runtime, fetchImpl: bundleFetch({}, requested) });
  assert.equal(first.prefecture, index.files[0].prefecture);
  assert.equal(first.postalCode, readShard(index.files[0]).rows[0][0]);
});

test('selectFile crosses shard boundaries exactly', () => {
  const small = { files: [{ count: 2 }, { count: 3 }] };
  assert.deepEqual(selectFile(small, 1), { file: small.files[0], rowIndex: 1 });
  assert.deepEqual(selectFile(small, 2), { file: small.files[1], rowIndex: 0 });
  assert.throws(() => selectFile(small, 5), RangeError);
});

test('index and shards are cached in memory', async () => {
  const requested = [];
  const fetchImpl = bundleFetch({}, requested);
  await loadAddressCandidate({ crypto: fixedCrypto(0), runtime, fetchImpl });
  await loadAddressCandidate({ crypto: fixedCrypto(1), runtime, fetchImpl });
  assert.equal(requested.length, 2);
});

test('malformed index, shards, rows and reads throw', async () => {
  const first = index.files[0];
  const run = (overrides, fetchImpl) => loadAddressCandidate({ crypto: fixedCrypto(0), runtime, fetchImpl: fetchImpl ?? bundleFetch(overrides) });
  const rejects = async (overrides, fetchImpl) => {
    resetAddressCache();
    await assert.rejects(run(overrides, fetchImpl));
  };
  await rejects({ 'data/index.json': { ...index, total: index.total + 1 } });
  await rejects({ 'data/index.json': { ...index, version: 2 } });
  await rejects({ 'data/index.json': { ...index, files: [{ ...first, path: '../outside.json' }] , total: first.count } });
  await rejects({ 'data/index.json': { ...index, files: [{ ...first, path: 'https://example.com/a.json' }], total: first.count } });
  const shard = readShard(first);
  await rejects({ [first.path]: { ...shard, rows: shard.rows.slice(1) } });
  await rejects({ [first.path]: { ...shard, prefecture: '東京都' } });
  await rejects({ [first.path]: { ...shard, rows: [['640941', ...shard.rows[0].slice(1)], ...shard.rows.slice(1)] } });
  await rejects({ [first.path]: { ...shard, rows: [[640941, 'a', 'b'], ...shard.rows.slice(1)] } });
  await rejects({ [first.path]: { ...shard, rows: [[shard.rows[0][0], '', 'b'], ...shard.rows.slice(1)] } });
  await rejects({}, async () => ({ ok: false }));
  await rejects({}, async () => { throw new Error('offline'); });
  await assert.rejects(loadAddressCandidate({ crypto: fixedCrypto(0), runtime: {}, fetchImpl: bundleFetch() }));
});

test('bundled address resources are private to the extension background', () => {
  const manifest = JSON.parse(fs.readFileSync(new URL('manifest.json', extensionRoot), 'utf8'));
  assert.equal(manifest.web_accessible_resources, undefined);
  assert.deepEqual(manifest.host_permissions, ['http://localhost/*', 'http://127.0.0.1/*']);
  for (const file of index.files) assert.match(file.path, /^data\/addresses-[0-9]{2}\.json$/);
  const loader = fs.readFileSync(new URL('src/address-data.ts', extensionRoot), 'utf8');
  assert.doesNotMatch(loader, /https?:\/\/|DecompressionStream|\.gz/);
});
