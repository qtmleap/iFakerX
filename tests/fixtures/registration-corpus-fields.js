import { PASSWORD_VALUE, NEW_PASSWORD, NEW_PASSWORD_CONFIRM, SPLIT_NAMES, BASIC_FORM, FILL_OK, ineligible } from './registration-corpus-shared.js';

export const FIELD_SCENARIOS = [
  {
    id: 'existing-username-whitespace-preserved', category: 'existing-value', evidence: { kind: 'synthetic' },
    html: `<form>${SPLIT_NAMES}<input id=username autocomplete=username value=" ">${NEW_PASSWORD}</form>`,
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword'] }, scanSkipped: ['username:nonempty'], fill: FILL_OK,
      values: { family: '山田', given: '太郎', username: ' ', password: '' },
    },
  },
  {
    id: 'existing-password-pair-whitespace-skips-both', category: 'existing-value', evidence: { kind: 'synthetic' },
    html: `<form><input id=username autocomplete=username><input id=password type=password autocomplete=new-password value=" "><input id=password-confirm type=password autocomplete=new-password value=" "></form>`,
    options: { fillPassword: true },
    expect: {
      scan: { ok: true, roles: ['username'] }, scanSkipped: ['password:nonempty', 'password-confirm:nonempty'], fill: FILL_OK,
      values: { username: 'taro-abc123', password: ' ', 'password-confirm': ' ' },
    },
  },
  {
    id: 'existing-every-field-prefilled-nothing-to-fill', category: 'existing-value', evidence: { kind: 'synthetic' },
    html: '<form><input id=username autocomplete=username value=existing><input id=password type=password autocomplete=new-password value=existing></form>',
    options: { fillPassword: true },
    expect: {
      scan: { ok: false, reason: 'nothing-to-fill' }, scanSkipped: ['username:nonempty', 'password:nonempty'],
      values: { username: 'existing', password: 'existing' },
    },
  },

  ineligible('display-none-ancestor', '<div style="display:none">', '</div>', 'hidden'),
  {
    ...ineligible('visibility-hidden-control', '', '', 'hidden'),
    html: `<form><label for=family>姓</label><input id=family><label for=given>名</label><input id=given style="visibility:hidden"><input id=username autocomplete=username>${NEW_PASSWORD}</form>`,
  },
  {
    ...ineligible('disabled-control', '', '', 'disabled'),
    html: `<form><label for=family>姓</label><input id=family><label for=given>名</label><input id=given disabled><input id=username autocomplete=username>${NEW_PASSWORD}</form>`,
  },
  ineligible('disabled-fieldset-ancestor', '<fieldset disabled>', '</fieldset>', 'disabled'),
  {
    ...ineligible('readonly-control', '', '', 'readonly'),
    html: `<form><label for=family>姓</label><input id=family><label for=given>名</label><input id=given readonly><input id=username autocomplete=username>${NEW_PASSWORD}</form>`,
  },
  ineligible('inert-ancestor', '<div inert>', '</div>', 'inert'),
  {
    id: 'ineligible-disabled-confirmation-skips-password-pair', category: 'ineligible-control', evidence: { kind: 'synthetic' },
    html: `<form><input id=username autocomplete=username>${NEW_PASSWORD}<input id=password-confirm type=password autocomplete=new-password disabled></form>`,
    options: { fillPassword: true },
    expect: {
      scan: { ok: true, roles: ['username'] }, scanSkipped: ['password-confirm:disabled', 'password:incomplete'], fill: FILL_OK,
      values: { username: 'taro-abc123', password: '', 'password-confirm': '' },
    },
  },

  {
    id: 'ambiguity-duplicate-username-fields', category: 'form-ambiguity', evidence: { kind: 'synthetic' },
    html: `<form>${SPLIT_NAMES}<input id=username autocomplete=username><input id=username-again autocomplete=username>${NEW_PASSWORD}</form>`,
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword'] }, scanSkipped: ['username:duplicate', 'username-again:duplicate'], fill: FILL_OK,
      values: { family: '山田', given: '太郎', username: '', 'username-again': '', password: '' },
    },
  },
  {
    id: 'ambiguity-two-signup-forms', category: 'form-ambiguity', evidence: { kind: 'synthetic' },
    html: `<form id=first><input id=first-username autocomplete=username>${NEW_PASSWORD}</form><form id=second><input id=second-username autocomplete=username><input id=second-password type=password autocomplete=new-password></form>`,
    options: { fillPassword: true },
    expect: { scan: { ok: false, reason: 'ambiguous-forms' }, values: { 'first-username': '', password: '', 'second-username': '', 'second-password': '' } },
  },
  {
    id: 'ambiguity-signup-beside-separate-login-form', category: 'form-ambiguity', evidence: { kind: 'synthetic' },
    html: `<form id=login><input id=login-user autocomplete=username><input id=login-password type=password autocomplete=current-password></form>${BASIC_FORM}`,
    options: { fillPassword: true },
    expect: {
      scan: { ok: true, roles: ['family', 'given', 'newPassword', 'username'] }, fill: FILL_OK,
      values: { 'login-user': '', 'login-password': '', family: '山田', given: '太郎', username: 'taro-abc123', password: PASSWORD_VALUE },
    },
  },
  {
    id: 'ambiguity-change-password-form-with-current-password', category: 'form-ambiguity', evidence: { kind: 'synthetic' },
    html: `<form><input id=username autocomplete=username><input id=current type=password autocomplete=current-password>${NEW_PASSWORD}</form>`,
    options: { fillPassword: true },
    expect: { scan: { ok: false, reason: 'login-form' }, values: { username: '', current: '', password: '' } },
  },

  {
    id: 'password-single-new-password-only', category: 'password-policy', evidence: { kind: 'synthetic' },
    html: `<form>${NEW_PASSWORD}</form>`, options: { fillPassword: true },
    expect: { scan: { ok: true, roles: ['newPassword'] }, fill: FILL_OK, values: { password: PASSWORD_VALUE } },
  },
  {
    id: 'password-default-options-leave-passwords-empty', category: 'password-policy', evidence: { kind: 'synthetic' },
    html: `<form><input id=username autocomplete=username>${NEW_PASSWORD}${NEW_PASSWORD_CONFIRM}</form>`, options: {},
    expect: {
      scan: { ok: true, roles: ['confirmPassword', 'newPassword', 'username'] }, fill: FILL_OK, filled: ['username'],
      values: { username: 'taro-abc123', password: '', 'password-confirm': '' },
    },
  },
  {
    id: 'password-maxlength-too-short-skips-only-password', category: 'password-policy', evidence: { kind: 'synthetic' },
    html: '<form><input id=username autocomplete=username><input id=password type=password autocomplete=new-password maxlength=12></form>',
    options: { fillPassword: true },
    expect: {
      scan: { ok: true, roles: ['newPassword', 'username'] }, fill: FILL_OK, filled: ['username'],
      fillSkipped: ['password:incompatible'], values: { username: 'taro-abc123', password: '' },
    },
  },
  {
    id: 'password-confirmation-incompatible-skips-pair', category: 'password-policy', evidence: { kind: 'synthetic' },
    html: `<form><input id=username autocomplete=username>${NEW_PASSWORD}<input id=password-confirm type=password autocomplete=new-password maxlength=12></form>`,
    options: { fillPassword: true },
    expect: {
      scan: { ok: true, roles: ['confirmPassword', 'newPassword', 'username'] }, fill: FILL_OK, filled: ['username'],
      fillSkipped: ['password:incompatible', 'password-confirm:incompatible'],
      values: { username: 'taro-abc123', password: '', 'password-confirm': '' },
    },
  },
  {
    id: 'association-controls-outside-form', category: 'autocomplete-precedence', evidence: { kind: 'synthetic' },
    html: `<form id=signup><input id=username autocomplete=username>${NEW_PASSWORD}</form><label for=family>姓</label><input id=family form=signup autocomplete=family-name>`,
    options: { fillPassword: true },
    expect: {
      scan: { ok: true, roles: ['family', 'newPassword', 'username'] }, fill: FILL_OK,
      values: { username: 'taro-abc123', password: PASSWORD_VALUE, family: '山田' },
    },
  },
  {
    id: 'unsupported-contenteditable-lookalike', category: 'unsupported-field', evidence: { kind: 'synthetic' },
    html: `<form><label for=family>姓</label><div id=family contenteditable=true role=textbox aria-label=姓>入力前</div><input id=username autocomplete=username>${NEW_PASSWORD}</form>`,
    options: { fillPassword: true },
    expect: {
      scan: { ok: true, roles: ['newPassword', 'username'] }, fill: FILL_OK,
      values: { username: 'taro-abc123', password: PASSWORD_VALUE },
    },
  },
];
