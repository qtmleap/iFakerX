import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { NAME_DATA } from '../extension/name-data.js';
import { NAME_POOLS, generateCandidate } from '../extension/src/generator.ts';
import { buildBackgroundScript, buildInlineScript } from '../extension/build.ts';

const root = new URL('../', import.meta.url);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

test('name data and original inputs match the recorded hashes and counts', async () => {
  const metadata = JSON.parse(await fs.readFile(new URL('data/names/metadata.json', root), 'utf8'));
  assert.deepEqual(metadata.counts, { family: 5000, male: 5000, female: 5000, neutral: 1000 });
  for (const [filename, recorded] of Object.entries(metadata.sources)) {
    const bytes = await fs.readFile(new URL(`data/names/source/${filename}`, root));
    assert.equal(sha256(bytes), recorded.sha256, filename);
    assert.equal(bytes.length, recorded.bytes, filename);
  }
  const module = await fs.readFile(new URL('extension/name-data.js', root));
  assert.equal(sha256(module), metadata.output.sha256);
  assert.equal(module.length, metadata.output.bytes);
  for (const [style, tuples] of Object.entries(NAME_DATA)) {
    assert.equal(tuples.length, metadata.counts[style]);
    assert.deepEqual(NAME_POOLS[style], tuples, style);
  }
});

test('surnames and given names are drawn independently from the complete balanced data', () => {
  for (const style of ['male', 'female', 'neutral']) {
    const [given, givenKana, romaji] = NAME_DATA[style].at(-1);
    for (const familyIndex of [0, 4999]) {
      const draws = [familyIndex, NAME_DATA[style].length - 1];
      const crypto = { getRandomValues(buffer) { buffer[0] = draws.length ? draws.shift() : 0; return buffer; } };
      const candidate = generateCandidate({ nameStyle: style, crypto });
      assert.deepEqual([candidate.family, candidate.familyKana], NAME_DATA.family[familyIndex].slice(0, 2));
      assert.deepEqual([candidate.given, candidate.givenKana, candidate.username], [given, givenKana, `${romaji}-aaaaaa`]);
    }
  }
});

test('the name dictionary is bundled once, in the background, and never in the page script', () => {
  // The first entry of the dictionary, however the bundler quotes it.
  const entry = new RegExp(`\\[${NAME_DATA.family[0].map(value => `["'\`]${value}["'\`]`).join(',\\s*')}\\]`, 'g');
  const copies = script => [...script.matchAll(entry)].length;
  for (const profile of [{ kind: 'debug-local' }, { kind: 'permission-scoped-https' }]) {
    assert.deepEqual([copies(buildBackgroundScript({ profile })), copies(buildInlineScript({ profile }))], [1, 0]);
  }
});
