import { NAME_DATA } from './name-data.js';
import { NAME_STYLES as nameStyles, randomInt as secureRandomInt, normalizePasswordPolicy as normalizePolicy, DEFAULT_PASSWORD_POLICY as defaultPolicy } from './generator-core.js';
import { generateFormPassword } from './password-form.js';

function freezePool(tuples) {
  return Object.freeze(tuples.map((tuple) => Object.freeze(tuple)));
}

const FAMILY = freezePool(NAME_DATA.family);
const MALE = freezePool(NAME_DATA.male);
const FEMALE = freezePool(NAME_DATA.female);
const NEUTRAL = freezePool(NAME_DATA.neutral);

export const NAME_STYLES = nameStyles;
export const randomInt = secureRandomInt;
export const normalizePasswordPolicy = normalizePolicy;
export const DEFAULT_PASSWORD_POLICY = defaultPolicy;
export const NAME_POOLS = Object.freeze({
  family: FAMILY, male: MALE, female: FEMALE, neutral: NEUTRAL,
  any: Object.freeze([...new Map([...MALE, ...FEMALE, ...NEUTRAL].map(tuple => [JSON.stringify(tuple.slice(0, 2)), tuple])).values()]),
});

const SUFFIX = 'abcdefghijklmnopqrstuvwxyz0123456789';
const BIRTHDAY_DAYS = 11323;
const DAY_MILLISECONDS = 86_400_000;

const pick = (alphabet, source) => alphabet[randomInt(alphabet.length, source)];

export function generateCandidate({ crypto: source = globalThis.crypto, nameStyle = 'any', usernameSeparator, passwordPolicy = defaultPolicy, passwordConstraints } = {}) {
  const givenPool = NAME_STYLES.includes(nameStyle) ? NAME_POOLS[nameStyle] : NAME_POOLS.any;
  const [family, familyKana] = FAMILY[randomInt(FAMILY.length, source)];
  const [given, givenKana, romaji] = givenPool[randomInt(givenPool.length, source)];
  let suffix = '';
  for (let position = 0; position < 6; position++) suffix += pick(SUFFIX, source);
  return {
    family, given, familyKana, givenKana,
    fullName: `${family} ${given}`,
    fullKana: `${familyKana} ${givenKana}`,
    username: `${romaji}${usernameSeparator === '_' ? '_' : '-'}${suffix}`,
    password: generateFormPassword(source, passwordPolicy, passwordConstraints),
    birthday: new Date(randomInt(BIRTHDAY_DAYS, source) * DAY_MILLISECONDS).toISOString().slice(0, 10).replaceAll('-', '/'),
  };
}
