import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectDocument, scanDocument, fillScanned } from '../extension/src/analyzer.ts';
import { VALUES, IDENTITY, PASSWORD, SIGNUP, withPage, utmeMarkup } from './helpers/signup-semantics.js';

test('observed Qiita scoped email heading supports unannotated password and preserves consent', () => {
  const html = `<main><h1>Join Qiita</h1><div><h2>Sign up with email</h2><div>
    <form id=signup>${IDENTITY}${PASSWORD}<input id=terms type=checkbox><input type=submit value="Sign up"></form>
    </div></div><div><h2>Sign up with social account</h2><form><button>Sign up with GitHub</button></form></div></main>`;
  withPage((doc) => {
    assert.deepEqual(scanDocument(doc).fields.map((entry) => entry.role), ['username', 'newPassword']);
    assert.equal(fillScanned(doc, VALUES, { fillPassword: true }).ok, true);
    assert.equal(doc.querySelector('#password').value, VALUES.password);
    assert.equal(doc.querySelector('#email').value, '');
    assert.equal(doc.querySelector('#terms').checked, false);
  }, html, 'Sign Up - Qiita');
});

test('observed SUZURI scoped heading ignores the separate hidden login', () => {
  const html = `<section><div><h2>Sign Up</h2><div><form id=signup>${IDENTITY}${PASSWORD}
    <label for=birthday>Birthday (optional)</label><input id=birthday type=tel>
    <button>Agree to our Terms &amp; Sign Up</button></form></div></div></section>
    <section hidden><form id=login><h2>Log In</h2><input autocomplete=username><input type=password><button>Log In</button></form></section>`;
  withPage((doc) => {
    assert.equal(scanDocument(doc).ok, true);
    assert.equal(fillScanned(doc, VALUES, { fillPassword: true, fillTel: true }).ok, true);
    assert.equal(doc.querySelector('#username').value, VALUES.username);
    assert.equal(doc.querySelector('#birthday').value, '');
    assert.equal(doc.querySelector('#login input').value, '');
  }, html, 'Sign Up / Log In | SUZURI');
});

test('observed UNIQLO anchored registration title supports weak member-info heading', () => {
  withPage((doc) => {
    assert.deepEqual(scanDocument(doc).fields.map((entry) => entry.role), ['postal', 'newPassword']);
    assert.equal(fillScanned(doc, VALUES, { fillPassword: true }).ok, true);
    assert.equal(doc.querySelector('#postal').value, '0600001');
    assert.equal(doc.querySelector('#password').value, VALUES.password);
  }, `<form><h2>会員情報</h2><input type=email><input id=password type=password minlength=8 maxlength=64>
    <label for=postal>郵便番号</label><input id=postal type=tel maxlength=7><button type=button>会員登録する</button></form>`, '新規会員の登録 | ユニクロ公式');
});

test('observed Yodobashi title and next anchor support name placeholders and the split postal code', () => {
  withPage((doc) => {
    const scan = scanDocument(doc);
    assert.deepEqual(scan.fields.map((entry) => entry.role), ['family', 'given', 'familyKana', 'givenKana', 'postal', 'postal']);
    assert.equal(fillScanned(doc, { ...VALUES, postalCode: '0600001' }, { fillPassword: true, fillTel: true }).ok, true);
    assert.deepEqual([...doc.querySelectorAll('[placeholder]')].map((element) => element.value), ['山田', '太郎', 'ヤマダ', 'タロウ']);
    assert.deepEqual(['zip1', 'zip2'].map((id) => doc.getElementById(id).value), ['060', '0001']);
    for (const id of ['tel1', 'email', 'birthday']) assert.equal(doc.getElementById(id).value, '');
    assert.equal(doc.querySelector('#consent').checked, false);
  }, `<form><input id=email autocomplete=off><input name="name.lastName" placeholder=姓 autocomplete=off>
    <input name="name.firstName" placeholder=名 autocomplete=off><input name="name.lastNameKana" placeholder=セイ autocomplete=off>
    <input name="name.firstNameKana" placeholder=メイ autocomplete=off><input id=zip1 maxlength=3><input id=zip2 maxlength=4>
    <input id=tel1 name="tel.tel1"><input id=birthday name="birthday.year"><input id=consent type=checkbox><a>次へ進む</a></form>`, '新規会員登録：ヨドバシ・ドット・コム');
});

