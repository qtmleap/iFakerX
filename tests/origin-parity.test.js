import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { normalizeSiteOrigin } from '../release/location-profile.js';

// The Swift half of this contract is PolicyVectorsTests.swift, which tests/native-policy.test.js runs over the same file.
const { origins } = JSON.parse(fs.readFileSync(new URL('./fixtures/native-policy-vectors.json', import.meta.url), 'utf8'));
const shared = new Map(origins.map(({ input, expected }) => [input, expected]));

// Independently written expectations: what a browser puts in location.origin, or null when it refuses the host.
const REMOVED = 'https://xn--w63a.jp';
const cases = [
  ['https://辻.jp', REMOVED, 'plain kanji'],
  ['https://辻\u{E0100}.jp', REMOVED, 'ideographic variation selector'],
  ['https://辻\u{E01EF}.jp', REMOVED, 'last ideographic variation selector'],
  ['https://辻\uFE00.jp', REMOVED, 'standard variation selector'],
  ['https://%E8%BE%BB%F3%A0%84%80.jp', REMOVED, 'percent-encoded variation selector'],
  ['https://exam\u2064ple.jp', 'https://example.jp', 'invisible plus'],
  ['https://exam\u206Aple.jp', 'https://example.jp', 'deprecated format control'],
  ['https://exam\u3164ple.jp', 'https://example.jp', 'Hangul filler'],
  ['https://\u{E0100}.jp', null, 'label of removed code points only'],
  ['https://a\u200Db.jp', null, 'joiner without a virama'],
  ['https://a\u200Cb.jp', null, 'non-joiner without a joining context'],
  ['https://\u200Da.jp', null, 'leading joiner'],
  ['https://a\u200D.jp', null, 'trailing joiner'],
  ['https://\u{1F468}\u200D\u{1F469}.jp', null, 'emoji joiner sequence'],
  ['https://क्\u200Dष.example', 'https://xn--11b2ezcw70k.example', 'joiner after a virama'],
  ['https://क्\u200Cष.example', 'https://xn--11b2ezcs70k.example', 'non-joiner after a virama'],
  ['https://क्\u200D\u200Dष.example', null, 'doubled joiner'],
  ['https://نامه\u200Cای.com', 'https://xn--mgba3gch31f060k.com', 'Persian non-joiner'],
  ['https://ا\u200Cب.com', null, 'non-joiner after a letter that never joins forward'],
  ['https://a\u200Eb.jp', null, 'direction mark'],
  ['https://a\uE000b.jp', null, 'private use'],
  ['https://straße.example', 'https://xn--strae-oqa.example', 'sharp s'],
  ['https://ας.example', 'https://xn--mxa8a.example', 'final sigma'],
  ['https://ΑΣ.example', 'https://xn--mxa0b.example', 'capital sigma'],
  ['https://\u0750\u200Cب.jp', 'https://xn--ngb50dv98c.jp', 'non-joiner after an Arabic Supplement letter'],
  ['https://ب\u200C\u0750.jp', 'https://xn--ngb60du98c.jp', 'non-joiner before an Arabic Supplement letter'],
  ['https://\u0712\u200C\u0712.jp', 'https://xn--cnba592q.jp', 'Syriac non-joiner'],
  ['https://\u0710\u200C\u0712.jp', null, 'non-joiner after a Syriac letter that never joins forward'],
  ['https://\u075B\u200Cب.jp', null, 'non-joiner after an Arabic Supplement letter that never joins forward'],
  ['https://ب\u064E\u200C\u064Eب.jp', 'https://xn--ngba7ia3604a.jp', 'non-joiner between transparent marks'],
  ['https://ب\u200Dب.jp', null, 'joiner between Arabic letters'],
  ['https://\u0301a.jp', null, 'leading nonspacing mark'],
  ['https://\u0903a.jp', null, 'leading spacing mark'],
  ['https://\u20DDa.jp', null, 'leading enclosing mark'],
  ['https://x.\u05B8א.jp', null, 'leading mark in a later label'],
  ['https://\u00AD\u0301a.jp', null, 'leading mark behind a removed code point'],
  ['https://a\u0301b.jp', 'https://xn--b-tfa.jp', 'mark inside a label'],
  ['https://aא.jp', null, 'left-to-right label with a Hebrew letter'],
  ['https://אa.jp', null, 'right-to-left label with a Latin letter'],
  ['https://אב.jp', 'https://xn--4dbc.jp', 'Hebrew label'],
  ['https://אב\u05B8.jp', 'https://xn--gdb1cd.jp', 'Hebrew label ending in a mark'],
  ['https://אב1.jp', 'https://xn--1-zhcd.jp', 'Hebrew label ending in a digit'],
  ['https://1אב.jp', null, 'Hebrew label starting with a digit'],
  ['https://ب\u0661.jp', 'https://xn--ngb8i.jp', 'Arabic label with an Arabic digit'],
  ['https://ب\u06611.jp', null, 'Arabic label mixing digit systems'],
  ['https://پاکستان.پاکستان', 'https://xn--mgbai9azgqp6j.xn--mgbai9azgqp6j', 'right-to-left top-level label'],
  ['https://a1.אב.jp', 'https://a1.xn--4dbc.jp', 'left-to-right label beside a Hebrew one'],
  ['https://1a.אב.jp', null, 'digit-first label beside a Hebrew one'],
  ['https://1a.é.jp', 'https://1a.xn--9ca.jp', 'digit-first label without any right-to-left label'],
  ['https://xn--a-0hc.jp', 'https://xn--a-0hc.jp', 'all-ASCII host passes through unchecked'],
  ['https://é.xn--bcher-kva.jp', 'https://xn--9ca.xn--bcher-kva.jp', 'valid encoded label beside a non-ASCII one'],
  ['https://é.xn--a-0hc.jp', null, 'mixed-direction encoded label beside a non-ASCII one'],
  ['https://é.xn--a-wbb.jp', null, 'encoded leading mark beside a non-ASCII one'],
  ['https://1é.xn--4dbc.jp', null, 'digit-first label beside an encoded Hebrew one'],
  ['https://é.xn--r6j.jp', null, 'encoded ideographic full stop beside a non-ASCII label'],
];

test('variation selectors, joiners and mapped letters normalize the way a browser does', () => {
  for (const [input, expected, name] of cases) {
    let actual = null;
    try { actual = normalizeSiteOrigin(input); } catch {}
    assert.equal(actual, expected, name);
  }
});

test('every parity case is a shared vector, so Swift is held to the same answer', () => {
  for (const [input, expected, name] of cases) {
    assert.ok(shared.has(input), `missing shared vector: ${name}`);
    assert.equal(shared.get(input), expected, name);
  }
  assert.equal(shared.size, origins.length, 'no duplicated vectors');
});
