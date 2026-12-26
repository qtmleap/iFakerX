<!-- Source: Opus (claude-opus-5-6, high) | Date: 2026-12-25 | Commit: d73e8e6 -->

# iFakerX 機能評価・コードレビュー

- **対象**: HEAD `d73e8e6`。採点は配布用の `public-hme`（iOS/iPadOS Safari）が基準です。キーボードは `debug-hme` 限定、macOS向けのリリース経路はありません。
- **方法**: リポジトリは変更せず、`/private/tmp` のコピーで実行しました。【実測】は再現・計測済み、【読解】はコード上の判断です。
- **未実施**: Safari実機・シミュレータでの確認、Pythonのデータテスト。`experimental/autofill-diagnostics`、`mock/`、`scripts/release/`、`fastlane/` は部分確認です。
- **競合情報**: 公開ページの検索・要約と一般知識によるもので、実際には試用していません。

## 1. 採点表

| 観点 | 点 | 要旨 |
|---|---:|---|
| 1. 日本市場特化・データ品質 | **6.5** | 住所は優秀。主要な姓が抜け、電話データは期限切れ |
| 2. フォーム認識・DOM解析精度 | **4.5** | 誤入力は避けるが、対応範囲が狭い |
| 3. 安全性・プライバシー・権限設計 | **8.0** | fail-closed設計が徹底。匿名メールの使い回しが弱点 |
| 4. UX・使いやすさ・導入障壁 | **5.0** | 失敗理由が見えず、手動で再実行できない |
| 5. 差別化・独自価値 | **6.5** | iOS Safari、日本データ、HMEの組み合わせは希少 |
| 6. 実運用・保守性・リリース準備度 | **5.0** | テストは厚いが、現HEADはリリース不可でCIもない |
| **総合** | **6.0** | 安全性は製品水準。入力成功率と運用が追いついていない |

**総評**: 誤入力を防ぐ設計は競合より丁寧です。一方、少しの不一致で全体が無言で止まるため、利用者には「動かない拡張」に見えやすい状態です。High 3件を直せば7点台が狙えます。

## 2. 観点別の良い点・悪い点

### 1. 日本市場特化・データ品質
- **良い点**
  - 日本郵便由来の115,909件から、郵便番号・都道府県・市区町村・町域を1組で選ぶため整合します。
  - 漢字・カナ・ローマ字が対応しています。
- **悪い点**
  - 調べた主要10姓（佐藤・鈴木・高橋・田中など）のうち、収録は「田中」だけです【実測】。
  - 頻度の重みがなく、「獄原」「唯々山」なども同じ確率で出ます。
  - 番地、会社名、和暦は生成しません。

### 2. フォーム認識・DOM解析精度
- **良い点**
  - ログイン、再設定、決済の画面を拒否します。
  - 入力直前に再走査し、`passwordrules` と `pattern` も解釈します。
- **悪い点**
  - 分割郵便番号・分割電話、`<form>` のないSPA、iframeに対応していません。
  - 「姓 (全角)」「フリガナ（セイ）」「携帯電話番号」「ご住所」を認識しません【実測】。
  - HMEを使わない限り、メール欄は空のままです。

### 3. 安全性・プライバシー・権限設計
- **良い点**
  - 外部送信がなく、確認ダイアログの前後で再認可します。
  - パスワードと電話は既定でオフです。乱数は棄却サンプリングで偏りを防いでいます。
- **悪い点**
  - 全HTTPSサイトへの権限が必要です。
  - 選んだ匿名メール1件を全サイトで共用します。

### 4. UX・使いやすさ・導入障壁
- **良い点**: 日英対応、初回案内、サイト別設定、アクセシビリティ識別子が整っています。
- **悪い点**
  - ポップアップはバージョン表示だけで、プレビューも再実行もありません。
  - 拡張の有効状態を判定できるのは iOS 26.2 以降だけです（[ViewController.swift:53](../../release/host/App/ViewController.swift:53)）。

### 5. 差別化・独自価値

| 競合 | iFakerXの優位 | iFakerXの劣位 |
|---|---|---|
| Fake Filler | 日本の氏名・住所の整合、iOS Safari | カスタム項目、URL別プロファイル、対応ブラウザ |
| BugMagnet | 登録フォームの一括入力 | 境界値・異常系データ、右クリック入力 |
| jp-dummy-fill | 住所件数（相手は65件）、姓名件数（相手は各100件）、ランダムなパスワード | 分割欄、和暦、`example.jp` メール、会社名、権限の少なさ |
| Apple HME・iCloudキーチェーン | 氏名・住所まで一括入力 | サイト別アドレス、OS統合、保存・再入力 |
| 1Password・Bitwarden | 日本向けの架空プロフィール | 保管庫、エイリアス連携、対応環境、成熟度 |

### 6. 実運用・保守性・リリース準備度
- **良い点**
  - 1,115件のテスト、データのハッシュ検証、flavor分離、署名検証があります。
  - 生成バンドルは最新のソースと一致しました【実測】。
