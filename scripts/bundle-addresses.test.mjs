import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildAddressBundle, buildShards, isStrictRow } from './bundle-addresses.mjs';

const columns = ['postalCode', 'prefecture', 'city', 'town', 'prefectureKana', 'cityKana', 'townKana', 'townFlags', 'simpleTownCandidate'];
const row = (postalCode, prefecture, city, town, flags = '0000', simple = true) =>
  [postalCode, prefecture, city, town, '', '', '', flags, simple];

test('strict filter keeps simple towns and drops risky labels', () => {
  assert.equal(isStrictRow(row('0640941', '北海道', '札幌市中央区', '旭ケ丘', '0010')), true);
  for (const town of ['小菅村の次に１〜６６３番地がくる場合', '小菅（その他）', 'A、B', 'A〜B', 'A～B', '以下に掲載がない場合', '無番地', 'XXビル', '1階', '第3区画']) {
    assert.equal(isStrictRow(row('4090142', '山梨県', '北都留郡小菅村', town)), false, town);
  }
  assert.equal(isStrictRow(row('1000001', '東京都', '千代田区', '千代田', '1000')), false);
  assert.equal(isStrictRow(row('1000001', '東京都', '千代田区', '千代田', '00x0')), false);
  assert.equal(isStrictRow(row('100001', '東京都', '千代田区', '千代田')), false);
  assert.equal(isStrictRow(row('1000001', '東京都', '千代田区', '千代田', '0000', false)), false);
});

test('buildShards rejects wrong schema and non-47 prefecture sets', () => {
  assert.throws(() => buildShards({ schemaVersion: 2, columns, rows: [] }));
  assert.throws(() => buildShards({ schemaVersion: 1, columns, rows: [row('1000001', '東京都', '千代田区', '千代田')] }), /47/);
});

test('buildAddressBundle is deterministic and keeps the source intact', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ifakerx-addr-'));
  const rows = Array.from({ length: 47 }, (_, number) => row(String(number).padStart(7, '0'), `県${number}`, '市', `町${number}`));
  const sourcePath = path.join(directory, 'source.json');
  const metadataPath = path.join(directory, 'metadata.json');
  fs.writeFileSync(sourcePath, JSON.stringify({ schemaVersion: 1, columns, rows }));
  fs.writeFileSync(metadataPath, JSON.stringify({ source: 's', sourceUrl: 'u', licenseSummary: 'l', licensePage: 'p', processing: 'x', archiveSha256: 'a'.repeat(64) }));
  const before = fs.readFileSync(sourcePath);
  const readOut = (name) => fs.readdirSync(name).sort().map((file) => fs.readFileSync(path.join(name, file), 'utf8'));
  fs.mkdirSync(path.join(directory, 'one'));
  for (const name of ['names.json', 'addresses-99.json']) fs.writeFileSync(path.join(directory, 'one', name), '{}');
  const first = buildAddressBundle({ sourcePath, metadataPath, outDir: path.join(directory, 'one') });
  buildAddressBundle({ sourcePath, metadataPath, outDir: path.join(directory, 'two') });
  assert.equal(fs.readFileSync(path.join(directory, 'one', 'names.json'), 'utf8'), '{}', 'the name data is not an address file');
  assert.equal(fs.existsSync(path.join(directory, 'one', 'addresses-99.json')), false, 'a stale shard is removed');
  fs.rmSync(path.join(directory, 'one', 'names.json'));
  assert.deepEqual(readOut(path.join(directory, 'one')), readOut(path.join(directory, 'two')));
  assert.equal(first.total, 47);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory, 'one', 'addresses-01.json'), 'utf8')), { prefecture: '県0', rows: [['0000000', '市', '町0']] });
  assert.ok(before.equals(fs.readFileSync(sourcePath)));
  fs.rmSync(directory, { recursive: true });
});
