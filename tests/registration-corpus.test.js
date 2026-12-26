import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { scanDocument, fillScanned } from '../extension/src/analyzer.ts';
import { generatePhoneCandidate } from '../extension/src/phone.ts';
import { PHONE_DATA } from '../extension/phone-data.js';
import { SCENARIOS, CATEGORIES, DEFAULT_URL, DEFAULT_VALUES } from './fixtures/registration-corpus.js';

const SOURCES = JSON.parse(readFileSync(new URL('./fixtures/registration-sources.json', import.meta.url), 'utf8'));
const CONTROL_SELECTOR = 'input, select, textarea';
const MINIMUM_SCENARIOS = 100;

function skippedKeys(list) {
  return list.map((item) => `${/#([^[]+)/.exec(item.target)?.[1] ?? item.target}:${item.reason}`).sort();
}

function openDocument(scenario) {
  const html = `<!doctype html><title>${scenario.documentTitle || ''}</title><body>${scenario.html}</body>`;
  if (scenario.frame) {
    const parent = new JSDOM(`<!doctype html><body><iframe id=host></iframe></body>`, { url: DEFAULT_URL });
    const frameDocument = parent.window.document.getElementById('host').contentDocument;
    frameDocument.body.innerHTML = scenario.html;
    return { dom: parent, doc: frameDocument };
  }
  const dom = new JSDOM(html, { url: scenario.url ?? DEFAULT_URL });
  return { dom, doc: dom.window.document };
}

function readState(doc) {
  const values = {};
  const checked = {};
  for (const control of doc.querySelectorAll(CONTROL_SELECTOR)) {
    if (control.type === 'checkbox' || control.type === 'radio') checked[control.id] = control.checked;
    else values[control.id] = control.value;
  }
  return { values, checked };
}

function mergedValues(scenario) {
  const merged = { ...DEFAULT_VALUES, ...(scenario.values || {}) };
  for (const key of Object.keys(merged)) if (merged[key] === undefined) delete merged[key];
  return merged;
}

async function runScenario(scenario) {
  const { dom, doc } = openDocument(scenario);
  const originalNow = Date.now;
  Date.now = () => Date.parse(JSON.parse(PHONE_DATA.payload).asOf + 'T00:00:00+09:00') + 86_400_000;
  try {
    const record = [];
    let submitCount = 0;
    let submitMethodCount = 0;
    let storageWriteCount = 0;
    const formPrototype = doc.defaultView.HTMLFormElement.prototype;
    formPrototype.submit = () => { submitMethodCount += 1; };
    formPrototype.requestSubmit = () => { submitMethodCount += 1; };
    const storagePrototype = doc.defaultView.Storage.prototype;
    const originalSetItem = storagePrototype.setItem;
    storagePrototype.setItem = function (...argumentsList) {
      storageWriteCount += 1;
      return originalSetItem.apply(this, argumentsList);
    };
    doc.addEventListener('submit', () => { submitCount += 1; }, true);
    if (scenario.arrange) scenario.arrange(doc, (entry) => record.push(entry));
    const expected = scenario.expect;

    const scan = scanDocument(doc);
    assert.equal(scan.ok, expected.scan.ok, `${scenario.id}: scan ok`);
    if (expected.scan.ok) {
      assert.deepEqual(scan.fields.map((field) => field.role).sort(), expected.scan.roles, `${scenario.id}: scan roles`);
    } else {
      assert.equal(scan.reason, expected.scan.reason, `${scenario.id}: scan reason`);
    }
    if (expected.scanSkipped) assert.deepEqual(skippedKeys(scan.skipped), [...expected.scanSkipped].sort(), `${scenario.id}: scan skipped`);

    if (scenario.afterScan) scenario.afterScan(doc);
    const values = mergedValues(scenario);
    if (scenario.options?.fillTel) values.tel = await generatePhoneCandidate();
    const result = fillScanned(doc, values, scenario.options || {});
    const expectedFill = expected.scan.ok ? expected.fill : { ok: false, reason: 'no-scan' };
    assert.equal(result.ok, expectedFill.ok, `${scenario.id}: fill ok`);
    if (expectedFill.reason) assert.equal(result.reason, expectedFill.reason, `${scenario.id}: fill reason`);
    if (expected.filled) assert.deepEqual((result.filled ?? []).map((field) => field.role), expected.filled, `${scenario.id}: filled roles`);
    if (expected.fillSkipped) assert.deepEqual(skippedKeys(result.skipped ?? []), [...expected.fillSkipped].sort(), `${scenario.id}: fill skipped`);

    const state = readState(doc);
    const expectedValues = Object.fromEntries(Object.entries(expected.values).map(([key, value]) => [key, value === '$confirmed-phone' ? values.tel : value]));
    assert.deepEqual(state.values, expectedValues, `${scenario.id}: every text/select value`);
    assert.deepEqual(state.checked, expected.checked ?? {}, `${scenario.id}: checked state`);
    if (expected.events) assert.deepEqual(record, expected.events, `${scenario.id}: event order`);
    assert.equal(submitCount, 0, `${scenario.id}: submit count`);
    assert.equal(submitMethodCount, 0, `${scenario.id}: direct submit/requestSubmit calls`);
    assert.equal(storageWriteCount, 0, `${scenario.id}: storage writes`);
    assert.equal(doc.defaultView.localStorage.length, 0, `${scenario.id}: localStorage empty`);
    assert.equal(doc.defaultView.sessionStorage.length, 0, `${scenario.id}: sessionStorage empty`);
  } finally {
    Date.now = originalNow;
    dom.window.close();
  }
}

