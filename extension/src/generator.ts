import { readFileSync } from 'node:fs';
import { composeCandidate } from './candidate.ts';
import { buildPools, createNamePicker } from './name-candidate.ts';
import type { Candidate, CandidateOptions, NameData } from './types.ts';

export { NAME_STYLES, randomInt, normalizePasswordPolicy, DEFAULT_PASSWORD_POLICY } from './generator-core.ts';

export const NAME_DATA = JSON.parse(readFileSync(new URL('../data/names.json', import.meta.url), 'utf8')) as NameData;
export const NAME_POOLS = buildPools(NAME_DATA);
export const pickName = createNamePicker(NAME_DATA);

// Whole candidates in one call, for tools and tests. The extension draws the name in the background instead.
export function generateCandidate({ crypto, nameStyle, ...options }: CandidateOptions = {}): Candidate {
  return composeCandidate(pickName({ crypto, nameStyle }), { crypto, ...options });
}
