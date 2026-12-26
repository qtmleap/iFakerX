import { NAME_DATA } from '../name-data.js';
import { NAME_STYLES, randomInt } from './generator-core.ts';
import type { NameData, NamePools, NameStyle, NameTuple, PersonProfile, RandomSource } from './types.ts';

export interface NamePickOptions {
  crypto?: RandomSource;
  nameStyle?: NameStyle;
}

export type NamePicker = (options?: NamePickOptions) => PersonProfile;

function freezePool(tuples: NameTuple[]) {
  return Object.freeze(tuples.map((tuple) => Object.freeze(tuple)));
}

function buildPools(data: NameData): NamePools {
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

export const NAME_POOLS = buildPools(NAME_DATA);

export function createNamePicker(data: NameData): NamePicker {
  const pools = buildPools(data);
  return (options) => drawName(pools, options);
}

export function pickName(options: NamePickOptions = {}): PersonProfile {
  return drawName(NAME_POOLS, options);
}
