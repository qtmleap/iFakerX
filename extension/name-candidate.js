import { NAME_DATA } from './name-data.js';
import { NAME_STYLES, randomInt } from './generator-core.js';

function freezePool(tuples) {
  return Object.freeze(tuples.map((tuple) => Object.freeze(tuple)));
}

const FAMILY = freezePool(NAME_DATA.family);
const MALE = freezePool(NAME_DATA.male);
const FEMALE = freezePool(NAME_DATA.female);
const NEUTRAL = freezePool(NAME_DATA.neutral);

export const NAME_POOLS = Object.freeze({
  family: FAMILY, male: MALE, female: FEMALE, neutral: NEUTRAL,
  any: Object.freeze([...new Map([...MALE, ...FEMALE, ...NEUTRAL].map(tuple => [JSON.stringify(tuple.slice(0, 2)), tuple])).values()]),
});

export function pickName({ crypto: source = globalThis.crypto, nameStyle = 'any' } = {}) {
  const givenPool = NAME_STYLES.includes(nameStyle) ? NAME_POOLS[nameStyle] : NAME_POOLS.any;
  const [family, familyKana] = FAMILY[randomInt(FAMILY.length, source)];
  const [given, givenKana, romaji] = givenPool[randomInt(givenPool.length, source)];
  return { family, given, familyKana, givenKana, romaji };
}