test('observed MUJI registration email-only stage is nothing-to-fill', () => {
  withPage((doc) => {
    const result = scanDocument(doc);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'nothing-to-fill');
    assert.equal(fillScanned(doc, VALUES).reason, 'no-scan');
    assert.equal(doc.querySelector('#email').value, '');
  }, '<div><h1>メンバー登録メールアドレス入力</h1><form><input id=email autocomplete=email><button>認証コードを送る</button></form></div>', 'メンバー登録メールアドレス入力 | 無印良品');
});

test('observed headingless UTme requires registration path and binds local hints', () => {
  withPage((doc) => {
    const analysis = inspectDocument(doc);
    assert.equal(analysis.ok, true);
    assert.equal(analysis.generationOptions.usernameSeparator, '_');
    assert.equal(analysis.generationOptions.passwordConstraints.minimum, 8);
    assert.equal(analysis.generationOptions.passwordConstraints.maximum, 20);
    assert.equal(Object.isFrozen(analysis.generationOptions), true);
    assert.equal(typeof analysis.formEvidenceKey, 'string');
    const scan = scanDocument(doc);
    assert.equal(scan.fields.every((entry) => ['autocomplete', 'label'].includes(entry.source)), true);
    assert.equal(scan.fields.some((entry) => 'passwordSource' in entry), false);
    assert.equal('generationOptions' in scan, false);
    assert.equal('formEvidenceKey' in scan, false);
    assert.equal(fillScanned(doc, VALUES, { fillPassword: true }).ok, true);
    assert.equal(doc.querySelector('#password').value, VALUES.password);
    assert.equal(doc.querySelector('#confirmation').value, VALUES.password);
    assert.equal(doc.querySelector('#email').value, '');
    assert.equal(doc.querySelector('#consent').checked, false);
  }, utmeMarkup(), 'ユーザー情報を入力', '/jp/front/member/sign_up');
  withPage((doc) => assert.equal(scanDocument(doc).ok, false), utmeMarkup(), 'ユーザー情報を入力', '/profile');
});

test('scoped login reset and payment semantics override explicit and inferred passwords', () => {
  for (const [heading, action] of [['Log In', 'Log In'], ['Reset password', 'Reset password'], ['お支払い', '支払う']]) {
    for (const autocomplete of ['', 'autocomplete=new-password']) {
      withPage((doc) => assert.equal(scanDocument(doc).ok, false, `${heading}: ${autocomplete}`),
        `<form><h2>${heading}</h2>${IDENTITY}<input type=password ${autocomplete}><button>${action}</button></form>`, '新規会員登録');
    }
  }
  for (const action of ['/account/login', '/account/password/reset', '/checkout/payment']) {
    withPage((doc) => assert.equal(scanDocument(doc).ok, false, action),
      `<form action=${action}>${IDENTITY}<input type=password autocomplete=new-password></form>`);
  }
});

test('semantic headings inside form header navigation and footer wrappers retain their veto', () => {
  for (const wrapper of ['header', 'nav', 'footer']) {
    for (const heading of ['Reset password', 'Log In', 'Payment']) {
      for (const autocomplete of ['', 'autocomplete=new-password']) withPage((doc) => {
        assert.equal(scanDocument(doc).ok, false, `${wrapper}: ${heading}: ${autocomplete}`);
      }, `<form><${wrapper}><h1>${heading}</h1></${wrapper}>${IDENTITY}
        <input type=password ${autocomplete}><button>Save</button></form>`, 'Create account');
    }
  }
});

test('choosing a new password with Save is refused without scoped signup evidence', () => {
  withPage((doc) => assert.equal(scanDocument(doc).ok, false), `<form><h1>Choose a new password</h1>
    <input id=password type=password autocomplete=new-password><input type=password autocomplete=new-password><button>Save</button></form>`);
  withPage((doc) => assert.equal(scanDocument(doc).ok, true), `<form><h1>Sign Up</h1><h2>Choose a new password</h2>
    ${IDENTITY}<input id=password type=password autocomplete=new-password><button>Create account</button></form>`);
  for (const context of [
    '<h1>Set a new password</h1><button>Create account</button>',
    '<h1>Sign Up</h1><h2>Choose a new password</h2><button>Save</button>',
  ]) withPage((doc) => assert.equal(scanDocument(doc).ok, false),
    `<form>${context}${IDENTITY}<input type=password autocomplete=new-password></form>`, 'Create account');
  for (const passwordCount of [1, 2, 3]) withPage((doc) => {
    assert.equal(scanDocument(doc).ok, passwordCount < 3);
  }, `<form>${'<input type=password autocomplete=new-password>'.repeat(passwordCount)}</form>`);
});

