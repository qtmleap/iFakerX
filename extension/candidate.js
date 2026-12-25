import { randomInt, DEFAULT_PASSWORD_POLICY } from './generator-core.js';
import { generateFormPassword } from './password-form.js';

const SUFFIX = 'abcdefghijklmnopqrstuvwxyz0123456789';
const BIRTHDAY_DAYS = 11323;
const DAY_MILLISECONDS = 86_400_000;

function nameFields({ family, given, familyKana, givenKana, romaji }, source, usernameSeparator) {
  let suffix = '';
  for (let position = 0; position < 6; position++) suffix += SUFFIX[randomInt(SUFFIX.length, source)];
  return {
    family, given, familyKana, givenKana,
    fullName: `${family} ${given}`,
    fullKana: `${familyKana} ${givenKana}`,
    username: `${romaji}${usernameSeparator === '_' ? '_' : '-'}${suffix}`,
  };
}

export function composeCandidate(name, { crypto: source = globalThis.crypto, usernameSeparator,
  passwordPolicy = DEFAULT_PASSWORD_POLICY, passwordConstraints } = {}) {
  return {
    ...(name ? nameFields(name, source, usernameSeparator) : {}),
    password: generateFormPassword(source, passwordPolicy, passwordConstraints),
    birthday: new Date(randomInt(BIRTHDAY_DAYS, source) * DAY_MILLISECONDS).toISOString().slice(0, 10).replaceAll('-', '/'),
  };
}

// The name pools stay in the background. Only the name style is sent there; hints about the form are applied here.
export async function generatePageCandidate({ nameStyle = 'any', ...options } = {}, { loadName } = {}) {
  return composeCandidate(loadName ? await loadName(nameStyle) : null, options);
}
