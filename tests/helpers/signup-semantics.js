import { JSDOM } from 'jsdom';

export const VALUES = {
  family: '山田', given: '太郎', familyKana: 'ヤマダ', givenKana: 'タロウ',
  username: 'taro_abc123', password: 'Aa2Bb3Cc4Dd5Ee6Ff7Gg', postalCode: '0600001', tel: '00000000000',
};

export const USER_HINT = 'アルファベット、数字、_（アンダースコア）のみ使用可。';

export const PASSWORD_HINT = '半角英数8文字以上、20文字以内（記号、機種依存文字をのぞく）';

export const IDENTITY = '<input id=username placeholder=Username><input id=email type=email>';

export const PASSWORD = '<input id=password type=password placeholder=Password>';

export const CONFIRM = '<input id=confirmation type=password name="member[password_confirmation]" placeholder="パスワード（再入力）">';

export const REGISTER = '<button id=register type=submit>登録</button>';

export const SIGNUP = `<form id=signup><h2 id=heading>Sign Up</h2>${IDENTITY}${PASSWORD}${REGISTER}</form>`;

export function openPage(html = SIGNUP, title = '', pathname = '/signup') {
  return new JSDOM(`<!doctype html><title>${title}</title><body>${html}</body>`, {
    url: `http://127.0.0.1:8769${pathname}`,
  });
}

export function withPage(callback, html, title, pathname) {
  const dom = openPage(html, title, pathname);
  try { callback(dom.window.document); } finally { dom.window.close(); }
}

export function hintedRow(input, hint, id) {
  return `<div class=row><div>${input}</div></div><p id=${id}>${hint}</p>`;
}

export function utmeMarkup(userHint = USER_HINT, passwordHint = PASSWORD_HINT) {
  return `<form id=signup><input type=email id=email placeholder=メールアドレス>
    <input type=email id=email-confirm placeholder="メールアドレス（確認用）">
    ${hintedRow('<input id=username placeholder=ユーザー名>', userHint, 'user-hint')}
    ${hintedRow('<input id=password type=password autocomplete=off placeholder=パスワード>', passwordHint, 'password-hint')}
    ${hintedRow(CONFIRM, '確認のためもう一度入力してください（貼り付けはできません）', 'confirmation-hint')}
    <input id=consent type=checkbox><input id=register type=submit value=登録></form>`;
}
