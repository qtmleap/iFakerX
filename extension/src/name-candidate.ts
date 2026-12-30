import { NAME_STYLES, randomInt } from './generator-core.ts';
import type { FetchLike } from './address-data.ts';
import type { RuntimeLike } from './browser-types.ts';
import type { NameData, NamePools, NameStyle, NameTuple, PersonProfile, RandomSource } from './types.ts';

export interface NamePickOptions {
  crypto?: RandomSource;
  nameStyle?: NameStyle;
}

export interface NameLoadOptions extends NamePickOptions {
  runtime?: Pick<RuntimeLike, 'getURL'>;
  fetchImpl?: FetchLike;
}

export type NamePicker = (options?: NamePickOptions) => PersonProfile;

const DATA_POOLS = ['family', 'male', 'female', 'neutral'] as const;

let cachedPicker: NamePicker | null = null;

export function resetNameCache(): void {
  cachedPicker = null;
}

function validateNameData(data: NameData): NameData {
  const valid = data && typeof data === 'object'
    && Object.keys(data).length === DATA_POOLS.length
    && DATA_POOLS.every((pool) => Array.isArray(data[pool]) && data[pool].length > 0
      && data[pool].every((tuple) => Array.isArray(tuple) && tuple.length === 3
        && tuple.every((value) => typeof value === 'string' && value.length > 0)));
  if (!valid) throw new Error('invalid name data');
  return data;
}

function freezePool(tuples: NameTuple[]) {
  return Object.freeze(tuples.map((tuple) => Object.freeze(tuple)));
}

export function buildPools(data: NameData): NamePools {
  const family = freezePool(data.family);
  const male = freezePool(data.male);
  const female = freezePool(data.female);
  const neutral = freezePool(data.neutral);
  return Object.freeze({
    family, male, female, neutral,
    any: Object.freeze([...new Map([...male, ...female, ...neutral].map(tuple => [JSON.stringify(tuple.slice(0, 2)), tuple])).values()]),
  });
}

function drawName(pools: NamePools, { crypto: source = globalThis.crypto, nameStyle = 'any' }: NamePickOptions = {}): PersonProfile {
  const givenPool = NAME_STYLES.includes(nameStyle) ? pools[nameStyle] : pools.any;
  const [family, familyKana] = pools.family[randomInt(pools.family.length, source)];
  const [given, givenKana, romaji] = givenPool[randomInt(givenPool.length, source)];
  return { family, given, familyKana, givenKana, romaji };
}

export function createNamePicker(data: NameData): NamePicker {
  const pools = buildPools(data);
  return (options) => drawName(pools, options);
}

async function readNameData(url: string, fetchImpl: FetchLike): Promise<NameData> {
  const response = await fetchImpl(url);
  if (!response || !response.ok) throw new Error(`name data read failed: ${url}`);
  return validateNameData(await response.json() as NameData);
}

// A nonpersistent background restarts often, so the names are only read by the first request that needs them.
export async function loadNameCandidate({
  crypto = globalThis.crypto,
  nameStyle,
  runtime = globalThis.browser?.runtime,
  fetchImpl = globalThis.fetch?.bind(globalThis),
}: NameLoadOptions = {}): Promise<PersonProfile> {
  if (!runtime || typeof runtime.getURL !== 'function' || typeof fetchImpl !== 'function') {
    throw new Error('name data unavailable');
  }
  cachedPicker ??= createNamePicker(await readNameData(runtime.getURL('data/names.json'), fetchImpl));
  return cachedPicker({ crypto, nameStyle });
}
