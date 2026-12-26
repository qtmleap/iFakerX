import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { JSDOM } from 'jsdom';
import { PHONE_DATA } from '../extension/phone-data.js';
import { PHONE_DATA_TTL_DAYS, generatePhoneCandidate, inspectPhoneData, isPhoneCandidate, validatePhoneData } from '../extension/src/phone.ts';
import { scanDocument, fillScanned } from '../extension/src/analyzer.ts';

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

test('phone data verifies provenance and exact 90-day expiry without extending download time', async () => {
  assert.ok(await validatePhoneData(PHONE_DATA, { now: fresh }));
  assert.equal(await validatePhoneData(PHONE_DATA, { now: start - 1 }), null);
  assert.equal(await validatePhoneData(PHONE_DATA, { now: deadline }), null);
  assert.equal(await validatePhoneData(PHONE_DATA, { now: NaN }), null);
  assert.ok(await validatePhoneData(PHONE_DATA, { now: deadline - 1 }));
  assert.equal(PHONE_DATA_TTL_DAYS, 90);
  assert.equal(deadline - start, PHONE_DATA_TTL_DAYS * 86_400_000);
});

test('phone data inspection distinguishes valid, expired, future and invalid snapshots', async () => {
  const { asOf, expiresAt } = payload;
  for (const [now, daysRemaining] of [[start, 90], [fresh, 89], [deadline - 86_400_000 - 1, 2], [deadline - 1, 1]]) {
    const result = await inspectPhoneData(PHONE_DATA, { now });
    assert.deepEqual({ ...result, policy: null }, { status: 'valid', asOf, expiresAt, daysRemaining, policy: null });
    assert.deepEqual(result.policy, { start, deadline, prefixes: payload.prefixes });
  }
  assert.deepEqual(await inspectPhoneData(PHONE_DATA, { now: deadline }), { status: 'expired', asOf, expiresAt, daysRemaining: 0, policy: null });
  assert.deepEqual(await inspectPhoneData(PHONE_DATA, { now: start - 1 }), { status: 'not-yet-valid', asOf, expiresAt, daysRemaining: null, policy: null });
  const invalid = { status: 'invalid', asOf: null, expiresAt: null, daysRemaining: null, policy: null };
  const shortLived = envelope({ ...payload, expiresAt: new Date(start + 31 * 86_400_000).toISOString() });
  for (const [data, now] of [[null, fresh], [{ ...PHONE_DATA, sha256: '0'.repeat(64) }, deadline], [shortLived, fresh],
    [envelope({ ...payload, prefixes: ['090100'] }), deadline], [PHONE_DATA, NaN], [PHONE_DATA, Infinity]]) {
    assert.deepEqual(await inspectPhoneData(data, { now }), invalid);
  }
});

test('phone generation verifies the digest with a supplied crypto.subtle and fails closed', async () => {
  const random = source([0, 0, 0, 0]);
  let digests = 0;
  const digest = (...args) => { digests++; return globalThis.crypto.subtle.digest(...args); };
  assert.ok(await generatePhoneCandidate({ now: fresh, crypto: { ...random, subtle: { digest } } }));
  assert.equal(digests, 1);
  const unused = () => assert.fail('randomness must not be read after a failed verification');
  for (const subtle of [null, undefined, { digest: async () => { throw new Error('digest failed'); } }, { digest: async () => new ArrayBuffer(32) }]) {
    const value = await generatePhoneCandidate({ now: fresh });
    assert.equal(await generatePhoneCandidate({ now: fresh, crypto: { getRandomValues: unused, subtle } }), null);
    assert.equal(isPhoneCandidate(value, { now: fresh }), false);
  }
  assert.equal(await generatePhoneCandidate({ now: fresh, crypto: null }), null);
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

const seal = text => ({ payload: text, sha256: createHash('sha256').update(text).digest('hex') });
const DAY = 86_400_000;
// Calendar arithmetic without date-string parsing, so impossible dates still get a matching expiry.
const dated = (year, month, day) => {
  const from = Date.UTC(year, month - 1, day) - 9 * 3_600_000;
  const asOf = [year, month, day].map(part => String(part).padStart(2, '0')).join('-');
  return { from, value: { ...payload, asOf, expiresAt: new Date(from + PHONE_DATA_TTL_DAYS * DAY).toISOString() } };
};
function spy() {
  const counter = { calls: 0 };
  counter.crypto = { subtle: { digest: (...args) => { counter.calls++; return globalThis.crypto.subtle.digest(...args); } } };
  return counter;
}

test('phone data accepts 100,000 UTF-16 units and rejects 100,001 before hashing', async () => {
  for (const [length, status, digests] of [[100_000, 'valid', 1], [100_001, 'invalid', 0]]) {
    const data = seal(PHONE_DATA.payload + ' '.repeat(length - PHONE_DATA.payload.length));
    assert.equal(data.payload.length, length);
    const counter = spy();
    assert.equal((await inspectPhoneData(data, { now: fresh, crypto: counter.crypto })).status, status);
    assert.equal(counter.calls, digests);
  }
  // The limit counts code units: surrogate pairs reach it with half as many characters.
  for (const [text, digests] of [['😀'.repeat(50_000), 1], ['😀'.repeat(50_000) + ' ', 0]]) {
    const counter = spy();
    assert.equal((await inspectPhoneData(seal(text), { now: fresh, crypto: counter.crypto })).status, 'invalid');
    assert.equal(counter.calls, digests);
  }
});

test('phone data rejects an impossible calendar date even with a matching expiry', async () => {
  const impossible = dated(2026, 2, 30);
  const counter = spy();
  const result = await inspectPhoneData(envelope(impossible.value), { now: impossible.from + DAY, crypto: counter.crypto });
  assert.deepEqual(result, { status: 'invalid', asOf: null, expiresAt: null, daysRemaining: null, policy: null });
  assert.equal(counter.calls, 1);
  // The same instant under its real date is accepted, so only the calendar check can have refused it.
  const real = dated(2026, 3, 2);
  assert.equal(real.value.expiresAt, impossible.value.expiresAt);
  assert.equal((await inspectPhoneData(envelope(real.value), { now: real.from + DAY })).status, 'valid');
});

test('phone data accepts a genuine leap day with a 90-day expiry', async () => {
  const leap = dated(2028, 2, 29);
  assert.equal(leap.value.expiresAt, '2028-05-28T15:00:00.000Z');
  const result = await inspectPhoneData(envelope(leap.value), { now: leap.from + DAY });
  assert.equal(result.status, 'valid');
  assert.equal(result.asOf, '2028-02-29');
  assert.equal(result.expiresAt, leap.value.expiresAt);
  assert.equal(result.daysRemaining, 89);
});
