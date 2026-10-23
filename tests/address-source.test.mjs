import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { buildShards } from '../scripts/bundle-addresses.mjs';

const extensionRoot = new URL('../extension/', import.meta.url);
const sourceUrl = new URL('../data/derived/postal-towns.json', import.meta.url);
const index = JSON.parse(fs.readFileSync(new URL('data/index.json', extensionRoot), 'utf8'));

test('all bundled shards exactly reproduce the filtered official source and their fingerprints', () => {
  const source = JSON.parse(fs.readFileSync(sourceUrl, 'utf8'));
  const rebuilt = buildShards(source);
  assert.equal(rebuilt.length, 47);
  assert.equal(index.files.length, rebuilt.length);
  let total = 0;
  for (const [position, expected] of rebuilt.entries()) {
    const file = index.files[position];
    assert.equal(file.path, expected.path);
    assert.equal(file.prefecture, expected.prefecture);
    assert.equal(file.count, expected.rows.length);
    const bytes = fs.readFileSync(new URL(file.path, extensionRoot));
    assert.equal(bytes.length, file.bytes);
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), file.sha256);
    assert.deepEqual(JSON.parse(bytes), { prefecture: expected.prefecture, rows: expected.rows });
    total += expected.rows.length;
  }
  assert.equal(total, index.total);
});

test('every shard row is a strict source tuple in data/derived/postal-towns.json', () => {
  assert.ok(fs.existsSync(sourceUrl), 'missing data/derived/postal-towns.json: run scripts/prepare-postal-data.py first');
  const source = JSON.parse(fs.readFileSync(sourceUrl, 'utf8'));
  const sourceRows = new Map();
  for (const row of source.rows) sourceRows.set(`${row[0]}|${row[1]}|${row[2]}|${row[3]}`, row);
  for (const file of index.files) {
    const shard = JSON.parse(fs.readFileSync(new URL(file.path, extensionRoot), 'utf8'));
    for (const [postalCode, city, town] of shard.rows) {
      assert.match(postalCode, /^[0-9]{7}$/);
      const original = sourceRows.get(`${postalCode}|${file.prefecture}|${city}|${town}`);
      assert.ok(original, `${postalCode} ${city} ${town}`);
      assert.equal(original[8], true);
      assert.match(original[7], /^[01]{4}$/);
      assert.notEqual(original[7][0], '1');
      assert.doesNotMatch(town, /[（）、〜～]|番地|階|ビル|区画/);
    }
  }
});
