import { SEMANTIC_SCENARIOS } from './registration-semantic-corpus.js';
import { FORM_SCENARIOS } from './registration-corpus-forms.js';
import { FIELD_SCENARIOS } from './registration-corpus-fields.js';
import { STATE_SCENARIOS } from './registration-corpus-state.js';

export const DEFAULT_URL = 'http://127.0.0.1:8769/signup';

export const DEFAULT_VALUES = {
  family: '山田', given: '太郎', fullName: '山田 太郎',
  familyKana: 'ヤマダ', givenKana: 'タロウ', fullKana: 'ヤマダ タロウ',
  username: 'taro-abc123', password: 'Zz9!Zz9!Zz9!Zz9!Zz9!', tel: 'SENTINEL-TEL-MUST-NOT-APPEAR',
  postalCode: '0600001', prefecture: '北海道', city: '札幌市中央区', town: '北一条西',
  birthday: '1990/01/02',
};

export const CATEGORIES = [
  'observed-structure', 'source-derived', 'label-fallback', 'autocomplete-precedence', 'attribute-conflict',
  'unsupported-field', 'existing-value', 'ineligible-control', 'form-ambiguity', 'password-policy',
  'origin-frame', 'stale-state', 'listener-mutation', 'address-contract', 'address-option',
  'address-unsupported', 'telephone',
];

export const SCENARIOS = [
  ...FORM_SCENARIOS,
  ...FIELD_SCENARIOS,
  ...STATE_SCENARIOS,
  ...SEMANTIC_SCENARIOS,
];