test('account editing semantics and compound login titles do not support inferred signup', () => {
  for (const heading of ['Account settings', 'Edit account', 'Edit profile', '会員情報の変更', 'アカウント設定']) {
    withPage((doc) => assert.equal(scanDocument(doc).ok, false, heading), `<form><h1>${heading}</h1>
      ${IDENTITY}${PASSWORD}<button>Next</button></form>`, 'Create account', '/settings');
  }
  withPage((doc) => assert.equal(scanDocument(doc).ok, false), `<form>${IDENTITY}${PASSWORD}<button>Continue</button></form>`, 'Sign Up / Log In');
});

test('global navigation headings do not veto an associated registration heading', () => {
  for (const wrapper of ['header', 'nav', 'footer']) withPage((doc) => {
    assert.equal(scanDocument(doc).ok, true);
    assert.equal(fillScanned(doc, VALUES, { fillPassword: true }).ok, true);
    assert.equal(doc.querySelector('#password').value, VALUES.password);
  }, `<main><${wrapper}><h1>Log In</h1><h2>Reset password</h2></${wrapper}>${SIGNUP}</main>`);
  withPage((doc) => assert.equal(scanDocument(doc).ok, true), SIGNUP.replace('<h2 id=heading>Sign Up</h2>', '<header><h1>Sign Up</h1></header>'));
});

test('navigation signup links cannot supply inferred registration heading and action cues', () => {
  for (const wrapper of ['nav', 'header', 'footer']) withPage((doc) => {
    assert.equal(scanDocument(doc).ok, false, wrapper);
    assert.equal(fillScanned(doc, VALUES, { fillPassword: true }).reason, 'no-scan');
    for (const control of doc.querySelectorAll('input')) assert.equal(control.value, '', wrapper);
  }, `<form action=/auth><${wrapper}><h2><a href=/signup>Sign Up</a></h2></${wrapper}>
    <input autocomplete=username><input type=password><button>Continue</button></form>`, 'Access', '/auth');
  withPage((doc) => assert.equal(scanDocument(doc).ok, false), `<form action=/auth><h2>Sign Up</h2>
    <input autocomplete=username><input type=password><a href=/signup>Sign Up</a></form>`, 'Access', '/auth');
  withPage((doc) => {
    assert.equal(scanDocument(doc).ok, true);
    assert.equal(fillScanned(doc, VALUES, { fillPassword: true }).ok, true);
    assert.equal(doc.querySelector('#password').value, VALUES.password);
  }, SIGNUP.replace('<h2 id=heading>Sign Up</h2>', '<header><h1>Sign Up</h1></header>'));
});

test('positive heading and action eligibility changes invalidate scans and subsequent writes', () => {
  const mutations = [
    (doc) => { const wrapper = doc.createElement('nav'); doc.querySelector('#heading').replaceWith(wrapper); wrapper.innerHTML = '<h2 id=heading>Sign Up</h2>'; },
    (doc) => { doc.querySelector('#heading').innerHTML = '<a href=/signup>Sign Up</a>'; },
    (doc) => { doc.querySelector('#register').outerHTML = '<a id=register href=/signup>登録</a>'; },
  ];
  for (const duringFill of [false, true]) {
    for (const mutate of mutations) withPage((doc) => {
      const before = inspectDocument(doc).formEvidenceKey;
      assert.equal(scanDocument(doc).ok, true);
      if (duringFill) doc.querySelector('#username').addEventListener('input', () => mutate(doc)); else mutate(doc);
      const outcome = fillScanned(doc, VALUES, { fillPassword: true });
      assert.equal(outcome.reason, 'stale');
      assert.deepEqual((outcome.filled || []).map((entry) => entry.role), duringFill ? ['username'] : []);
      assert.equal(doc.querySelector('#password').value, '');
      const current = inspectDocument(doc);
      assert.equal(!current.ok || current.formEvidenceKey !== before, true);
    }, SIGNUP, 'Create account');
  }
});

test('exact current-password field labels veto signup despite missing or incorrect autocomplete', () => {
  for (const label of ['Current password', '現在のパスワード']) {
    for (const autocomplete of ['', 'autocomplete=off', 'autocomplete=new-password']) {
      for (const markup of [
        `<label for=current>${label}</label><input id=current type=password ${autocomplete}>`,
        `<input id=current type=password placeholder="${label}" ${autocomplete}>`,
      ]) withPage((doc) => {
        assert.equal(scanDocument(doc).ok, false, `${label}: ${autocomplete}: ${markup}`);
        assert.equal(doc.querySelector('#current').value, '');
      }, SIGNUP.replace(PASSWORD, markup + PASSWORD));
    }
  }
  withPage((doc) => assert.equal(scanDocument(doc).ok, true), `<p>Current password</p>${SIGNUP}`);
});