for (const scenario of SCENARIOS) {
  test(`[${scenario.category}] ${scenario.id}`, () => runScenario(scenario));
}

test('corpus integrity: unique ids, known categories, minimum size', () => {
  const ids = SCENARIOS.map((scenario) => scenario.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(SCENARIOS.length >= MINIMUM_SCENARIOS, `only ${SCENARIOS.length} scenarios`);
  for (const scenario of SCENARIOS) {
    assert.ok(CATEGORIES.includes(scenario.category), `${scenario.id}: unknown category ${scenario.category}`);
    assert.match(scenario.id, /^[a-z0-9]+(-[a-z0-9]+)+$/, `${scenario.id}: id shape`);
  }
  for (const category of CATEGORIES) assert.ok(SCENARIOS.some((scenario) => scenario.category === category), `empty category ${category}`);
});

test('corpus integrity: every observed source has an observed and a derived scenario', () => {
  const known = SOURCES.sources.map((source) => source.id).sort();
  assert.equal(known.length, 8);
  for (const sourceId of known) {
    const kinds = SCENARIOS.filter((scenario) => scenario.evidence.sourceId === sourceId).map((scenario) => scenario.evidence.kind);
    assert.ok(kinds.includes('source-observed'), `${sourceId}: no source-observed scenario`);
    assert.ok(kinds.includes('source-derived'), `${sourceId}: no source-derived scenario`);
  }
  for (const scenario of SCENARIOS) {
    assert.ok(['source-observed', 'source-derived', 'synthetic'].includes(scenario.evidence.kind), `${scenario.id}: evidence kind`);
    if (scenario.evidence.kind === 'synthetic') assert.equal(scenario.evidence.sourceId, undefined, `${scenario.id}: synthetic with source`);
    else assert.ok(known.includes(scenario.evidence.sourceId), `${scenario.id}: unknown source`);
    if (scenario.evidence.kind === 'source-derived') {
      const observed = SCENARIOS.find(entry => entry.evidence.kind === 'source-observed' && entry.evidence.sourceId === scenario.evidence.sourceId);
      assert.ok(observed.html !== scenario.html || JSON.stringify(observed.options) !== JSON.stringify(scenario.options), `${scenario.id}: derived case duplicates observed case`);
    }
  }
});

test('corpus integrity: markup is local-only with no external references or scripts', () => {
  for (const scenario of SCENARIOS) {
    assert.doesNotMatch(scenario.html, /https?:|\/\/|<script|<link|<img|<iframe|\bsrc=|\bhref=|\baction=|\bon[a-z]+=|token/i, scenario.id);
  }
});

test('corpus integrity: every scenario expectation covers exactly the controls in its markup', () => {
  for (const scenario of SCENARIOS) {
    if (scenario.afterScan) continue;
    const { dom, doc } = openDocument(scenario);
    try {
      const ids = [...doc.querySelectorAll(CONTROL_SELECTOR)].map((control) => control.id);
      assert.ok(ids.every(Boolean), `${scenario.id}: control without id`);
      assert.equal(new Set(ids).size, ids.length, `${scenario.id}: duplicate control id`);
      const expected = [...Object.keys(scenario.expect.values), ...Object.keys(scenario.expect.checked ?? {})].sort();
      assert.deepEqual(expected, [...ids].sort(), `${scenario.id}: expectation keys`);
    } finally {
      dom.window.close();
    }
  }
});
