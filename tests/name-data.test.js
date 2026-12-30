import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { NAME_DATA, NAME_POOLS, generateCandidate } from '../extension/src/generator.ts';
import { createNamePicker, loadNameCandidate, resetNameCache } from '../extension/src/name-candidate.ts';
import { installBackground } from '../extension/src/background.ts';
import { buildBackgroundScript, buildInlineScript } from '../extension/build.ts';
import { buildHmeScripts } from '../experimental/hme/build.ts';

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
  const dataset = await fs.readFile(new URL('extension/data/names.json', root));
  assert.equal(sha256(dataset), metadata.output.sha256);
  assert.equal(dataset.length, metadata.output.bytes);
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

test('no script embeds the name dictionary, however the bundler quotes it', async () => {
  const entries = Object.values(NAME_DATA).flatMap(tuples => [tuples[0], tuples.at(-1)])
    .map(tuple => new RegExp(`\\[${tuple.map(value => `["'\`]${value}["'\`]`).join(',\\s*')}\\]`));
  const production = { kind: 'permission-scoped-https' };
  const hme = buildHmeScripts({ profile: production });
  const checkedIn = await fs.readFile(new URL('extension/background-entry.js', root), 'utf8');
  for (const entry of entries) assert.match(JSON.stringify(NAME_DATA), entry);
  for (const script of [checkedIn, buildBackgroundScript(), buildBackgroundScript({ profile: production }), buildInlineScript(), hme.background, hme.inline]) {
    for (const entry of entries) assert.doesNotMatch(script, entry);
  }
  assert.ok(Buffer.byteLength(checkedIn) < 40_000, `${Buffer.byteLength(checkedIn)} bytes`);
  await assert.rejects(fs.access(new URL('extension/name-data.js', root)));
});

const NAMES_URL = 'safari-web-extension://own/data/names.json';
const runtime = { getURL: relative => `safari-web-extension://own/${relative}` };
const small = () => ({ family: [['山田', 'ヤマダ', 'yamada']], male: [['太郎', 'タロウ', 'tarou']], female: [['花子', 'ハナコ', 'hanako']], neutral: [['葵', 'アオイ', 'aoi']] });
const respond = (data, requested = []) => async url => { requested.push(url); return { ok: true, json: async () => structuredClone(data) }; };
const drawing = (...draws) => ({ getRandomValues(buffer) { buffer[0] = draws.shift() ?? 0; return buffer; } });

beforeEach(() => resetNameCache());

test('the names are read by the first request alone and drawn as the generator draws them', async () => {
  const requested = [];
  const fetchImpl = respond(NAME_DATA, requested);
  assert.deepEqual(requested, []);
  for (const nameStyle of ['any', 'male', 'female', 'neutral']) {
    const last = NAME_POOLS[nameStyle].length - 1;
    const [family, familyKana] = NAME_DATA.family[4999];
    const [given, givenKana, romaji] = NAME_POOLS[nameStyle][last];
    assert.deepEqual(await loadNameCandidate({ crypto: drawing(4999, last), nameStyle, runtime, fetchImpl }), { family, given, familyKana, givenKana, romaji });
    assert.deepEqual(requested, [NAMES_URL]);
  }
  resetNameCache();
  await loadNameCandidate({ runtime, fetchImpl });
  assert.equal(requested.length, 2);
});

test('a loader and a picker draw from the pools of the given data', async () => {
  const expected = { family: '山田', given: '花子', familyKana: 'ヤマダ', givenKana: 'ハナコ', romaji: 'hanako' };
  assert.deepEqual(createNamePicker(small())({ nameStyle: 'female' }), expected);
  assert.deepEqual(await loadNameCandidate({ nameStyle: 'female', runtime, fetchImpl: respond(small()) }), expected);
  assert.equal((await loadNameCandidate({ crypto: drawing(0, 2), runtime, fetchImpl: respond(small()) })).given, '葵');
});

test('unavailable, failed and malformed name data is refused and never cached', async () => {
  const fetchImpl = respond(small());
  for (const options of [{ fetchImpl }, { runtime: {}, fetchImpl }, { runtime, fetchImpl: null }]) await assert.rejects(loadNameCandidate(options), /name data unavailable/);
  for (const response of [null, undefined, { ok: false, json: async () => small() }]) {
    await assert.rejects(loadNameCandidate({ runtime, fetchImpl: async () => response }), /name data read failed/);
  }
  await assert.rejects(loadNameCandidate({ runtime, fetchImpl: async () => { throw new Error('offline'); } }), /offline/);
  await assert.rejects(loadNameCandidate({ runtime, fetchImpl: async () => new Response('{"family":') }), SyntaxError);
  const { neutral, ...incomplete } = small();
  const broken = [null, [], 'names', {}, incomplete, { ...small(), extra: neutral }];
  for (const pool of ['family', 'male', 'female', 'neutral']) {
    for (const rows of [[], null, { 0: neutral[0], length: 1 }, [['葵', 'アオイ']], [['葵', 'アオイ', 'aoi', 'x']], [['', 'アオイ', 'aoi']], [['葵', 1, 'aoi']], ['葵ア']]) {
      broken.push({ ...small(), [pool]: rows });
    }
  }
  for (const data of broken) await assert.rejects(loadNameCandidate({ runtime, fetchImpl: respond(data) }), /invalid name data/, JSON.stringify(data));
  const requested = [];
  assert.equal((await loadNameCandidate({ nameStyle: 'male', runtime, fetchImpl: respond(small(), requested) })).given, '太郎');
  assert.deepEqual(requested, [NAMES_URL]);
});

test('the background reads the names from its own runtime and answers a failure as a refused request', async context => {
  const channel = () => { const listeners = []; return { addListener: listener => { listeners.push(listener); }, removeListener() {}, emit: value => listeners.forEach(listener => listener(value)) }; };
  const url = 'http://localhost:8769/signup';
  const own = { id: 'own', ...runtime, onMessage: channel(), onConnect: channel() };
  const stored = { ifakerxSitePolicyV3: { version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [] } };
  installBackground({ profile: { kind: 'debug-local' }, browserApi: { runtime: own, storage: { local: { get: async () => structuredClone(stored) } },
    permissions: { contains: async () => true }, tabs: { get: async id => ({ id, url, active: true }) },
    scripting: { getRegisteredContentScripts: async () => [], unregisterContentScripts: async () => {} } } });
  const requested = [];
  let served = { ok: false };
  context.mock.method(globalThis, 'fetch', async address => { requested.push(address); return served; });
  const port = { name: 'ifakerx-page-v4', sender: { id: 'own', frameId: 0, tab: { id: 1 }, url }, onMessage: channel(), onDisconnect: channel(), disconnect() {} };
  own.onConnect.emit(port);
  const ask = requestId => new Promise(resolve => {
    port.postMessage = resolve;
    port.onMessage.emit({ protocol: 4, type: 'name', requestId, nameStyle: 'female' });
  });
  assert.deepEqual(requested, []);
  assert.deepEqual(await ask(1), { ok: false, reason: 'request-denied', protocol: 4, type: 'response', requestId: 1 });
  served = { ok: true, json: async () => small() };
  assert.equal((await ask(2)).name.given, '花子');
  assert.equal((await ask(3)).name.given, '花子');
  assert.deepEqual(requested, [NAMES_URL, NAMES_URL]);
});
