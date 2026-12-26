import test from 'node:test';
import assert from 'node:assert/strict';
import { generateCandidate, randomInt } from '../extension/src/generator.ts';
import * as generator from '../extension/src/generator.ts';

function indexedSource(familyIndex, givenIndex) {
  const values = [familyIndex, givenIndex];
  return { getRandomValues(buffer) { buffer[0] = values.length ? values.shift() : 0; return buffer; } };
}

test('balanced name pools contain 5000 unique surnames and male and female names', () => {
  assert.deepEqual(generator.NAME_STYLES, ['any', 'male', 'female', 'neutral']);
  for (const style of ['family', 'male', 'female']) {
    assert.equal(generator.NAME_POOLS[style].length, 5000, style);
    assert.equal(new Set(generator.NAME_POOLS[style].map(([name]) => name)).size, 5000, style);
  }
  assert.equal(generator.NAME_POOLS.neutral.length, 1000);
  const unique = new Map();
  for (const style of ['male', 'female', 'neutral']) {
    for (const tuple of generator.NAME_POOLS[style]) unique.set(JSON.stringify(tuple.slice(0, 2)), tuple);
  }
  assert.equal(generator.NAME_POOLS.any.length, unique.size);
  assert.deepEqual(new Set(generator.NAME_POOLS.any.map(tuple => JSON.stringify(tuple.slice(0, 2)))), new Set(unique.keys()));
});

test('all name tuples have valid linked fields and immutable pools', () => {
  assert.ok(Object.isFrozen(generator.NAME_STYLES));
  assert.ok(Object.isFrozen(generator.NAME_POOLS));
  for (const pool of Object.values(generator.NAME_POOLS)) {
    assert.ok(Object.isFrozen(pool));
    for (const tuple of pool) {
      assert.ok(Object.isFrozen(tuple));
      assert.equal(tuple.length, 3);
      assert.match(tuple[0], /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々〆]+$/u);
      assert.match(tuple[1], /^[ァ-ヶヷ-ヺー]+$/u);
      assert.match(tuple[2], /^[a-z]{1,24}$/);
    }
  }
  assert.throws(() => { generator.NAME_POOLS.male[0][1] = 'カイヘン'; }, TypeError);
});

test('name presets reach every member and keep kana and username linked to the selected tuple', () => {
  assert.ok(generator.NAME_POOLS, 'name pools must be exported');
  for (const style of ['any', 'male', 'female', 'neutral']) {
    const tuples = generator.NAME_POOLS[style];
    const reached = new Set();
    for (let givenIndex = 0; givenIndex < tuples.length; givenIndex++) {
      const candidate = generateCandidate({ nameStyle: style, crypto: indexedSource(0, givenIndex) });
      const [name, kana, romaji] = tuples[givenIndex];
      assert.equal(candidate.given, name, style);
      assert.equal(candidate.givenKana, kana, name);
      assert.equal(candidate.username, `${romaji}-aaaaaa`, name);
      assert.equal(candidate.fullName, `${generator.NAME_POOLS.family[0][0]} ${name}`);
      assert.equal(candidate.fullKana, `${generator.NAME_POOLS.family[0][1]} ${kana}`);
      assert.deepEqual(Object.keys(candidate).sort(), ['birthday', 'family', 'familyKana', 'fullKana', 'fullName', 'given', 'givenKana', 'password', 'username']);
      reached.add(JSON.stringify([candidate.given, candidate.givenKana]));
    }
    assert.equal(reached.size, tuples.length, style);
  }
  for (let familyIndex = 0; familyIndex < generator.NAME_POOLS.family.length; familyIndex++) {
    const candidate = generateCandidate({ crypto: indexedSource(familyIndex, 0) });
    assert.deepEqual([candidate.family, candidate.familyKana], generator.NAME_POOLS.family[familyIndex].slice(0, 2));
  }
});

test('missing and unknown direct generator styles use the complete any pool', () => {
  for (const style of [undefined, 'unrecognized', null]) {
    const familyIndex = generator.NAME_POOLS.family.length - 1;
    const candidate = generateCandidate({ nameStyle: style, crypto: indexedSource(familyIndex, generator.NAME_POOLS.any.length - 1) });
    const [given, kana, romaji] = generator.NAME_POOLS.any.at(-1);
    assert.equal(candidate.family, generator.NAME_POOLS.family[familyIndex][0]);
    assert.equal(candidate.given, given);
    assert.equal(candidate.givenKana, kana);
    assert.equal(candidate.username, `${romaji}-aaaaaa`);
  }
});

test('password: 32 chars with every class, many samples', () => {
  const seen = new Set();
  for (let iteration = 0; iteration < 300; iteration++) {
    const { password } = generateCandidate();
    assert.equal(password.length, 32);
    assert.match(password, /[A-Z]/);
    assert.match(password, /[a-z]/);
    assert.match(password, /[0-9]/);
    assert.match(password, /[^A-Za-z0-9]/);
    assert.doesNotMatch(password, /\s/);
    seen.add(password);
  }
  assert.equal(seen.size, 300);
});

test('randomInt rejects biased samples (rejection sampling)', () => {
  const samples = [0xffffffff, 0xfffffffa, 7];
  const fakeSource = { getRandomValues(buffer) { buffer[0] = samples.shift(); return buffer; } };
  assert.equal(randomInt(10, fakeSource), 7);
  assert.equal(samples.length, 0);
});

test('randomInt stays in range and covers it', () => {
  const hits = new Set();
  for (let iteration = 0; iteration < 2000; iteration++) {
    const value = randomInt(6);
    assert.ok(Number.isInteger(value) && value >= 0 && value < 6);
    hits.add(value);
  }
  assert.equal(hits.size, 6);
});

test('username: valid chars, CSPRNG suffix makes it unique', () => {
  const names = new Set();
  for (let iteration = 0; iteration < 200; iteration++) {
    const { username } = generateCandidate();
    assert.match(username, /^[a-z][a-z0-9._-]{5,31}$/);
    assert.match(username, /-[a-z0-9]{6}$/);
    names.add(username);
  }
  assert.equal(names.size, 200);
});

test('username suffix and password come from the supplied crypto source', () => {
  const makeSource = (seed) => ({ getRandomValues(buffer) { for (let index = 0; index < buffer.length; index++) buffer[index] = (seed + index * 7919) >>> 0; return buffer; } });
  const first = generateCandidate({ crypto: makeSource(1) });
  const second = generateCandidate({ crypto: makeSource(123456) });
  assert.notEqual(first.username, second.username);
  assert.notEqual(first.password, second.password);
});

test('names: Japanese, katakana kana, full = family + space + given', () => {
  for (let iteration = 0; iteration < 100; iteration++) {
    const candidate = generateCandidate();
    assert.match(candidate.family, /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々〆]+$/u);
    assert.match(candidate.given, /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々〆]+$/u);
    assert.match(candidate.familyKana, /^[ァ-ヶヷ-ヺー]+$/u);
    assert.match(candidate.givenKana, /^[ァ-ヶヷ-ヺー]+$/u);
    assert.equal(candidate.fullName, `${candidate.family} ${candidate.given}`);
    assert.equal(candidate.fullKana, `${candidate.familyKana} ${candidate.givenKana}`);
  }
});
