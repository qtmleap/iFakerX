# 登録フォーム回帰コーパス

対象: `tests/fixtures/registration-corpus.js`、`tests/fixtures/registration-semantic-corpus.js`と `tests/registration-corpus.test.js`。

## 観測の出典

観測日: 2026-10-16（Asia/Tokyo、同時点のUTCは10月15日）。方法: Codex CUA のアプリ内ブラウザで、公開されているレンダリング済み DOM を読み取り専用で確認した。Safari ではない。値の入力、送信、同意、CAPTCHA、OTP、実サイトでの登録は一切行っていない。出典の詳細は `tests/fixtures/registration-sources.json` を正とする。

| id | 公式URL | 観測した主な属性・事実 |
| --- | --- | --- |
| qiita | https://qiita.com/signup | username=text、email=email、password にいずれも autocomplete なし。同意チェックボックスは別々 |
| hatena | https://accounts.hatena.ne.jp/register | username は `autocomplete="username webauthn"`、password は `new-password`、email は text + `autocomplete=email`。国 select と告知チェックボックスは別 |
| yodobashi | https://order.yodobashi.com/yc/member/register/index.html | 第1段階に氏名・カナ分割、郵便番号 3+4(maxlength 3/4)、電話3分割、生年月日。住所は disabled。text は `autocomplete=off`。password は次段階 |
| muji | https://www.muji.com/jp/ja/store/accounts/registration/mailaddress/edit | 最初の段階は `autocomplete=email` の text 1つと別ボタンのみ |
| utme | https://utme.uniqlo.com/jp/front/member/sign_up?locale=ja | email と確認用 email は type=email、password 2つは `autocomplete=off` |
| connpass | https://connpass.com/signup/ | username=`username`、email=`email`、password 2つとも `new-password`。規約チェックボックスは初期状態 checked |
| suzuri | https://suzuri.jp/signup | 生年月日は type=tel、性別は select、いずれも autocomplete なし。非表示のログイン欄が DOM にある |
| uniqlo | https://www.uniqlo.com/jp/ja/account/registry?required_type=ec | 郵便番号は type=tel maxlength=7、生年月日は type=tel maxlength=10、password は maxlength=64 で autocomplete なし |

これは観測した入力パターンの最小モデルであり、実サイトのDOM複製やSafariでの成功を示すものではない。ID、翻訳ラベル、aria-label、可視性を模すhiddenなどはテスト用の合成で、実サイトに存在する属性とは主張しない。対象外項目の分割構造は省略する場合がある。`autocomplete` の有無、郵便番号の分割・桁数、電話と生年月日の区別など、各ケースの根拠となる観測事実は出典JSONに記録する。サイトのスクリプト、ブランド、アセットはコピーしていない。

2026-10-18に、6サイトの見出し・タイトル・ボタン・プレースホルダー・文字種の説明を追加観測した。入力や送信はしていない。初回の入力欄だけのモデルとは分けて、6ケースを追加している。

## ケース数(合計 107)

| 区分 | カテゴリ | 件数 |
| --- | --- | --- |
| 出典観測 | observed-structure | 14 |
| 出典派生 | source-derived | 8 |
| 合成 | label-fallback | 12 |
| 合成 | autocomplete-precedence | 5 |
| 合成 | attribute-conflict | 2 |
| 合成 | unsupported-field | 5 |
| 合成 | existing-value | 3 |
| 合成 | ineligible-control | 7 |
| 合成 | form-ambiguity | 4 |
| 合成 | password-policy | 4 |
| 合成 | origin-frame | 5 |
| 合成 | stale-state | 6 |
| 合成 | listener-mutation | 4 |
| 合成 | address-contract | 14 |
| 合成 | address-option | 7 |
| 合成 | address-unsupported | 3 |
| 合成 | telephone | 4 |

`observed-structure` は観測に基づく最小モデル。`source-derived` はそこに `new-password` を加える、または入力オプションを変えることで、元の画面とは異なる条件を検証する。ランナーは各シナリオで全 input/select/textarea の値、チェック状態、scan/fill の結果、submitイベント・submit()/requestSubmit()呼び出し0回、storage書き込み0回を手書きの期待値と照合する。期待値は解析器の出力から導出していない。

## 制約と解釈

- 元の100ケースは入力欄の構造や安全性を検証する。登録の手掛かりを省いた6つの旧モデルは、引き続き拒否する。カード欄を含むケースの期待値だけは、フォーム全体の拒否に変更した。
- 追加6ケースでは、登録の見出し・タイトル、フォーム内のアクション、入力欄を組み合わせる。UTmeでは確認欄とURLのパスも必要。ログイン・再設定・決済の手掛かりがあれば入力しない。
- MUJIのメール認証段階は`nothing-to-fill`。メールアドレスは生成せず、確認ダイアログも出さない。ヨドバシは氏名・カナ4項目だけを対象にする。
- UTmeの文字種指定は、入力欄に隣接する説明だけから取得する。候補を表示する前に生成条件へ反映し、パスワードは20文字を維持する。
- 拒否や入力対象なしは、自動入力の成功には数えない。ローカルの再現テストは、実サイトでの成功を示すものではない。
- 実サイトへの入力・送信は行っていない。Safari 拡張や password manager との結合は別の検証で扱う。

## 今後の候補(未実装・本コーパスでは期待しない)

- 電話番号の3分割は、携帯電話の形(`070-xxxx-xxxx` を3桁・4桁・4桁の3欄に分けたもの)だけに対応済み。固定電話の市外局番などの分割、`tel-area-code` などの部分トークンを持つ欄は未対応
- billing/shipping の別グループ対応
- 汎用の「住所」欄と `street-address` / `address-line2` 以降
- メール確認欄の扱い
