import { randomInt } from './generator-core.ts';
import type { RuntimeLike } from './browser-types.ts';
import type { AddressFile, AddressIndex, AddressRecord, AddressShard, RandomSource } from './types.ts';

export type FetchLike = (url: string) => Promise<Pick<Response, 'ok' | 'json'> | null | undefined>;

export interface AddressLoadOptions {
  crypto?: RandomSource;
  runtime?: Pick<RuntimeLike, 'getURL'>;
  fetchImpl?: FetchLike;
}

const SHARD_PATH = /^data\/addresses-[0-9]{2}\.json$/;
const POSTAL_CODE = /^[0-9]{7}$/;
const MAX_CACHED_SHARDS = 12;

let cachedIndex: AddressIndex | null = null;
const cachedShards = new Map<string, AddressShard>();

export function resetAddressCache(): void {
  cachedIndex = null;
  cachedShards.clear();
}

function nonEmptyString(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0;
}

function validateIndex(index: AddressIndex): AddressIndex {
  const valid = index && typeof index === 'object'
    && index.version === 1
    && Array.isArray(index.files)
    && index.files.length > 0
    && index.files.every((file) => file && SHARD_PATH.test(file.path) && nonEmptyString(file.prefecture)
      && Number.isInteger(file.count) && file.count > 0)
    && new Set(index.files.map((file) => file.path)).size === index.files.length
    && index.total === index.files.reduce((sum, file) => sum + file.count, 0);
  if (!valid) throw new Error('invalid address index');
  return index;
}

function validateShard(shard: AddressShard, file: AddressFile): AddressShard {
  const valid = shard && typeof shard === 'object'
    && shard.prefecture === file.prefecture
    && Array.isArray(shard.rows)
    && shard.rows.length === file.count
    && shard.rows.every((row) => Array.isArray(row) && row.length === 3
      && typeof row[0] === 'string' && POSTAL_CODE.test(row[0]) && nonEmptyString(row[1]) && nonEmptyString(row[2]));
  if (!valid) throw new Error(`invalid address shard ${file.path}`);
  return shard;
}

export function selectFile(index: Pick<AddressIndex, 'files'>, offset: number): { file: AddressFile; rowIndex: number } {
  let remaining = offset;
  for (const file of index.files) {
    if (remaining < file.count) return { file, rowIndex: remaining };
    remaining -= file.count;
  }
  throw new RangeError('offset outside index');
}

async function readJson(url: string, fetchImpl: FetchLike): Promise<unknown> {
  const response = await fetchImpl(url);
  if (!response || !response.ok) throw new Error(`address data read failed: ${url}`);
  return response.json();
}

// Map iteration order is insertion order, so re-inserting on every use keeps the least recently used shard first.
async function loadShard(file: AddressFile, runtime: Pick<RuntimeLike, 'getURL'>, fetchImpl: FetchLike): Promise<AddressShard> {
  const shard = cachedShards.get(file.path)
    ?? validateShard(await readJson(runtime.getURL(file.path), fetchImpl) as AddressShard, file);
  cachedShards.delete(file.path);
  cachedShards.set(file.path, shard);
  if (cachedShards.size > MAX_CACHED_SHARDS) cachedShards.delete(cachedShards.keys().next().value!);
  return shard;
}

export async function loadAddressCandidate({
  crypto = globalThis.crypto,
  runtime = globalThis.browser?.runtime,
  fetchImpl = globalThis.fetch?.bind(globalThis),
}: AddressLoadOptions = {}): Promise<AddressRecord> {
  if (!runtime || typeof runtime.getURL !== 'function' || typeof fetchImpl !== 'function') {
    throw new Error('address data unavailable');
  }
  if (!cachedIndex) cachedIndex = validateIndex(await readJson(runtime.getURL('data/index.json'), fetchImpl) as AddressIndex);
  const { file, rowIndex } = selectFile(cachedIndex, randomInt(cachedIndex.total, crypto));
  const [postalCode, city, town] = (await loadShard(file, runtime, fetchImpl)).rows[rowIndex];
  return { postalCode, prefecture: file.prefecture, city, town };
}