- **悪い点**: 下記H-2、M-6、M-7のとおりです。

## 3. 重大度別コードレビュー

### Critical
該当なし。

### High

**H-1. 1項目の制約不一致で、フォーム全体が無言で未入力になる【実測】**
- **根拠**
  - 氏名・カナ・ユーザー名は、計画時に `fitsConstraints` を通りません（[analyzer-values.js:128](../../extension/analyzer-values.js:128)）。
  - 書き込み前の検査で初めて不一致となり、全体が `stale` で終わります（[analyzer.js:189](../../extension/analyzer.js:189)）。
  - 呼び出し側は結果を捨てます（[inline-controller.js:241](../../extension/inline-controller.js:241)）。
- **再現**
  - ユーザー名が `maxlength=8` だと、OKを押しても姓・名を含む全欄が空のままでした。
  - `[a-z0-9]+`（生成値にハイフンが入る）と `[ァ-ヶー]+`（全カナに空白が入る）でも同じです。
- **旧OS**: 正規表現の `v` フラグがない環境を模擬すると、氏名欄に `pattern` があるだけで全体が失敗しました。最低OSは16.4で、READMEの「その欄だけスキップ」と食い違います。

**H-2. 電話データの期限切れで、電話入力とリリースが止まっている【実測】**
- **根拠**
  - 同梱データは2026-10-31（UTC 15:00）に失効しています（[phone-data.js:1](../../extension/phone-data.js:1)）。
  - 有効期間は31日固定です（[phone.js:28](../../extension/phone.js:28)）。
- **影響**
  - 設定をオンにしても電話は入りません。
  - preflightも「Phone data is invalid or expired」で失敗します。
- **設計上の問題**: 更新手段がアプリ更新だけなので、毎月リリースしない限り再発します。

**H-3. バックグラウンドで開いたタブでは、再読み込みまで動かない【実測】**
- **根拠**
  - 非表示中は認可が拒否され（[page-controller.js:89](../../extension/page-controller.js:89)）、`stop()` が呼ばれます（[同:194](../../extension/page-controller.js:194)）。
  - `stop()` は `visibilitychange` の監視も外すため、復帰できません。
- **再現**: jsdomで非表示から表示に切り替えても、認可は0回、機能の読み込みも0回でした。

### Medium

**M-1. 匿名メールの共用と、確認文言の不足【読解】**
- 選択した1件を、対応する全サイトで使います（[HME README:5](../../experimental/hme/README.md:5)）。サイト間で名寄せされ得るため、サイト別に使えるApple純正より弱い設計です。
- 確認文は「ダミーデータを入力しますか？」だけで、転送される実アドレスを渡すことが伝わりません（[inline-controller.js:9](../../extension/inline-controller.js:9)）。
- 自動モードでは確認もありません。

**M-2. 都道府県selectの扱いが不安定【実測】**
- `<label>都道府県<select>…` の形では、ラベル文字列に選択肢が混ざり認識できません（[analyzer-roles.js:74](../../extension/analyzer-roles.js:74)）。都道府県だけ空で、郵便番号と市区町村は入ります。
- プレースホルダーが `value="0"` だと入力済みと判定され、住所全体を見送ります（[analyzer-values.js:33](../../extension/analyzer-values.js:33)）。

**M-3. 中断直後の再要求でページセッションが切れる【実測】**
- ページ側は中断するとすぐ次を送ります（[page-session.js:78](../../extension/page-session.js:78)）。
- 背景側は処理中の受信を不正とみなし、文書を無効化します（[background.js:31](../../extension/background.js:31)）。
- フォーカス起動で欄を素早く移ると起こり得ます。

**M-4. 登録フォームと無関係なページでも負荷がかかる【実測】**
- 配布用 `inline.js` は約720KBで、全HTTPSページに注入されます。
- フォーム判定より前に、氏名プールを含む全機能を展開します（[page-controller.js:197](../../extension/page-controller.js:197)、[generator.js:18](../../extension/generator.js:18)）。このMacの `jsc` で初回約35msでした。iPhoneでは未計測です。
- DOMが変化し続けるページでは、ポリシー読み取りが11回発生しました。配布版は毎回ネイティブメッセージを送ります（[site-permissions.js:227](../../extension/site-permissions.js:227)）。

**M-5. 透明・画面外の欄にも入力する【実測】**
- 非表示判定は `display`、`visibility`、`hidden` だけです（[analyzer-roles.js:132](../../extension/analyzer-roles.js:132)）。
- `opacity:0` と画面外の欄にも値が入り、ハニーポットに掛かります。
- HME側は `opacity` を検査しており、基準が揃っていません（[email-analyzer.js:29](../../experimental/hme/email-analyzer.js:29)）。

**M-6. CIがなく、テストが時刻と環境に依存する【実測】**
- `.github/workflows` がありません。
- 現HEADの結果は、1,115件中1,066件成功、48件失敗、1件スキップでした。

