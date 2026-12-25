import { composeCandidate } from './candidate.js';
import { pickName } from './name-candidate.js';

export { NAME_STYLES, randomInt, normalizePasswordPolicy, DEFAULT_PASSWORD_POLICY } from './generator-core.js';
export { NAME_POOLS } from './name-candidate.js';

// Whole candidates in one call, for tools and tests. The extension draws the name in the background instead.
export function generateCandidate({ crypto, nameStyle, ...options } = {}) {
  return composeCandidate(pickName({ crypto, nameStyle }), { crypto, ...options });
}
