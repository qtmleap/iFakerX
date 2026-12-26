import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadAddressCandidate, resetAddressCache } from '../extension/src/address-data.ts';

const BASE = 'safari-web-extension://own/';
const runtime = { getURL: (relative) => `${BASE}${relative}` };
const files = Array.from({ length: 14 }, (_, position) => ({
  path: `data/addresses-${String(position + 1).padStart(2, '0')}.json`, prefecture: `県${position}`, count: 1,
}));
const index = { version: 1, total: files.length, files };

// One row per shard, so the random offset is the shard number.
function loader() {
  const reads = [];
  const fetchImpl = async (url) => {
    const relative = url.slice(BASE.length);
    if (relative === 'data/index.json') return { ok: true, json: async () => structuredClone(index) };
    const position = files.findIndex((file) => file.path === relative);
    reads.push(position);
    return { ok: true, json: async () => ({ prefecture: files[position].prefecture, rows: [['1000001', '市', `町${position}`]] }) };
  };
  const load = async (position) => {
    const crypto = { getRandomValues(buffer) { buffer[0] = position; return buffer; } };
    assert.equal((await loadAddressCandidate({ crypto, runtime, fetchImpl })).town, `町${position}`);
  };
  const loadAll = async (positions) => { for (const position of positions) await load(position); };
  return { reads, load, loadAll };
}

const range = (length) => Array.from({ length }, (_, position) => position);

beforeEach(() => resetAddressCache());

test('twelve prefectures stay cached', async () => {
  const { reads, loadAll } = loader();
  await loadAll(range(12));
  await loadAll(range(12));
  assert.deepEqual(reads, range(12));
});

test('the thirteenth prefecture evicts only the oldest one', async () => {
  const { reads, loadAll } = loader();
  await loadAll(range(13));
  reads.length = 0;
  await loadAll([...range(12).slice(1), 12]);
  assert.deepEqual(reads, []);
  await loadAll([0]);
  assert.deepEqual(reads, [0]);
});

test('a cache hit refreshes recency', async () => {
  const { reads, loadAll } = loader();
  await loadAll([...range(12), 0, 12]);
  reads.length = 0;
  await loadAll([0]);
  assert.deepEqual(reads, [], 'the reused shard survives');
  await loadAll([1]);
  assert.deepEqual(reads, [1], 'the least recently used shard was evicted');
});

test('simultaneous loads at capacity return their own rows and stay bounded', async () => {
  const { reads, load, loadAll } = loader();
  await loadAll(range(12));
  await Promise.all([load(12), load(13), load(12)]);
  reads.length = 0;
  await loadAll([...range(12).slice(2), 12, 13]);
  assert.deepEqual(reads, []);
  await loadAll([0]);
  assert.deepEqual(reads, [0]);
});
