import test from 'node:test';
import assert from 'node:assert/strict';
import { generateCandidate, normalizePasswordPolicy, DEFAULT_PASSWORD_POLICY } from '../extension/src/generator.ts';
import { canonicalJson, defaultSettings, resolvePolicy, validateSettings } from '../extension/src/site-settings.ts';

const CLASSES = ['digits', 'lowercase', 'uppercase', 'symbols'];
const PATTERNS = { digits: /[0-9]/, lowercase: /[a-z]/, uppercase: /[A-Z]/, symbols: /[^A-Za-z0-9]/ };
const policy = (changes = {}) => ({ length: 32, digits: true, lowercase: true, uppercase: true, symbols: true, ...changes });
const behavior = (changes = {}) => ({ trigger: 'load', mode: 'confirm', autoApproved: false, fillPassword: false, fillTel: false, nameStyle: 'any', ...changes });
const override = (changes = {}) => ({ origin: 'http://localhost:8787', ...behavior({ trigger: 'focus' }), ...changes });
const settings = (changes = {}) => ({ version: 3, scopeConfirmed: true, excludedOrigins: [], siteOverrides: [], ...changes });

test('default policy is 32 characters with every class', () => {
  assert.deepEqual(DEFAULT_PASSWORD_POLICY, policy());
  assert.equal(generateCandidate().password.length, 32);
});

for (let mask = 1; mask < 16; mask++) for (const length of [8, 32, 128]) {
  const selected = CLASSES.filter((_, index) => mask & (1 << index));
  test(`generator honors ${selected.join('+')} at length ${length}`, () => {
    const passwordPolicy = policy({ length, ...Object.fromEntries(CLASSES.map((name) => [name, selected.includes(name)])) });
    for (let iteration = 0; iteration < 40; iteration++) {
      const { password } = generateCandidate({ passwordPolicy });
      assert.equal(password.length, length);
      for (const name of CLASSES) assert.equal(PATTERNS[name].test(password), selected.includes(name), name);
    }
  });
}

test('generator rejects malformed policy instead of downgrading', () => {
  for (const bad of [null, {}, policy({ length: 7 }), policy({ length: 129 }), policy({ length: 12.5 }), policy({ length: '32' }),
    policy({ digits: 1 }), policy({ digits: false, lowercase: false, uppercase: false, symbols: false }), { ...policy(), extra: true }, [], 'x']) {
    assert.throws(() => generateCandidate({ passwordPolicy: bad }), undefined, JSON.stringify(bad));
    assert.throws(() => normalizePasswordPolicy(bad));
  }
});

test('hints cannot override an approved policy', () => {
  const { password } = generateCandidate({ passwordPolicy: policy({ length: 40 }), passwordStyle: 'alphanumeric' });
  assert.equal(password.length, 40);
});

test('absent policy stays absent through validation and canonical JSON', () => {
  const legacy = settings({ defaultBehavior: behavior(), siteOverrides: [override()] });
  const validated = validateSettings(legacy);
  assert.equal(Object.hasOwn(validated.defaultBehavior, 'passwordPolicy'), false);
  assert.equal(Object.hasOwn(validated.siteOverrides[0], 'passwordPolicy'), false);
  assert.equal(canonicalJson(validated), canonicalJson(legacy));
});

test('explicit policies are retained, canonicalized and strictly validated', () => {
  const input = settings({ defaultBehavior: behavior({ passwordPolicy: policy({ length: 12, symbols: false }) }),
    siteOverrides: [override({ passwordPolicy: policy({ digits: false }) })] });
  const validated = validateSettings(input);
  assert.deepEqual(validated.defaultBehavior.passwordPolicy, policy({ length: 12, symbols: false }));
  assert.deepEqual(validated.siteOverrides[0].passwordPolicy, policy({ digits: false }));
  assert.match(canonicalJson(validated), /"passwordPolicy":\{"digits":false,"length":32,"lowercase":true,"symbols":true,"uppercase":true\}/);
  for (const bad of [null, {}, policy({ length: 7 }), { ...policy(), extra: 1 }, policy({ uppercase: 'true' }),
    policy({ digits: false, lowercase: false, uppercase: false, symbols: false })]) {
    assert.throws(() => validateSettings(settings({ defaultBehavior: behavior({ passwordPolicy: bad }) })));
    assert.throws(() => validateSettings(settings({ siteOverrides: [override({ passwordPolicy: bad })] })));
  }
});

test('resolution inherits the effective default for sites without a policy', () => {
  const custom = policy({ length: 20, symbols: false });
  const stored = settings({ defaultBehavior: behavior({ passwordPolicy: custom }),
    siteOverrides: [override({ passwordPolicy: policy({ length: 9 }) }), override({ origin: 'http://localhost:9999' })] });
  assert.deepEqual(resolvePolicy(stored, 'http://localhost:8787/').passwordPolicy, policy({ length: 9 }));
  assert.deepEqual(resolvePolicy(stored, 'http://localhost:9999/').passwordPolicy, custom);
  assert.deepEqual(resolvePolicy(stored, 'http://localhost:1234/').passwordPolicy, custom);
  assert.deepEqual(resolvePolicy(settings(), 'http://localhost:1234/').passwordPolicy, DEFAULT_PASSWORD_POLICY);
  assert.deepEqual(resolvePolicy(defaultSettings(), 'http://localhost:8787/').passwordPolicy, DEFAULT_PASSWORD_POLICY);
});

test('unconfirmed scope keeps the policy while clearing opt-ins', () => {
  const custom = policy({ length: 16 });
  const stored = settings({ scopeConfirmed: false, defaultBehavior: behavior({ passwordPolicy: custom }) });
  assert.deepEqual(resolvePolicy(stored, 'http://localhost:1234/').passwordPolicy, custom);
});
