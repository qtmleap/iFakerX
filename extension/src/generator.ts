import { composeCandidate } from './candidate.ts';
import { pickName } from './name-candidate.ts';
import type { Candidate, CandidateOptions } from './types.ts';

export { NAME_STYLES, randomInt, normalizePasswordPolicy, DEFAULT_PASSWORD_POLICY } from './generator-core.ts';
export { NAME_POOLS } from './name-candidate.ts';

// Whole candidates in one call, for tools and tests. The extension draws the name in the background instead.
export function generateCandidate({ crypto, nameStyle, ...options }: CandidateOptions = {}): Candidate {
  return composeCandidate(pickName({ crypto, nameStyle }), { crypto, ...options });
}