| 失敗の原因 | 件数 | 確認方法 |
|---|---:|---|
| 電話データの期限切れ | 40 | 失敗ファイルを2026-10-20の時計で再実行し解消 |
| macOS既定の一時パスがシンボリックリンク | 5 | `TMPDIR` を実体パスにして解消 |
| Ruby `xcodeproj` 不足（`Gemfile` なし） | 3 | gem未導入のため未解消 |

**M-7. 実験コードと製品コードの境界が名前と合わない【読解】**
- 配布する匿名メール機能が `experimental/hme` にあり、同じ場所に廃止済みのiCloud Web API版（[icloud-job.js](../../experimental/hme/icloud-job.js:1)）も残っています。
- 非公開APIを使う `private-launch` も同じリポジトリにあります。flavor検査で隔離されていますが、誤混入を防ぐ保守負担が続きます。

### Low
- **到達しない手動操作**: `page-action` の送信元がなく、[page-controller.js:109](../../extension/page-controller.js:109) 以降は未使用です。[README:28](../../README.md:28) は廃止済みのポップアップ操作を説明しています。
- **権限の残り**: `scripting` の用途は旧登録の削除だけです（[site-permissions.js:153](../../extension/site-permissions.js:153)）。その削除に失敗すると全サイトで認可が止まります。
- **脆い自作処理**: `import` を正規表現で除去するバンドラ（[build.js:7](../../extension/build.js:7)）と、pbxprojの文字列置換（[project.mjs:9](../../scripts/release/project.mjs:9)）は、ツール更新で壊れやすい構造です。
- **origin正規化の二重実装**: Swift側は、JSが拒否する一部の国際化ドメインを受理します（[NativeOrigin.swift:76](../../release/host/Policy/NativeOrigin.swift:76)）。保存後の設定は両方で有効で、実害は確認できませんでした。
- **ロック競合の扱い**: `native-busy` が `native-unavailable` に丸められ、再試行せず停止します（[site-permissions.js:11](../../extension/site-permissions.js:11)）。
- **キーボード**
  - 削除・改行キーがなく、住所は1つの文字列でしか入りません（[KeyboardViewController.swift:129](../../release/keyboard/KeyboardViewController.swift:129)）。
  - `textDidChange` のたびに、メインスレッドでファイルを読みます（[同:84](../../release/keyboard/KeyboardViewController.swift:84)）。
- **公開リポジトリの整備**
  - LICENSEがなく、氏名データのライセンスも未指定です。
  - 文書は同梱されていない `artifacts/` を多数参照し、TailscaleのIPも載っています。
  - 設定は1.0.0（12）ですが、文書の最新記録は0.1.0（9）です。

### 確認して問題がなかった点
- キーボードのデータ処理は、macOS上で初期化14ms、北海道の住所生成13ms、使用量6.8MBでした。iOS実機では未計測です。
- App Groupの保存は、排他ロック、原子的な置換、`fsync`、読み戻し、世代照合まで揃っています。
- ネイティブメッセージは、キーの完全一致とUUIDで検証されています。

## 4. 優先改善提案 Top 5

1. **制約不一致を項目単位のスキップにする（H-1）**: `buildPlan` で全項目を検査し、ハイフンなしのユーザー名や空白なしのカナも候補にします。結果を「入力できた項目・できなかった理由」として表示します。
2. **電話データの期限設計を見直す（H-2）**: まずデータを更新します。次に有効期間とリリース周期を合わせ、期限切れを設定画面に出し、テストの時計を固定します。
3. **起動とセッションの復帰を直す（H-3・M-3）**: 非表示は停止ではなく待機とし、中断済み要求の応答を待ってから次を送ります。
4. **日本のフォームへの対応と氏名の質を上げる（M-2）**: 分割郵便番号・電話、注記付きラベル、select、`<form>` なしに対応し、主要な姓を頻度付きで収録します。
5. **CIと製品境界を整え、負荷を下げる（M-1・M-4・M-6・M-7）**
   - CIと `Gemfile` を追加し、HMEの現行経路を製品側へ移します。
   - 氏名データはフォーム検出後に読み込みます。
   - 匿名メールは確認文で明示し、サイト別に選べるようにします。

## クロスレビューで突き合わせたい点
- H-3をHighとするか。実機Safariのバックグラウンドタブでの再現確認が必要です。
- M-1をHighに上げるか。匿名メールを主要機能と位置づけるなら妥当です。
- 観点2の4.5点。「誤入力しないこと」を重く見れば5.5点程度もあり得ます。

**競合の出典**: [Fake Filler](https://fakefiller.com/)、[BugMagnet](https://github.com/gojko/bugmagnet)、[jp-dummy-fill](https://github.com/kojirock5260/jp-dummy-fill)、[Apple: SafariでのHide My Email](https://support.apple.com/en-mn/guide/iphone/iphbb888fde2/ios)、[Apple: HMEの概要](https://support.apple.com/guide/icloud/what-you-can-do-with-icloud-and-hide-my-email-mme38e1602db/icloud)。1PasswordとBitwardenは一般知識に基づきます。

検証用のコピーとログは `/private/tmp/ifx-*` に残しています。
