import { PASSWORD_VALUE, NEW_PASSWORD, SPLIT_NAMES, BASIC_FORM, ADDRESS_LABELS, FILL_OK, STALE, stale, originRefused } from './registration-corpus-shared.js';

export const STATE_SCENARIOS = [
  originRefused('credentials-in-url', 'http://taro:secret@127.0.0.1:8769/signup'),
  originRefused('https-loopback', 'https://127.0.0.1:8769/signup'),
  originRefused('hostname-suffix-lookalike', 'http://localhost.example.test:8769/signup'),
  {
    id: 'origin-localhost-ephemeral-port-allowed', category: 'origin-frame', evidence: { kind: 'synthetic' },
    url: 'http://localhost:49152/signup', html: BASIC_FORM, options: { fillPassword: true },
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword', 'username'] }, fill: FILL_OK,
      values: { family: '山田', given: '太郎', username: 'taro-abc123', password: PASSWORD_VALUE },
    },
  },
  {
    id: 'frame-embedded-document-is-not-top-frame', category: 'origin-frame', evidence: { kind: 'synthetic' },
    frame: true, html: BASIC_FORM, options: { fillPassword: true },
    expect: { scan: { ok: false, reason: 'not-top-frame' }, values: { family: '', given: '', username: '', password: '' } },
  },

  stale('node-removed', (doc) => doc.getElementById('given').remove(), {
    values: { family: '', username: '', password: '' }, filled: [],
  }),
  stale('label-text-changed', (doc) => { doc.querySelector('label[for=family]').textContent = '苗字'; }, {
    values: { family: '', given: '', username: '', password: '' }, filled: [],
  }),
  stale('type-changed-to-checkbox', (doc) => { doc.getElementById('username').type = 'checkbox'; }, {
    values: { family: '', given: '', password: '' }, checked: { username: false }, filled: [],
  }),
  stale('disabled-after-scan', (doc) => { doc.getElementById('username').disabled = true; }, {
    values: { family: '', given: '', username: '', password: '' }, filled: [],
  }),
  stale('value-entered-by-page-after-scan', (doc) => { doc.getElementById('family').value = '手入力'; }, {
    values: { family: '手入力', given: '', username: '', password: '' }, filled: [],
  }),
  stale('login-field-added-after-scan', (doc) => {
    doc.getElementById('signup').insertAdjacentHTML('beforeend', '<input id=current type=password autocomplete=current-password>');
  }, {
    values: { family: '', given: '', username: '', password: '', current: '' }, filled: [],
  }),

  {
    id: 'listener-page-fills-later-field-is-not-overwritten', category: 'listener-mutation', evidence: { kind: 'synthetic' },
    html: BASIC_FORM, options: { fillPassword: true },
    arrange: (doc) => doc.getElementById('family').addEventListener('input', () => { doc.getElementById('given').value = '既存'; }),
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword', 'username'] }, fill: STALE, filled: ['family'],
      values: { family: '山田', given: '既存', username: '', password: '' },
    },
  },
  {
    id: 'listener-change-clears-earlier-written-field', category: 'listener-mutation', evidence: { kind: 'synthetic' },
    html: BASIC_FORM, options: { fillPassword: true },
    arrange: (doc) => doc.getElementById('given').addEventListener('change', () => { doc.getElementById('family').value = ''; }),
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword', 'username'] }, fill: STALE, filled: ['family', 'given'],
      values: { family: '', given: '太郎', username: '', password: '' },
    },
  },
  {
    id: 'listener-address-mutation-stops-with-partial-report', category: 'listener-mutation', evidence: { kind: 'synthetic' },
    html: `<form><label for=family>姓</label><input id=family>${ADDRESS_LABELS}${NEW_PASSWORD}</form>`, options: { fillPassword: true },
    arrange: (doc) => doc.getElementById('town').addEventListener('input', () => { doc.getElementById('city').value = '既存'; }),
    expect: {
      scan: { ok: true, roles: ['city', 'family', 'newPassword', 'postal', 'prefecture', 'town'] }, fill: STALE, filled: ['family', 'town'],
      values: { family: '山田', postal: '', prefecture: '', city: '既存', town: '北一条西', password: '' },
    },
  },
  {
    id: 'listener-events-fire-once-per-filled-field', category: 'listener-mutation', evidence: { kind: 'synthetic' },
    html: BASIC_FORM, options: { fillPassword: false },
    arrange: (doc, record) => {
      for (const id of ['family', 'given', 'username', 'password']) {
        for (const type of ['input', 'change']) doc.getElementById(id).addEventListener(type, () => record(`${id}:${type}`));
      }
    },
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword', 'username'] }, fill: FILL_OK, filled: ['family', 'given', 'username'],
      values: { family: '山田', given: '太郎', username: 'taro-abc123', password: '' },
      events: ['family:input', 'family:change', 'given:input', 'given:change', 'username:input', 'username:change'],
    },
  },

  {
    id: 'address-japanese-labels-fill-whole-group', category: 'address-contract', evidence: { kind: 'synthetic' },
    html: `<form>${ADDRESS_LABELS}${NEW_PASSWORD}</form>`,
    expect: {
      scan: { ok: true, roles: ['city', 'newPassword', 'postal', 'prefecture', 'town'] }, fill: FILL_OK,
      values: { postal: '0600001', prefecture: '北海道', city: '札幌市中央区', town: '北一条西', password: '' },
    },
  },
  {
    id: 'address-autocomplete-tokens-fill-whole-group', category: 'address-contract', evidence: { kind: 'synthetic' },
    html: `<form><input id=postal autocomplete=postal-code><select id=prefecture autocomplete=address-level1><option value="">選択</option><option>北海道</option></select><input id=city autocomplete=address-level2><input id=town autocomplete=address-line1>${NEW_PASSWORD}</form>`,
    expect: {
      scan: { ok: true, roles: ['city', 'newPassword', 'postal', 'prefecture', 'town'] }, fill: FILL_OK,
      values: { postal: '0600001', prefecture: '北海道', city: '札幌市中央区', town: '北一条西', password: '' },
    },
  },
  {
    id: 'address-line1-with-city-fills-both', category: 'address-contract', evidence: { kind: 'synthetic' },
    html: `<form><input id=city autocomplete=address-level2><input id=town autocomplete=address-line1>${NEW_PASSWORD}</form>`,
    expect: {
      scan: { ok: true, roles: ['city', 'newPassword', 'town'] }, fill: FILL_OK,
      values: { city: '札幌市中央区', town: '北一条西', password: '' },
    },
  },
  {
    id: 'address-line1-without-city-is-unsupported', category: 'address-contract', evidence: { kind: 'synthetic' },
    html: `<form>${SPLIT_NAMES}<input id=town autocomplete=address-line1>${NEW_PASSWORD}</form>`,
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword'] }, scanSkipped: ['town:unsupported'], fill: FILL_OK,
      values: { family: '山田', given: '太郎', town: '', password: '' },
    },
  },
  {
    id: 'address-postal-type-tel-maxlength-seven', category: 'address-contract', evidence: { kind: 'synthetic' },
    html: `<form><label for=postal>郵便番号</label><input id=postal type=tel maxlength=7>${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['newPassword', 'postal'] }, fill: FILL_OK, values: { postal: '0600001', password: '' } },
  },
  {
    id: 'address-missing-candidate-value-skips-group', category: 'address-contract', evidence: { kind: 'synthetic' },
    html: `<form>${SPLIT_NAMES}<label for=postal>郵便番号</label><input id=postal><label for=city>市区町村</label><input id=city>${NEW_PASSWORD}</form>`,
    values: { postalCode: undefined },
    expect: {
      scan: { ok: true, roles: ['city', 'family', 'given', 'newPassword', 'postal'] }, fillSkipped: ['city:no-value', 'postal:no-value'], fill: FILL_OK,
      values: { family: '山田', given: '太郎', postal: '', city: '', password: '' },
    },
  },
  {
    id: 'address-hyphenated-postal-value-is-incompatible', category: 'address-contract', evidence: { kind: 'synthetic' },
    html: `<form>${SPLIT_NAMES}<label for=postal>郵便番号</label><input id=postal><label for=city>市区町村</label><input id=city>${NEW_PASSWORD}</form>`,
    values: { postalCode: '060-0001' },
    expect: {
      scan: { ok: true, roles: ['city', 'family', 'given', 'newPassword', 'postal'] }, fillSkipped: ['city:incompatible', 'postal:incompatible'], fill: FILL_OK,
      values: { family: '山田', given: '太郎', postal: '', city: '', password: '' },
    },
  },
  {
    id: 'address-prefilled-member-skips-whole-group', category: 'address-contract', evidence: { kind: 'synthetic' },
    html: `<form>${SPLIT_NAMES}<label for=postal>郵便番号</label><input id=postal><label for=city>市区町村</label><input id=city value="札幌">${NEW_PASSWORD}</form>`,
    options: { fillPassword: true },
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword'] }, scanSkipped: ['city:nonempty', 'postal:incomplete'], fill: FILL_OK,
      values: { family: '山田', given: '太郎', postal: '', city: '札幌', password: PASSWORD_VALUE },
    },
  },
  {
    id: 'address-readonly-member-skips-whole-group', category: 'address-contract', evidence: { kind: 'synthetic' },
    html: `<form>${SPLIT_NAMES}<label for=postal>郵便番号</label><input id=postal><label for=town>町名</label><input id=town readonly>${NEW_PASSWORD}</form>`,
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword'] }, scanSkipped: ['town:readonly', 'postal:incomplete'], fill: FILL_OK,
      values: { family: '山田', given: '太郎', postal: '', town: '', password: '' },
    },
  },
  {
    id: 'address-ambiguous-member-skips-whole-group', category: 'address-contract', evidence: { kind: 'synthetic' },
    html: `<form>${SPLIT_NAMES}<label for=postal>郵便番号</label><input id=postal><label for=city>市区町村</label><input id=city aria-label="町名">${NEW_PASSWORD}</form>`,
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword'] }, scanSkipped: ['city:ambiguous', 'postal:incomplete'], fill: FILL_OK,
      values: { family: '山田', given: '太郎', postal: '', city: '', password: '' },
    },
  },
  {
    id: 'address-duplicate-member-skips-whole-group', category: 'address-contract', evidence: { kind: 'synthetic' },
    html: `<form>${SPLIT_NAMES}<label for=postal>郵便番号</label><input id=postal><label for=city>市区町村</label><input id=city><label for=city-again>市区町村</label><input id=city-again>${NEW_PASSWORD}</form>`,
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword'] }, scanSkipped: ['city:duplicate', 'city-again:duplicate', 'postal:incomplete'], fill: FILL_OK,
      values: { family: '山田', given: '太郎', postal: '', city: '', 'city-again': '', password: '' },
    },
  },
  {
    id: 'address-split-postal-code-fields-are-unsupported', category: 'address-contract', evidence: { kind: 'synthetic' },
    html: `<form>${SPLIT_NAMES}<label for=postal-head>郵便番号</label><input id=postal-head maxlength=3><label for=postal-tail>郵便番号</label><input id=postal-tail maxlength=4>${NEW_PASSWORD}</form>`,
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword'] }, scanSkipped: ['postal-head:duplicate', 'postal-tail:duplicate'], fill: FILL_OK,
      values: { family: '山田', given: '太郎', 'postal-head': '', 'postal-tail': '', password: '' },
    },
  },
  {
    id: 'address-billing-scoped-tokens-are-skipped', category: 'address-contract', evidence: { kind: 'synthetic' },
    html: `<form>${SPLIT_NAMES}<input id=postal autocomplete="billing postal-code"><input id=city autocomplete="billing address-level2">${NEW_PASSWORD}</form>`,
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword'] }, scanSkipped: ['postal:unsupported', 'city:unsupported'], fill: FILL_OK,
      values: { family: '山田', given: '太郎', postal: '', city: '', password: '' },
    },
  },
  {
    id: 'address-differing-autocomplete-sections-are-skipped', category: 'address-contract', evidence: { kind: 'synthetic' },
    html: `<form>${SPLIT_NAMES}<input id=postal autocomplete="section-first postal-code"><input id=city autocomplete="section-second address-level2">${NEW_PASSWORD}</form>`,
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword'] }, scanSkipped: ['postal:incomplete', 'city:incomplete'], fill: FILL_OK,
      values: { family: '山田', given: '太郎', postal: '', city: '', password: '' },
    },
  },

  {
    id: 'option-prefecture-matches-by-value-text', category: 'address-option', evidence: { kind: 'synthetic' },
    html: `<form><label for=prefecture>都道府県</label><select id=prefecture><option value="">選択してください</option><option value="hokkaido">北海道</option><option value="tokyo">東京都</option></select>${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['newPassword', 'prefecture'] }, fill: FILL_OK, values: { prefecture: 'hokkaido', password: '' } },
  },
  {
    id: 'option-prefecture-matches-by-option-value', category: 'address-option', evidence: { kind: 'synthetic' },
    html: `<form><label for=prefecture>都道府県</label><select id=prefecture><option value="">選択してください</option><option value="北海道">Hokkaido</option><option value="東京都">Tokyo</option></select>${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['newPassword', 'prefecture'] }, fill: FILL_OK, values: { prefecture: '北海道', password: '' } },
  },
  {
    id: 'option-prefecture-already-selected-is-nonempty', category: 'address-option', evidence: { kind: 'synthetic' },
    html: `<form>${SPLIT_NAMES}<label for=postal>郵便番号</label><input id=postal><label for=prefecture>都道府県</label><select id=prefecture><option value="">選択してください</option><option selected>東京都</option><option>北海道</option></select>${NEW_PASSWORD}</form>`,
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword'] }, scanSkipped: ['prefecture:nonempty', 'postal:incomplete'], fill: FILL_OK,
      values: { family: '山田', given: '太郎', postal: '', prefecture: '東京都', password: '' },
    },
  },
  {
    id: 'option-prefecture-without-placeholder-is-nonempty', category: 'address-option', evidence: { kind: 'synthetic' },
    html: `<form>${SPLIT_NAMES}<label for=postal>郵便番号</label><input id=postal><label for=prefecture>都道府県</label><select id=prefecture><option>北海道</option><option>東京都</option></select>${NEW_PASSWORD}</form>`,
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword'] }, scanSkipped: ['prefecture:nonempty', 'postal:incomplete'], fill: FILL_OK,
      values: { family: '山田', given: '太郎', postal: '', prefecture: '北海道', password: '' },
    },
  },
  {
    id: 'option-prefecture-missing-option-skips-group', category: 'address-option', evidence: { kind: 'synthetic' },
    html: `<form>${SPLIT_NAMES}<label for=postal>郵便番号</label><input id=postal><label for=prefecture>都道府県</label><select id=prefecture><option value="">選択してください</option><option>東京都</option></select>${NEW_PASSWORD}</form>`,
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword', 'postal', 'prefecture'] }, fillSkipped: ['postal:no-option', 'prefecture:no-option'], fill: FILL_OK,
      values: { family: '山田', given: '太郎', postal: '', prefecture: '', password: '' },
    },
  },
  {
    id: 'option-prefecture-duplicate-options-are-not-unique', category: 'address-option', evidence: { kind: 'synthetic' },
    html: `<form>${SPLIT_NAMES}<label for=prefecture>都道府県</label><select id=prefecture><option value="">選択してください</option><option>北海道</option><option>北海道</option></select>${NEW_PASSWORD}</form>`,
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword', 'prefecture'] }, fillSkipped: ['prefecture:no-option'], fill: FILL_OK,
      values: { family: '山田', given: '太郎', prefecture: '', password: '' },
    },
  },
  {
    id: 'option-prefecture-only-disabled-option-matches', category: 'address-option', evidence: { kind: 'synthetic' },
    html: `<form>${SPLIT_NAMES}<label for=prefecture>都道府県</label><select id=prefecture><option value="">選択してください</option><option disabled>北海道</option></select>${NEW_PASSWORD}</form>`,
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword', 'prefecture'] }, fillSkipped: ['prefecture:no-option'], fill: FILL_OK,
      values: { family: '山田', given: '太郎', prefecture: '', password: '' },
    },
  },

  {
    id: 'unsupported-street-address-token', category: 'address-unsupported', evidence: { kind: 'synthetic' },
    html: `<form>${SPLIT_NAMES}<input id=street autocomplete=street-address>${NEW_PASSWORD}</form>`,
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword'] }, scanSkipped: ['street:unsupported'], fill: FILL_OK,
      values: { family: '山田', given: '太郎', street: '', password: '' },
    },
  },
  {
    id: 'unsupported-generic-address-label', category: 'address-unsupported', evidence: { kind: 'synthetic' },
    html: `<form>${SPLIT_NAMES}<label for=address>住所</label><input id=address>${NEW_PASSWORD}</form>`,
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword'] }, scanSkipped: ['address:unsupported'], fill: FILL_OK,
      values: { family: '山田', given: '太郎', address: '', password: '' },
    },
  },
  {
    id: 'unsupported-address-line2-and-line3-tokens', category: 'address-unsupported', evidence: { kind: 'synthetic' },
    html: `<form>${SPLIT_NAMES}<input id=line2 autocomplete=address-line2><input id=line3 autocomplete=address-line3>${NEW_PASSWORD}</form>`,
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword'] }, scanSkipped: ['line2:unsupported', 'line3:unsupported'], fill: FILL_OK,
      values: { family: '山田', given: '太郎', line2: '', line3: '', password: '' },
    },
  },

  {
    id: 'telephone-default-leaves-field-untouched', category: 'telephone', evidence: { kind: 'synthetic' },
    html: `<form><label for=tel>電話番号</label><input id=tel type=tel>${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['newPassword', 'tel'] }, fill: FILL_OK, values: { tel: '', password: '' } },
  },
  {
    id: 'telephone-explicit-opt-in-fills-invalid-number', category: 'telephone', evidence: { kind: 'synthetic' },
    html: `<form><label for=tel>電話番号</label><input id=tel type=tel>${NEW_PASSWORD}</form>`, options: { fillTel: true },
    expect: { scan: { ok: true, roles: ['newPassword', 'tel'] }, fill: FILL_OK, filled: ['tel'], values: { tel: '$confirmed-phone', password: '' } },
  },
  {
    id: 'telephone-maxlength-too-short-is-incompatible', category: 'telephone', evidence: { kind: 'synthetic' },
    html: `<form><label for=tel>電話番号</label><input id=tel type=tel maxlength=5>${NEW_PASSWORD}</form>`, options: { fillTel: true },
    expect: { scan: { ok: true, roles: ['newPassword', 'tel'] }, fillSkipped: ['tel:incompatible'], fill: FILL_OK, values: { tel: '', password: '' } },
  },
  {
    id: 'telephone-split-area-code-fields-are-unsupported', category: 'telephone', evidence: { kind: 'synthetic' },
    html: `<form>${SPLIT_NAMES}<input id=tel-area autocomplete=tel-area-code><input id=tel-local autocomplete=tel-local-prefix><input id=tel-line autocomplete=tel-local-suffix>${NEW_PASSWORD}</form>`,
    options: { fillTel: true },
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword'] }, scanSkipped: ['tel-area:unsupported', 'tel-local:unsupported', 'tel-line:unsupported'], fill: FILL_OK,
      values: { family: '山田', given: '太郎', 'tel-area': '', 'tel-local': '', 'tel-line': '', password: '' },
    },
  },
  {
    id: 'birthday-slash-format-with-delivery-date', category: 'label-fallback', evidence: { kind: 'synthetic' },
    html: `<form>${SPLIT_NAMES}<label for=birthday>生年月日</label><input id=birthday type=tel placeholder="YYYY/MM/DD" minlength=10 maxlength=10>
      <label for=delivery>配送希望日</label><input id=delivery placeholder="YYYY/MM/DD">${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['birthday', 'family', 'given', 'newPassword'] }, fill: FILL_OK,
      values: { family: '山田', given: '太郎', birthday: '1990/01/02', delivery: '', password: '' } },
  },
];
