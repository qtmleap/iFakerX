import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { PHONE_DATA } from '../extension/phone-data.js';
import { generatePhoneCandidate, isPhoneCandidate, validatePhoneData } from '../extension/phone.js';
import { scanDocument, fillScanned } from '../extension/analyzer.js';

const payload = JSON.parse(PHONE_DATA.payload);
const start = Date.parse(payload.asOf + 'T00:00:00+09:00');
const deadline = Date.parse(payload.expiresAt);
const fresh = start + 86_400_000;
const envelope = value => {
  const encoded = JSON.stringify(value);
  return { payload: encoded, sha256: createHash('sha256').update(encoded).digest('hex') };
};
const source = values => ({ getRandomValues: buffer => { buffer[0] = values.shift() ?? 0; return buffer; } });

function page(extra) {
  const document = new JSDOM(`<form><input autocomplete="username"><input type="password" autocomplete="new-password"><input id="name" autocomplete="family-name">${extra}</form>`, { url: 'http://localhost/signup' }).window.document;
  for (const element of document.querySelectorAll('input')) element.getClientRects = () => [{ width: 100, height: 30 }];
  return document;
}

test('phone data verifies provenance and exact31-day expiry without extending download time', async () => {
  assert.ok(await validatePhoneData(PHONE_DATA, { now: fresh }));
  assert.equal(await validatePhoneData(PHONE_DATA, { now: start - 1 }), null);
  assert.equal(await validatePhoneData(PHONE_DATA, { now: deadline }), null);
  assert.equal(await validatePhoneData(PHONE_DATA, { now: NaN }), null);
  assert.ok(await validatePhoneData(PHONE_DATA, { now: deadline - 1 }));
  assert.equal(deadline - start, 31 * 86_400_000);
});

test('phone data fails closed on corrupt digest, missing data and ambiguous schema', async () => {
  for (const data of [null, {}, { ...PHONE_DATA, sha256: '0'.repeat(64) }, envelope({ ...payload, prefixes: ['070100', '070100'] }), envelope({ ...payload, prefixes: ['070101', '070100'] }), envelope({ ...payload, prefixes: Array(901).fill('070100') }), envelope({ ...payload, prefixes: ['090100'] }), envelope({ ...payload, asOf: '2026-02-30' }), envelope({ ...payload, sources: [{ ...payload.sources[0] }, { ...payload.sources[1], url: 'https://example.com/001090878.xlsx' }] }), envelope({ ...payload, sources: [] }), envelope({ ...payload, expiresAt: new Date(deadline + 1).toISOString() }), envelope({ ...payload, unknown: true })]) {
    assert.equal(await validatePhoneData(data, { now: fresh }), null);
    assert.equal(await generatePhoneCandidate({ data, now: fresh }), null);
  }
});

test('phone uses a confirmed six-digit block and five random digits at both edges', async () => {
  const first = await generatePhoneCandidate({ now: fresh, crypto: source([0, 0]) });
  const last = await generatePhoneCandidate({ now: fresh, crypto: source([payload.prefixes.length - 1, 99999]) });
  assert.equal(first, payload.prefixes[0] + '00000');
  assert.equal(last, payload.prefixes.at(-1) + '99999');
  const values = new Set();
  for (let index = 0; index < 100; index++) {
    const value = await generatePhoneCandidate({ now: fresh });
    assert.match(value, /^070[1-9][0-9]{7}$/);
    assert.ok(payload.prefixes.includes(value.slice(0, 6)));
    values.add(value);
  }
  assert.ok(values.size > 90);
});

test('phone data is rechecked at use and no fallback number is returned', async () => {
  const value = await generatePhoneCandidate({ now: fresh });
  assert.ok(isPhoneCandidate(value, { now: fresh }));
  assert.ok(isPhoneCandidate(value.replace(/^(...)(....)(....)$/, '$1-$2-$3'), { now: fresh }));
  assert.equal(isPhoneCandidate(value, { now: deadline }), false);
  assert.equal(isPhoneCandidate('00000000000', { now: fresh }), false);
  assert.equal(isPhoneCandidate('07010012345', { now: fresh }), false);
  assert.equal(await generatePhoneCandidate({ now: deadline }), null);
  assert.equal(await generatePhoneCandidate({ data: envelope({ ...payload, prefixes: [] }), now: fresh }), null);
});

test('analyzer fills confirmed phones only with opt-in and adapts3-4-4 formatting', async () => {
  const original = Date.now;
  Date.now = () => fresh;
  try {
    const value = await generatePhoneCandidate();
    for (const [field, enabled, expected] of [['<input id="tel" autocomplete="tel" type="tel">', false, ''], ['<input id="tel" autocomplete="tel" type="tel">', true, value], ['<input id="tel" autocomplete="tel" pattern="[0-9]{3}-[0-9]{4}-[0-9]{4}">', true, value.replace(/^(...)(....)(....)$/, '$1-$2-$3')]]) {
      const document = page(field);
      scanDocument(document);
      const result = fillScanned(document, { family: '山田', tel: value }, { fillTel: enabled });
      assert.ok(result.ok);
      assert.equal(document.querySelector('#name').value, '山田');
      assert.equal(document.querySelector('#tel').value, expected);
    }
  } finally { Date.now = original; }
});

test('expiry during earlier input skips only the phone and leaves other fields usable', async () => {
  const original = Date.now;
  let now = fresh;
  Date.now = () => now;
  try {
    const value = await generatePhoneCandidate();
    const document = page('<input id="tel" autocomplete="tel"><input id="given" autocomplete="given-name">');
    document.querySelector('#name').addEventListener('input', () => { now = deadline; });
    scanDocument(document);
    const result = fillScanned(document, { family: '山田', given: '太郎', tel: value }, { fillTel: true });
    assert.ok(result.ok);
    assert.equal(document.querySelector('#name').value, '山田');
    assert.equal(document.querySelector('#given').value, '太郎');
    assert.equal(document.querySelector('#tel').value, '');
    assert.ok(result.skipped.some(entry => entry.reason === 'phone-unavailable'));
  } finally { Date.now = original; }
});
