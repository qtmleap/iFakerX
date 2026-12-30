import fs from 'node:fs';
import { pickName } from '../../extension/src/generator.ts';
import { loadNameCandidate } from '../../extension/src/name-candidate.ts';

// What the real background answers to a page's `name` request.
export const nameReply = message => ({ ok: true, name: pickName({ nameStyle: message.nameStyle }) });

const resource = name => new URL(`../../extension/${name}`, import.meta.url);
/** The name loader of the real background, reading the shipped data from disk, as Node cannot fetch from an extension. */
export const loadShippedName = options => loadNameCandidate({ ...options, runtime: { getURL: name => resource(name).href },
  fetchImpl: async url => ({ ok: true, json: async () => JSON.parse(fs.readFileSync(new URL(url), 'utf8')) }) });
