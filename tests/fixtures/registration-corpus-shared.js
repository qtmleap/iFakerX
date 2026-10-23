export const PASSWORD_VALUE = 'Zz9!Zz9!Zz9!Zz9!Zz9!';
export const NEW_PASSWORD = '<input id=password type=password autocomplete=new-password>';
export const NEW_PASSWORD_CONFIRM = '<input id=password-confirm type=password autocomplete=new-password>';
export const SPLIT_NAMES = '<label for=family>姓</label><input id=family><label for=given>名</label><input id=given>';
export const BASIC_FORM = `<form id=signup>${SPLIT_NAMES}<input id=username autocomplete=username>${NEW_PASSWORD}<button type=submit>登録</button></form>`;
export const PREFECTURE_SELECT = '<label for=prefecture>都道府県</label><select id=prefecture><option value="">選択してください</option><option>北海道</option><option>東京都</option></select>';
export const ADDRESS_LABELS = `<label for=postal>郵便番号</label><input id=postal>${PREFECTURE_SELECT}<label for=city>市区町村</label><input id=city><label for=town>町名</label><input id=town>`;

export const HATENA_HTML = `<form id=register>
  <input id=username type=text autocomplete="username webauthn">
  <input id=email type=text autocomplete=email>
  ${NEW_PASSWORD}
  <select id=country><option value="">国を選択</option><option value=JP selected>日本</option></select>
  <input id=announce type=checkbox checked>
</form>`;

export const CONNPASS_HTML = `<form id=signup>
  <input id=username type=text autocomplete=username>
  <input id=email type=email autocomplete=email>
  ${NEW_PASSWORD}${NEW_PASSWORD_CONFIRM}
  <input id=terms type=checkbox checked>
</form>`;

export const QIITA_HTML = `<form id=signup>
  <label for=username>ユーザー名</label><input id=username type=text>
  <label for=email>メールアドレス</label><input id=email type=email>
  <label for=password>パスワード</label><input id=password type=password>
  <input id=terms type=checkbox><input id=privacy type=checkbox>
</form>`;

export const UTME_HTML = `<form id=signup>
  <label for=email>メールアドレス</label><input id=email type=email>
  <label for=email-confirm>メールアドレス(確認)</label><input id=email-confirm type=email>
  <label for=username>ユーザー名</label><input id=username type=text>
  <label for=password>パスワード</label><input id=password type=password autocomplete=off>
  <label for=password-confirm>パスワード(確認)</label><input id=password-confirm type=password autocomplete=off>
  <input id=show-password type=checkbox>
</form>`;

export const YODOBASHI_FIELDS = `
  <label for=email>メールアドレス</label><input id=email type=text autocomplete=off>
  <label for=family>姓</label><input id=family autocomplete=off>
  <label for=given>名</label><input id=given autocomplete=off>
  <label for=family-kana>セイ</label><input id=family-kana autocomplete=off>
  <label for=given-kana>メイ</label><input id=given-kana autocomplete=off>
  <input id=postal-head aria-label="郵便番号 上3桁" maxlength=3 autocomplete=off>
  <input id=postal-tail aria-label="郵便番号 下4桁" maxlength=4 autocomplete=off>
  <input id=tel-area aria-label="電話 市外局番" maxlength=5 autocomplete=off>
  <input id=tel-local aria-label="電話 市内局番" maxlength=4 autocomplete=off>
  <input id=tel-line aria-label="電話 加入者番号" maxlength=4 autocomplete=off>
  <label for=address>住所</label><input id=address disabled autocomplete=off>
  <input id=birth-date aria-label="生年月日" autocomplete=off>
  <select id=gender><option value="">選択</option><option>女性</option></select>`;

export const YODOBASHI_HTML = `<form id=member>${YODOBASHI_FIELDS}</form>`;
export const YODOBASHI_DERIVED_HTML = `<form id=member>${YODOBASHI_FIELDS}${NEW_PASSWORD}</form>`;

export const MUJI_HTML = '<form id=mail><input id=email type=text autocomplete=email><button type=button>認証コードを送信</button></form>';

export const SUZURI_FIELDS = `
  <label for=username>ユーザー名</label><input id=username type=text>
  <label for=email>メールアドレス</label><input id=email type=text>
  <label for=birthday>生年月日</label><input id=birthday type=tel>
  <select id=gender><option value="">選択しない</option><option>女性</option></select>`;
export const SUZURI_LOGIN = '<form id=login hidden><input id=login-name type=text><input id=login-password type=password></form>';
export const SUZURI_HTML = `<form id=signup>${SUZURI_FIELDS}<input id=password type=password></form>${SUZURI_LOGIN}`;
export const SUZURI_DERIVED_HTML = `<form id=signup>${SUZURI_FIELDS}${NEW_PASSWORD}</form>${SUZURI_LOGIN}`;

export const UNIQLO_FIELDS = `
  <label for=email>メールアドレス</label><input id=email type=email>
  <label for=postal>郵便番号</label><input id=postal type=tel maxlength=7>
  <label for=birthday>生年月日</label><input id=birthday type=tel maxlength=10>
  <input id=female name=gender type=radio><input id=male name=gender type=radio><input id=other name=gender type=radio checked>
  <input id=newsletter type=checkbox checked><input id=advertising type=checkbox>`;
export const UNIQLO_HTML = `<form id=registry>${UNIQLO_FIELDS}<input id=password type=password maxlength=64></form>`;
export const UNIQLO_DERIVED_HTML = `<form id=registry>${UNIQLO_FIELDS}<input id=password type=password maxlength=64 autocomplete=new-password></form>`;

export const NO_SIGNUP = { ok: false, reason: 'no-signup-form' };
export const FILL_OK = { ok: true };
export const STALE = { ok: false, reason: 'stale' };

export const stale = (id, mutate, expected) => ({
  id: `stale-${id}`, category: 'stale-state', evidence: { kind: 'synthetic' },
  html: BASIC_FORM, options: { fillPassword: true }, afterScan: mutate,
  expect: { scan: { ok: true, roles: ['family', 'given', 'newPassword', 'username'] }, fill: STALE, ...expected },
});

export const ineligible = (id, wrapper, closer, reason) => ({
  id: `ineligible-${id}`, category: 'ineligible-control', evidence: { kind: 'synthetic' },
  html: `<form>${'<label for=family>姓</label><input id=family>'}${wrapper}<label for=given>名</label><input id=given>${closer}<input id=username autocomplete=username>${NEW_PASSWORD}</form>`,
  options: { fillPassword: true },
  expect: {
    scan: { ok: true, roles: ['family', 'newPassword', 'username'] },
    scanSkipped: [`given:${reason}`],
    fill: FILL_OK,
    values: { family: '山田', given: '', username: 'taro-abc123', password: PASSWORD_VALUE },
  },
});

export const originRefused = (id, url) => ({
  id: `origin-${id}`, category: 'origin-frame', evidence: { kind: 'synthetic' },
  url, html: BASIC_FORM, options: { fillPassword: true },
  expect: { scan: { ok: false, reason: 'origin-not-allowed' }, values: { family: '', given: '', username: '', password: '' } },
});
