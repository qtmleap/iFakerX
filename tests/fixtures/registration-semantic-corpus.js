const PASSWORD = 'Zz9!Zz9!Zz9!Zz9!Zz9!';
const ALPHANUMERIC_PASSWORD = 'Zz9aZz9bZz9cZz9dZz9e';
const observed = sourceId => ({ kind: 'source-observed', sourceId, observedAt: '2026-10-18', scope: 'sanitized-semantic-structure' });
const success = roles => ({ ok: true, roles: roles.sort() });

export const SEMANTIC_SCENARIOS = [
  {
    id: 'observed-semantic-qiita-signup', category: 'observed-structure', evidence: observed('qiita'),
    documentTitle: 'Sign Up - Qiita',
    html: `<main><h1>Join Qiita</h1><section><h2>Sign up with email</h2><form id=signup>
      <input id=username placeholder=Username><input id=email type=email placeholder=Email>
      <input id=password type=password placeholder=Password>
      <input id=terms type=checkbox><input id=privacy type=checkbox><input id=register type=submit value=register>
      </form></section></main>`, options: { fillPassword: true },
    expect: { scan: success(['username', 'newPassword']), fill: { ok: true },
      values: { username: 'taro-abc123', email: '', password: PASSWORD, register: 'register' }, checked: { terms: false, privacy: false } },
  },
  {
    id: 'observed-semantic-utme-signup', category: 'observed-structure', evidence: observed('utme'),
    documentTitle: 'ユーザー情報を入力', url: 'http://127.0.0.1:8769/jp/front/member/sign_up',
    html: `<form id=signup><input id=email type=email placeholder=メールアドレス>
      <input id=email-confirm type=email placeholder=メールアドレス（再入力）>
      <div class=row><div><input id=username placeholder=ユーザー名></div></div>アルファベット、数字、_（アンダースコア）のみ使用可。
      <div class=row><div><input id=password type=password autocomplete=off placeholder=パスワード></div></div>半角英数8文字以上、20文字以内（記号、機種依存文字をのぞく）
      <div class=row><div><input id=password-confirm type=password autocomplete=off placeholder=パスワード（再入力）></div></div>
      <input id=show-password type=checkbox><input id=register type=submit value=登録></form>`,
    options: { fillPassword: true }, values: { username: 'taro_abc123', password: ALPHANUMERIC_PASSWORD },
    expect: { scan: success(['username', 'newPassword', 'confirmPassword']), fill: { ok: true },
      values: { username: 'taro_abc123', email: '', 'email-confirm': '', password: ALPHANUMERIC_PASSWORD,
        'password-confirm': ALPHANUMERIC_PASSWORD, register: '登録' }, checked: { 'show-password': false } },
  },
  {
    id: 'observed-semantic-yodobashi-first-stage', category: 'observed-structure', evidence: observed('yodobashi'),
    documentTitle: '新規会員登録：ヨドバシ・ドット・コム',
    html: `<form id=member><input id=terms type=checkbox><input id=email autocomplete=off placeholder=会員IDとなります>
      <input id=family autocomplete=off placeholder=姓><input id=given autocomplete=off placeholder=名>
      <input id=family-kana autocomplete=off placeholder=セイ><input id=given-kana autocomplete=off placeholder=メイ>
      <input id=postal-head maxlength=3><input id=postal-tail maxlength=4>
      <input id=tel-area><input id=tel-local><input id=tel-line><input id=address disabled>
      <input id=birth-year placeholder=西暦 maxlength=4><a>次へ進む</a></form>`, options: { fillPassword: true, fillTel: true },
    expect: { scan: success(['family', 'given', 'familyKana', 'givenKana']), fill: { ok: true },
      values: { email: '', family: '山田', given: '太郎', 'family-kana': 'ヤマダ', 'given-kana': 'タロウ',
        'postal-head': '', 'postal-tail': '', 'tel-area': '', 'tel-local': '', 'tel-line': '', address: '', 'birth-year': '' }, checked: { terms: false } },
  },
  {
    id: 'observed-semantic-muji-email-stage', category: 'observed-structure', evidence: observed('muji'),
    documentTitle: 'メンバー登録メールアドレス入力 | 無印良品',
    html: '<section><h1>メンバー登録メールアドレス入力</h1><form id=mail><input id=email autocomplete=email><button type=submit>認証コードを送る</button></form></section>',
    expect: { scan: { ok: false, reason: 'nothing-to-fill' }, values: { email: '' } },
  },
  {
    id: 'observed-semantic-suzuri-signup', category: 'observed-structure', evidence: observed('suzuri'),
    documentTitle: 'Sign Up / Log In | SUZURI',
    html: `<section><h2>Sign Up</h2><form id=signup><input id=username placeholder=ユーザー名><input id=email placeholder=メールアドレス>
      <input id=password type=password placeholder=パスワード><input id=birthday type=tel placeholder=生年月日>
      <select id=gender><option value="">選択しない</option><option>女性</option></select>
      <button type=submit>Agree to our Terms &amp; Sign Up</button></form></section>
      <form id=login hidden><input id=login-name><input id=login-password type=password><button>Log In</button></form>`,
    options: { fillPassword: true, fillTel: true },
    expect: { scan: success(['username', 'newPassword']), fill: { ok: true },
      values: { username: 'taro-abc123', email: '', password: PASSWORD, birthday: '', gender: '', 'login-name': '', 'login-password': '' } },
  },
  {
    id: 'observed-semantic-uniqlo-signup', category: 'observed-structure', evidence: observed('uniqlo'),
    documentTitle: '新規会員の登録 | ユニクロ公式',
    html: `<form id=registry><h2>会員情報</h2><input id=email type=email><input id=password type=password minlength=8 maxlength=64>
      <label for=postal>郵便番号</label><input id=postal type=tel maxlength=7 pattern="^[0-9]{7}$">
      <input id=birthday type=tel placeholder="YYYY/MM/DD" minlength=10 maxlength=10>
      <input id=other name=gender type=radio checked><input id=newsletter type=checkbox checked><input id=advertising type=checkbox>
      <button type=button>会員登録する</button></form>`, options: { fillPassword: true, fillTel: true },
    expect: { scan: success(['newPassword', 'postal', 'birthday']), fill: { ok: true },
      values: { email: '', password: PASSWORD, postal: '0600001', birthday: '1990/01/02' }, checked: { other: true, newsletter: true, advertising: false } },
  },
];
