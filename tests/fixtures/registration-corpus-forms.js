import { PASSWORD_VALUE, NEW_PASSWORD, SPLIT_NAMES, HATENA_HTML, CONNPASS_HTML, QIITA_HTML, UTME_HTML, YODOBASHI_HTML, YODOBASHI_DERIVED_HTML, MUJI_HTML, SUZURI_HTML, SUZURI_DERIVED_HTML, UNIQLO_HTML, UNIQLO_DERIVED_HTML, NO_SIGNUP, FILL_OK } from './registration-corpus-shared.js';

export const FORM_SCENARIOS = [
  {
    id: 'observed-hatena-username-webauthn-new-password', category: 'observed-structure',
    evidence: { kind: 'source-observed', sourceId: 'hatena' }, html: HATENA_HTML, options: { fillPassword: true },
    expect: {
      scan: { ok: true, roles: ['newPassword', 'username'] }, fill: FILL_OK, filled: ['username', 'newPassword'],
      values: { username: 'taro-abc123', email: '', password: PASSWORD_VALUE, country: 'JP' }, checked: { announce: true },
    },
  },
  {
    id: 'observed-connpass-username-email-equal-password-pair', category: 'observed-structure',
    evidence: { kind: 'source-observed', sourceId: 'connpass' }, html: CONNPASS_HTML, options: { fillPassword: true },
    expect: {
      scan: { ok: true, roles: ['confirmPassword', 'newPassword', 'username'] }, fill: FILL_OK,
      values: { username: 'taro-abc123', email: '', password: PASSWORD_VALUE, 'password-confirm': PASSWORD_VALUE }, checked: { terms: true },
    },
  },
  {
    id: 'observed-qiita-password-without-new-password-signal', category: 'observed-structure',
    evidence: { kind: 'source-observed', sourceId: 'qiita' }, html: QIITA_HTML, options: { fillPassword: true },
    expect: { scan: NO_SIGNUP, values: { username: '', email: '', password: '' }, checked: { terms: false, privacy: false } },
  },
  {
    id: 'observed-utme-autocomplete-off-passwords-email-confirmation', category: 'observed-structure',
    evidence: { kind: 'source-observed', sourceId: 'utme' }, html: UTME_HTML, options: { fillPassword: true },
    expect: {
      scan: NO_SIGNUP,
      values: { email: '', 'email-confirm': '', username: '', password: '', 'password-confirm': '' }, checked: { 'show-password': false },
    },
  },
  {
    id: 'observed-yodobashi-first-stage-password-deferred', category: 'observed-structure',
    evidence: { kind: 'source-observed', sourceId: 'yodobashi' }, html: YODOBASHI_HTML, options: { fillPassword: true, fillTel: true },
    expect: {
      scan: NO_SIGNUP,
      values: {
        email: '', family: '', given: '', 'family-kana': '', 'given-kana': '', 'postal-head': '', 'postal-tail': '',
        'tel-area': '', 'tel-local': '', 'tel-line': '', address: '', 'birth-date': '', gender: '',
      },
    },
  },
  {
    id: 'observed-muji-email-first-stage', category: 'observed-structure',
    evidence: { kind: 'source-observed', sourceId: 'muji' }, html: MUJI_HTML, options: { fillPassword: true },
    expect: { scan: NO_SIGNUP, values: { email: '' } },
  },
  {
    id: 'observed-suzuri-tel-birthday-hidden-login-without-new-password', category: 'observed-structure',
    evidence: { kind: 'source-observed', sourceId: 'suzuri' }, html: SUZURI_HTML, options: { fillPassword: true, fillTel: true },
    expect: {
      scan: NO_SIGNUP,
      values: { username: '', email: '', birthday: '', gender: '', password: '', 'login-name': '', 'login-password': '' },
    },
  },
  {
    id: 'observed-uniqlo-postal-tel-birthday-tel-without-new-password', category: 'observed-structure',
    evidence: { kind: 'source-observed', sourceId: 'uniqlo' }, html: UNIQLO_HTML, options: { fillPassword: true, fillTel: true },
    expect: {
      scan: NO_SIGNUP,
      values: { email: '', postal: '', birthday: '', password: '' }, checked: { female: false, male: false, other: true, newsletter: true, advertising: false },
    },
  },

  {
    id: 'derived-hatena-password-opt-out', category: 'source-derived',
    evidence: { kind: 'source-derived', sourceId: 'hatena' }, html: HATENA_HTML, options: { fillPassword: false },
    expect: {
      scan: { ok: true, roles: ['newPassword', 'username'] }, fill: FILL_OK, filled: ['username'],
      values: { username: 'taro-abc123', email: '', password: '', country: 'JP' }, checked: { announce: true },
    },
  },
  {
    id: 'derived-connpass-password-opt-out', category: 'source-derived',
    evidence: { kind: 'source-derived', sourceId: 'connpass' }, html: CONNPASS_HTML, options: { fillPassword: false },
    expect: {
      scan: { ok: true, roles: ['confirmPassword', 'newPassword', 'username'] }, fill: FILL_OK, filled: ['username'],
      values: { username: 'taro-abc123', email: '', password: '', 'password-confirm': '' }, checked: { terms: true },
    },
  },
  {
    id: 'derived-qiita-shape-with-new-password-added', category: 'source-derived',
    evidence: { kind: 'source-derived', sourceId: 'qiita' }, html: QIITA_HTML.replace('<input id=password type=password>', NEW_PASSWORD),
    options: { fillPassword: true },
    expect: {
      scan: { ok: true, roles: ['newPassword', 'username'] }, fill: FILL_OK,
      values: { username: 'taro-abc123', email: '', password: PASSWORD_VALUE }, checked: { terms: false, privacy: false },
    },
  },
  {
    id: 'derived-utme-shape-with-new-password-pair-added', category: 'source-derived',
    evidence: { kind: 'source-derived', sourceId: 'utme' },
    html: UTME_HTML.replace(/autocomplete=off/g, 'autocomplete=new-password'), options: { fillPassword: true },
    expect: {
      scan: { ok: true, roles: ['confirmPassword', 'newPassword', 'username'] }, fill: FILL_OK,
      values: { email: '', 'email-confirm': '', username: 'taro-abc123', password: PASSWORD_VALUE, 'password-confirm': PASSWORD_VALUE },
      checked: { 'show-password': false },
    },
  },
  {
    id: 'derived-yodobashi-shape-with-new-password-split-postal-filled', category: 'source-derived',
    evidence: { kind: 'source-derived', sourceId: 'yodobashi' }, html: YODOBASHI_DERIVED_HTML, options: { fillPassword: true, fillTel: true },
    expect: {
      scan: { ok: true, roles: ['family', 'familyKana', 'given', 'givenKana', 'newPassword', 'postal', 'postal'] }, scanSkipped: ['address:unsupported'],
      fill: FILL_OK,
      values: {
        email: '', family: '山田', given: '太郎', 'family-kana': 'ヤマダ', 'given-kana': 'タロウ', 'postal-head': '060', 'postal-tail': '0001',
        'tel-area': '', 'tel-local': '', 'tel-line': '', address: '', 'birth-date': '', gender: '', password: PASSWORD_VALUE,
      },
    },
  },
  {
    id: 'derived-muji-email-stage-with-new-password-added', category: 'source-derived',
    evidence: { kind: 'source-derived', sourceId: 'muji' }, html: MUJI_HTML.replace('<button', NEW_PASSWORD + '<button'), options: { fillPassword: true },
    expect: {
      scan: { ok: true, roles: ['newPassword'] }, fill: FILL_OK, filled: ['newPassword'],
      values: { email: '', password: PASSWORD_VALUE },
    },
  },
  {
    id: 'derived-suzuri-shape-with-new-password-birthday-tel-untouched', category: 'source-derived',
    evidence: { kind: 'source-derived', sourceId: 'suzuri' }, html: SUZURI_DERIVED_HTML, options: { fillPassword: true, fillTel: true },
    expect: {
      scan: { ok: true, roles: ['newPassword', 'username'] }, fill: FILL_OK,
      values: { username: 'taro-abc123', email: '', birthday: '', gender: '', password: PASSWORD_VALUE, 'login-name': '', 'login-password': '' },
    },
  },
  {
    id: 'derived-uniqlo-shape-with-new-password-postal-tel-maxlength-seven', category: 'source-derived',
    evidence: { kind: 'source-derived', sourceId: 'uniqlo' }, html: UNIQLO_DERIVED_HTML, options: { fillPassword: true, fillTel: true },
    expect: {
      scan: { ok: true, roles: ['newPassword', 'postal'] }, fill: FILL_OK,
      values: { email: '', postal: '0600001', birthday: '', password: PASSWORD_VALUE },
      checked: { female: false, male: false, other: true, newsletter: true, advertising: false },
    },
  },

  {
    id: 'label-kanji-family-given', category: 'label-fallback', evidence: { kind: 'synthetic' },
    html: `<form>${SPLIT_NAMES}${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['family', 'given', 'newPassword'] }, fill: FILL_OK, values: { family: '山田', given: '太郎', password: '' } },
  },
  {
    id: 'label-kana-katakana-family-given', category: 'label-fallback', evidence: { kind: 'synthetic' },
    html: `<form><label for=family-kana>セイ</label><input id=family-kana><label for=given-kana>メイ</label><input id=given-kana>${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['familyKana', 'givenKana', 'newPassword'] }, fill: FILL_OK, values: { 'family-kana': 'ヤマダ', 'given-kana': 'タロウ', password: '' } },
  },
  {
    id: 'label-kana-hiragana-converts-values', category: 'label-fallback', evidence: { kind: 'synthetic' },
    html: `<form><label for=family-kana>せい</label><input id=family-kana><label for=given-kana>めい</label><input id=given-kana>${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['familyKana', 'givenKana', 'newPassword'] }, fill: FILL_OK, values: { 'family-kana': 'やまだ', 'given-kana': 'たろう', password: '' } },
  },
  {
    id: 'label-full-name-okamae', category: 'label-fallback', evidence: { kind: 'synthetic' },
    html: `<form><label for=full-name>お名前</label><input id=full-name>${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['fullName', 'newPassword'] }, fill: FILL_OK, values: { 'full-name': '山田 太郎', password: '' } },
  },
  {
    id: 'label-full-name-redundant-with-split-names', category: 'label-fallback', evidence: { kind: 'synthetic' },
    html: `<form><label for=full-name>氏名</label><input id=full-name>${SPLIT_NAMES}${NEW_PASSWORD}</form>`,
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword'] }, scanSkipped: ['full-name:redundant'], fill: FILL_OK,
      values: { 'full-name': '', family: '山田', given: '太郎', password: '' },
    },
  },
  {
    id: 'label-full-kana-katakana', category: 'label-fallback', evidence: { kind: 'synthetic' },
    html: `<form><label for=full-kana>フリガナ</label><input id=full-kana>${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['fullKana', 'newPassword'] }, fill: FILL_OK, values: { 'full-kana': 'ヤマダ タロウ', password: '' } },
  },
  {
    id: 'label-aria-label-family', category: 'label-fallback', evidence: { kind: 'synthetic' },
    html: `<form><input id=family aria-label="姓">${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['family', 'newPassword'] }, fill: FILL_OK, values: { family: '山田', password: '' } },
  },
  {
    id: 'label-placeholder-only-family', category: 'label-fallback', evidence: { kind: 'synthetic' },
    html: `<form><input id=family placeholder="姓">${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['family', 'newPassword'] }, fill: FILL_OK, values: { family: '山田', password: '' } },
  },
  {
    id: 'label-attribute-name-without-visible-label', category: 'label-fallback', evidence: { kind: 'synthetic' },
    html: `<form><input id=family name=last_name><input id=given name=first_name>${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['family', 'given', 'newPassword'] }, fill: FILL_OK, values: { family: '山田', given: '太郎', password: '' } },
  },
  {
    id: 'label-near-miss-text-stays-untouched', category: 'label-fallback', evidence: { kind: 'synthetic' },
    html: `<form><label for=contact>ご担当者名</label><input id=contact><label for=compound>姓名の入力</label><input id=compound><label for=nickname>ニックネーム</label><input id=nickname>${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['newPassword'] }, fill: FILL_OK, values: { contact: '', compound: '', nickname: '', password: '' } },
  },
  {
    id: 'label-textarea-never-filled', category: 'label-fallback', evidence: { kind: 'synthetic' },
    html: `<form><label for=memo>姓</label><textarea id=memo></textarea>${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['newPassword'] }, fill: FILL_OK, values: { memo: '', password: '' } },
  },

  {
    id: 'autocomplete-full-name-token', category: 'autocomplete-precedence', evidence: { kind: 'synthetic' },
    html: `<form><input id=full-name autocomplete=name>${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['fullName', 'newPassword'] }, fill: FILL_OK, values: { 'full-name': '山田 太郎', password: '' } },
  },
  {
    id: 'autocomplete-given-name-overrides-family-label', category: 'autocomplete-precedence', evidence: { kind: 'synthetic' },
    html: `<form><label for=name-field>姓</label><input id=name-field autocomplete=given-name>${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['given', 'newPassword'] }, fill: FILL_OK, values: { 'name-field': '太郎', password: '' } },
  },
  {
    id: 'autocomplete-unknown-token-blocks-label-fallback', category: 'autocomplete-precedence', evidence: { kind: 'synthetic' },
    html: `<form><label for=nick>姓</label><input id=nick autocomplete=nickname>${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['newPassword'] }, fill: FILL_OK, values: { nick: '', password: '' } },
  },
  {
    id: 'autocomplete-off-falls-back-to-label', category: 'autocomplete-precedence', evidence: { kind: 'synthetic' },
    html: `<form><label for=family>姓</label><input id=family autocomplete=off>${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['family', 'newPassword'] }, fill: FILL_OK, values: { family: '山田', password: '' } },
  },

  {
    id: 'conflict-label-versus-name-attribute', category: 'attribute-conflict', evidence: { kind: 'synthetic' },
    html: `<form><label for=mixed>姓</label><input id=mixed name=first_name>${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['newPassword'] }, scanSkipped: ['mixed:ambiguous'], fill: FILL_OK, values: { mixed: '', password: '' } },
  },
  {
    id: 'conflict-label-versus-aria-label', category: 'attribute-conflict', evidence: { kind: 'synthetic' },
    html: `<form><label for=mixed>姓</label><input id=mixed aria-label="名">${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['newPassword'] }, scanSkipped: ['mixed:ambiguous'], fill: FILL_OK, values: { mixed: '', password: '' } },
  },

  {
    id: 'unsupported-email-inputs-of-every-kind', category: 'unsupported-field', evidence: { kind: 'synthetic' },
    html: `<form><input id=email type=email autocomplete=email><input id=email-text autocomplete=email><input id=login-id type=email autocomplete=username>${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['newPassword'] }, fill: FILL_OK, values: { email: '', 'email-text': '', 'login-id': '', password: '' } },
  },
  {
    id: 'unsupported-birth-date-and-year', category: 'unsupported-field', evidence: { kind: 'synthetic' },
    html: `<form><label for=birthday>生年月日</label><input id=birthday autocomplete=bday><input id=birth-year autocomplete=bday-year>${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['newPassword'] }, fill: FILL_OK, values: { birthday: '', 'birth-year': '', password: '' } },
  },
  {
    id: 'unsupported-one-time-code', category: 'unsupported-field', evidence: { kind: 'synthetic' },
    html: `<form><label for=code>認証コード</label><input id=code autocomplete=one-time-code>${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: true, roles: ['newPassword'] }, fill: FILL_OK, values: { code: '', password: '' } },
  },
  {
    id: 'unsupported-payment-card-fields', category: 'unsupported-field', evidence: { kind: 'synthetic' },
    html: `<form><label for=card>カード番号</label><input id=card autocomplete=cc-number><input id=card-holder autocomplete=cc-name><input id=card-code autocomplete=cc-csc>${NEW_PASSWORD}</form>`,
    expect: { scan: { ok: false, reason: 'no-signup-form' }, values: { card: '', 'card-holder': '', 'card-code': '', password: '' } },
  },
];
