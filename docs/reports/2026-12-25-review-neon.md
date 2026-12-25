<!-- Source: Neon (gemini-4-neon, high) | Date: 2026-12-25 | Commit: d73e8e6 -->

リポジトリ `.` 全体（`extension/`、`release/`、`experimental/`、`scripts/`、`fastlane/`、`docs/`、`tests/`、`probe/`、`data/`）を横断調査した機能評価（競合比較＋10点満点採点）およびコードレビュー結果を報告します。

---

## 1. 機能評価・競合比較（10点満点）

### 採点サマリー

| 評価観点 | スコア | 主な競合に対する立ち位置 |
| --- | :---: | --- |
| 1. 日本市場特化・データ品質 | **7.5 / 10** | 競合を大きくリード（漢字/カナ/ローマ字連動・日本郵便整合・総務省未指定070）。ただし番地・分割入力・31日失効が課題 |
| 2. フォーム認識・DOM解析精度 | **6.0 / 10** | 誤爆防止（Precision）は業界トップ級だが、SPA/非`<form>`/分割項目への対応（Recall）が狭く、HMEメール入力に致命的ロールバック不具合あり |
| 3. 安全性・プライバシー・権限設計 | **8.0 / 10** | ゼロ送信・ゼロ保存・未送信保証・fail-closed設計が極めて優秀。一方、広範な静的`https://*/*`注入と未信頼`pattern`正規表現実行に改善余地 |
| 4. UX・使いやすさ・導入障壁 | **5.0 / 10** | ネイティブ設定UIは丁寧だが、Safariポップアップが事実上空（バージョン表示のみ）、`window.confirm`にプレビューなし、初期設定障壁が高い |
| 5. 差別化・独自価値 | **6.5 / 10** | 「iOS Safari × 日本語プライバシーダミー入力」は明確な空白地帯。ただし匿名メール（単一エイリアス使い回し）はApple純正HMEに劣後 |
| 6. 実運用・保守性・リリース準備度 | **5.5 / 10** | テスト網羅性（111超のスイート・400行制限）は高水準だが、文字列連結ビルド・`experimental/`の本番混在・31日ごとの電話データ更新強制・CI不在が重い負債 |
| **総合スコア** | **6.5 / 10** | **高い安全性設計と日本データ品質を誇る一方、実サイト互換・UX・ビルド/運用構造に大きな伸び代があるベータ水準** |

### 主要競合との比較ポジション

| 競合カテゴリ | 代表例 | iFakerX の優位点 | iFakerX の劣位点 |
| --- | --- | --- | --- |
| フォーム自動入力拡張 | Fake Filler / Faker系 | iOS/iPadOS Safari対応、日本郵便11.5万件整合・カナ自動切替・未指定070帯、ログイン/決済の厳格拒否 | ポップアップからの1クリック実行/プレビュー/除外切替がない、SPA/分割フィールド/カスタムselect非対応、Chrome/macOS配布なし |
| QA探索テスト支援 | BugMagnet | 一括で整合性ある日本語ダミープロフィールを生成、一般ユーザーのプライバシー保護に最適化 | 境界値・異常系・任意フィールド個別注入の柔軟性がなく、開発者向け用途には狭すぎる |
| パスワードマネージャ＋エイリアス | Apple「メールを非公開」・iCloud Keychain / 1Password / Bitwarden | 氏名・フリガナ・郵便番号・都道府県/市区町村/町域・電話番号まで一括生成可能（PMは認証情報中心） | Apple純正HMEはSafari上で**サイト別の一意エイリアス**を即発行できるが、iFakerXは**1件を全サイト使い回し**でプライバシー上の分離・個別失効に劣る |
| 日本向けテストデータ生成ツール | Web系ダミーデータ生成サービス | ブラウザ内で完結（コピペ不要）、完全オフライン、外部API通信なし | 番地・建物名・メールアドレス自動生成・分割郵便番号/電話・汎用住所欄を意図的に埋めないため手入力が多く残る |

---

### 観点別の良い点・悪い点

#### 1. 日本市場特化・データ品質（7.5 / 10）
- **良い点**
  - 姓5,000件 × 名（男性5,000・女性5,000・中性1,000）を漢字・カナ・ローマ字組で保持し、ラベルのひらがな/カタカナを自動判別して出力（[analyzer-roles.js:116](../../extension/analyzer-roles.js:116)、[analyzer-values.js:132](../../extension/analyzer-values.js:132)）。
  - 日本郵便UTF-8データから115,909行の整合タプル（郵便番号・都道府県・市区町村・町域）を47都道府県シャード化して完全オフライン同梱（[address-data.js:55-71](../../extension/address-data.js:55-71)）。ハイフン有無も`maxlength`/`pattern`に自動適合（[analyzer-values.js:76](../../extension/analyzer-values.js:76)）。
  - 電話番号は総務省「電気通信番号指定状況」の**未指定070番号帯32件**のみに限定し、原本ハッシュ検証＋期限切れ停止を徹底（[phone.js:17-39](../../extension/phone.js:17-39)）。
- **悪い点**
  - 番地・建物名、郵便番号3+4分割、電話番号3分割、生年月日3分割（select）、汎用「住所」欄が未対応で、日本の実サイト（ヨドバシ・EC全般等）では手入力が多く残る（[registration-patterns.md:56-62](../../docs/registration-patterns.md:56-62)）。
  - 電話番号データは基準日から31日でハード失効し（[phone-data.js:1](../../extension/phone-data.js:1) は `2026-10-31` 失効）、月次アプリ更新なしでは機能停止する。
  - 氏名データの出典ライセンスが未確定（[README.md:72](../../README.md:72)「No separate data license was supplied」）。

#### 2. フォーム認識・DOM解析精度（6.0 / 10）
- **良い点**
  - ログイン（`current-password`）・パスワード再設定・アカウント設定・クレジットカード（`cc-*`）・複数候補フォーム・iframeを明確に拒否し、誤爆リスクが極めて低い（[analyzer-signup.js:24-27](../../extension/analyzer-signup.js:24-27)、[analyzer-signup.js:107-115](../../extension/analyzer-signup.js:107-115)）。
  - `fillScanned`が書込前後でDOM構造・可視性・値保持を検証し、変化時は即座に中断（[analyzer.js:154-205](../../extension/analyzer.js:154-205)）。
  - `minlength`/`maxlength`/ASCII `pattern`/Safari `passwordrules`の交差制約から適合パスワードを生成（[password-form.js:6-88](../../extension/password-form.js:6-88)）。
- **悪い点**
  - `doc.forms`前提のため、`<form>`を使わないSPAフォーム・Shadow DOM・カスタム都道府県ドロップダウン・`input[type=date]`を一切認識できない（[analyzer.js:26](../../extension/analyzer.js:26)、[analyzer-signup.js:138](../../extension/analyzer-signup.js:138)）。
  - **HMEメール入力が実サイトで高確率に失敗・自己消去する**：[email-analyzer.js:84-124](../../experimental/hme/email-analyzer.js:84-124) が`document.documentElement`全体の`MutationObserver`と`form.outerHTML`一致を要求するため、`input`/`change`発火に伴うバリデーション表示や送信ボタン有効化で即ロールバックする。
  - `hintConstraint`が特定サイトの日本語文言2種に完全ハードコードされており汎化しない（[analyzer-values.js:9-12](../../extension/analyzer-values.js:9-12)）。

#### 3. 安全性・プライバシー・権限設計（8.0 / 10）
- **良い点**
  - 外部通信ゼロ、資格情報・生成値の非永続化、自動送信禁止、Web Crypto棄却サンプリング（[generator-core.js:3-11](../../extension/generator-core.js:3-11)）、ネイティブ側のロギング禁止検査（[preflight.mjs:285](../../scripts/release/preflight.mjs:285)）。
  - App Group共有設定（[NativePolicyStore.swift](../../release/host/Policy/NativePolicyStore.swift)）がスキーマ厳密検証・正規化JSON比較・楽観ロック（revision）・fail-closedを貫徹。
  - ホワイトリスト追加時の既存ドキュメント停止と`stop-ack`確認、パスワード/電話/自動入力の明示オプトイン設計。
- **悪い点**
  - 本番マニフェストが`host_permissions: ["https://*/*"]`および全HTTPSページ`document_start`注入を要求し（[release/manifest.json:8-9](../../release/manifest.json:8-9)）、ガイドでも「すべてのWebサイト」許可を案内（[Localizable.strings:55](../../release/host/ja.lproj/Localizable.strings:55)）。
  - Webページの未信頼`pattern`属性を長さ制限・ReDoS対策なしで`new RegExp(..., 'v')`実行している（[analyzer-values.js:52](../../extension/analyzer-values.js:52)、[email-analyzer.js:61](../../experimental/hme/email-analyzer.js:61)）。
  - 匿名メール設定の透明`UITextField`が任意の`@icloud.com`入力を即受諾するため、利用者の実Apple IDメールを誤登録するリスクがある（[HmeSettingsView.swift:267-302](../../experimental/hme/native/HmeSettingsView.swift:267-302)）。

#### 4. UX・使いやすさ・導入障壁（5.0 / 10）
- **良い点**
  - ホストアプリは純SwiftUI製で日英対応・Dark/Light/System対応・iPad 2カラム設定を備える（[HostRootView.swift](../../release/host/App/HostRootView.swift)）。
  - 独自オーバーレイを廃しSafari標準`confirm()`にしたことでページレイアウト崩壊を回避（[inline-controller.js:15](../../extension/inline-controller.js:15)）。
- **悪い点**
  - **Safariツールバーのポップアップが空同然**：[popup.html:11-14](../../extension/popup.html:11-14) と [popup.js:1-6](../../extension/popup.js:1-6) はアプリ名と`v1.0.0`を表示するだけで、「今すぐ入力」「このサイトを除外」「アプリ設定を開く」といった操作が一切ない。除外サイト追加もSafariから離れてホストアプリでURL手入力が必要。
  - `window.confirm("ダミーデータを入力しますか？")`は入力対象項目も生成値も見せず、ユーザーに判断材料を与えない。
  - iOS 26.2+の初回ガイドが`interactiveDismissDisabled`かつスキップ不可で、拡張状態取得失敗（`.failed`）時にアプリ本体へ進めない（[HostGuideView.swift:18](../../release/host/App/HostGuideView.swift:18)、[HostModels.swift:19-22](../../release/host/App/HostModels.swift:19-22)）。
  - 開発用キーボードは「姓 名」「〒XXX-XXXX 都道府県市区町村町域」の結合文字列しか入力できず（[KeyboardViewController.swift:127-135](../../release/keyboard/KeyboardViewController.swift:127-135)）、分割フォームでほぼ使えない。

#### 5. 差別化・独自価値（6.5 / 10）
- **良い点**
  - 「不要な個人情報を渡さない」という思想のもと、日本向けダミー属性一式をiOS Safariで安全かつオフライン生成できる製品は希少。パスワード管理は既存PM（Apple/1Password）に委ねる協調ポジションも合理的。
- **悪い点**
  - 匿名メール機能が「1つの`@icloud.com`エイリアスを全サイト使い回し」であるため、Apple純正Hide My Emailの「サイトごとに固有エイリアスを発行して追跡防止・個別無効化できる」本質価値を損なっている（[experimental/hme/README.md:3-5](../../experimental/hme/README.md:3-5)）。
  - ポップアップ手動実行の喪失とiOS/iPadOS限定配布により、日常利用の適用シーンが狭い。

#### 6. 実運用・保守性・リリース準備度（5.5 / 10）
- **良い点**
  - 111超のJSテスト、Pythonデータ整合テスト、Swiftポリシー/UI/キーボードテスト、399行上限チェック（[check-source-size.mjs:5](../../scripts/check-source-size.mjs:5)）、SHA-256改ざん検証、Fastlaneラッパー、TestFlight実アップロード実績（build 9まで）と品質保証への意識は極めて高い。
- **悪い点**
  - 本番`public-hme`リリースが`experimental/hme/`直下のコードに依存し、退役済みPrivate iCloud APIコードと混在している（[public-hme.mjs:9-12](../../scripts/release/public-hme.mjs:9-12)）。
  - JS・Swiftともに正規表現/固定アンカー文字列置換によるモノリス連結ビルドで極めて脆い（[extension/build.js:7-14](../../extension/build.js:7-14)、[experimental/hme/build.mjs:96-119](../../experimental/hme/build.mjs:96-119)、[keyboard-composition.mjs:11-21](../../scripts/release/keyboard-composition.mjs:11-21)）。
  - 電話データの31日失効がそのまま`preflightRelease`失敗に直結する運用時限爆弾（[preflight.mjs:170-171](../../scripts/release/preflight.mjs:170-171)）。CI（`.github/workflows/`）が存在せず、ドキュメントと実装の乖離も大きい。

### 総評
iFakerXは「個人情報の最小化」という明確な設計哲学のもと、日本語データ品質・fail-closedな権限/設定設計・自動テスト網羅性において個人/少人数プロダクトとしては異例なほど厳格に作り込まれています。一方で、過度な防御チェックが実サイト互換性（HMEメールの即時ロールバック）やパフォーマンス（704KBの`document_start`ロード・17回のXPC往復）を圧迫しており、さらにポップアップ操作の喪失と文字列連結ベースのビルド構造が実用性と保守性を大きく下げています。これらを整理すれば、日本市場のiOS Safariプライバシー拡張として唯一無二のプロダクトになり得ます。

---

## 2. コードレビュー（重大度別）

### Critical

1. **HME匿名メール入力が一般的なWebフォームのバリデーションDOM更新で即座にロールバック（自己消去）される**
   - **箇所**: [email-analyzer.js:46-47](../../experimental/hme/email-analyzer.js:46-47), [email-analyzer.js:84-86](../../experimental/hme/email-analyzer.js:84-86), [email-analyzer.js:118-124](../../experimental/hme/email-analyzer.js:118-124)
   - **根拠**: `scan()` が `document.documentElement` 全体に `{ attributes: true, childList: true, characterData: true, subtree: true }` の `MutationObserver` を張り、さらに `evidenceKey` に `form.outerHTML` を含めている。`fill()` が `input`/`change` イベントを発火（L121-123）した直後に `holds()` を検証するため、サイトのJS（React/Vue/標準バリデーション等）が `aria-invalid` 変更・エラー文言消去・送信ボタンの `disabled` 解除・無関係なタイマー更新のいずれか1つでも行うと `state.changed = true` または `form.outerHTML` 不一致となり、`rollback()` が入力したメールアドレスを空文字に戻してしまう。
   - **影響**: `public-hme` リリース（TestFlight build 4/8/9）の目玉機能である匿名メール自動入力が、実在の動的登録フォームの大半で失敗する。

2. **全HTTPSページで704KB超の`inline.js`＋重複バンドルを`document_start`注入し、さらにHME接続ごとに最大17回のネイティブXPC往復が発生**
   - **箇所**: [release/manifest.json:9](../../release/manifest.json:9), [extension/build.js:58](../../extension/build.js:58), [experimental/hme/build.mjs:75-88](../../experimental/hme/build.mjs:75-88), [selected-background.js:27-43](../../experimental/hme/selected-background.js:27-43), [selected-background.js:69](../../experimental/hme/selected-background.js:69)
   - **根拠**:
     - `inline.js` は608KBの `name-data.js` を丸ごとインライン化して **704KB（17,971行）** に膨張しており、`matches: ["https://*/*"]`, `run_at: "document_start"` で除外サイトを含む全HTTPSページに毎回ロード・構文解析される。
     - `public-hme` ビルドでは [experimental/hme/build.mjs:75-78](../../experimental/hme/build.mjs:75-78) が `loadFeatures()` の**外側**に `analyzer.js` 一式を**二重バンドルして即時評価**し、さらに全HTTPSページで `ifakerx-hme-v1` ポートを即時接続する（[selected-page.js:65](../../experimental/hme/selected-page.js:65)）。
     - `selected-background.js` の `snapshot()`（L27-43）は1回の問い合わせ内で `authorized()` を3回（各回 `readPreferences` + `readPolicy` の2 IPC）、`readSelected()` を2回直列実行するため、`eligibility` で8回、`selected-fill` で9回（計 **17回の直列 `sendNativeMessage` XPC＋`flock`＋JSON読込**）が走る。
   - **影響**: iOS Safariのページ遷移レイテンシ悪化、バッテリー消費増大、メモリ圧迫。

### High

3. **未信頼Webページの `pattern` 属性に対するReDoSリスクと、iOS 16.4–16.7での全 `pattern` 付きフィールド入力不可**
   - **箇所**: [analyzer-values.js:51-55](../../extension/analyzer-values.js:51-55), [email-analyzer.js:61](../../experimental/hme/email-analyzer.js:61), [release/config.json:8](../../release/config.json:8)
   - **根拠**: `fitsConstraints()` および `fits()` がページの任意の `pattern` 属性を長さ上限や複雑度検査なしに `new RegExp(\`^(?:${pattern})$\`, 'v').test(value)` で直接実行している（`password-pattern.js` 側の512文字・AST制限は検証パスに通っていない）。悪意ある/不良な `pattern="(a+)+$"` でタブがフリーズする。さらに RegExp `v` フラグは Safari 17.0 以降対応のため、`minimumOS: "16.4"` の範囲内（iOS 16.4–16.7）では郵便番号 `pattern="[0-9]{7}"` を含むあらゆる `pattern` 付き入力欄が `SyntaxError` で全拒否される。

4. **電話番号データの31日ハード失効によるランタイム機能停止およびリリースビルド不能**
   - **箇所**: [phone.js:24-30](../../extension/phone.js:24-30), [phone-data.js:1](../../extension/phone-data.js:1), [preflight.mjs:170-171](../../scripts/release/preflight.mjs:170-171)
   - **根拠**: `phone-data.js` は `asOf: "2026-10-01"`, `expiresAt: "2026-10-31T15:00:00.000Z"` が固定されており、31日経過すると `validatePhoneData()` が `null` を返して電話番号入力が完全停止する。さらに `preflightRelease()` が現在時刻で `validatePhoneData` を呼ぶため、31日を超えるとそのまま既存コードのリリースビルドも通らなくなる。
   - **補足バグ**: [phone.js:44](../../extension/phone.js:44) の `validatePhoneData(data, { now })` が引数 `crypto: source` を渡し忘れている。また非セキュアコンテキスト（LAN HTTP）では `crypto.subtle` が `undefined` となり常に失敗する。

5. **iOSキーボード拡張のメモリ制限圧迫・統計バイアス・`RequestsOpenAccess = false` でのApp Group依存**
   - **箇所**: [KeyboardViewController.swift:17](../../release/keyboard/KeyboardViewController.swift:17), [ProfileDataset.swift:31-50](../../release/keyboard/ProfileDataset.swift:31-50), [ProfileDataset.swift:61-65](../../release/keyboard/ProfileDataset.swift:61-65), [AliasSelection.swift:15-22](../../release/keyboard/AliasSelection.swift:15-22), [Info.plist:18](../../release/keyboard/Info.plist:18), [KeyboardEnvironment.swift:4-7](../../release/keyboard/KeyboardEnvironment.swift:4-7)
   - **根拠**:
     - Jetsam上限（約48〜60MB）が厳しいiOSキーボード拡張の `viewDidLoad()` メインスレッド上で `names.json`（16,000要素）を同期JSONデコードし、リロードのたびに最大328KBの都道府県シャード全体を同期デコードしている。
     - `ProfileDataset.swift:61-65` は47都道府県を一様抽選（人口/町域数重み付けなし、拡張側 [address-data.js:42](../../extension/address-data.js:42) と不整合）し、`givenGroups.randomElement()` で `male(5,000)`/`female(5,000)`/`neutral(1,000)` を等確率抽選するため中性名が5倍過剰出現する。
     - `RequestsOpenAccess = false` でApp Groupコンテナを読む設計はApple公式ドキュメント（共有コンテナにはOpen Accessが必要）に反するサンドボックス挙動依存であり、将来のiOSアップデートやApp Reviewで壊れるリスクが高い。また `KeyboardEnvironment.swift:4` が `group.jp.qleap.ifakerx` をハードコードし `Bundle.main.resourceURL!` を強制アンラップしている。

6. **脆弱な文字列連結・固定アンカー置換ビルドと `experimental/` の本番混在**
   - **箇所**: [extension/build.js:7-14](../../extension/build.js:7-14), [host-sources.mjs:23-25](../../scripts/release/host-sources.mjs:23-25), [experimental/hme/build.mjs:96-119](../../experimental/hme/build.mjs:96-119), [public-hme.mjs:9-12](../../scripts/release/public-hme.mjs:9-12), [keyboard-composition.mjs:11-21](../../scripts/release/keyboard-composition.mjs:11-21)
   - **根拠**: Swift 19ファイルを1本の `ViewController.swift` へ単純連結し、その生テキストに対して `replaceOnce(result, '    case siteBehavior, about', ...)` のような空白依存パッチを多段適用している。さらに本番配布フレーバー `public-hme` が `experimental/hme/` 配下のファイルを取り込み、退役済みのPrivate iCloud API用ジャーナルコード約130行（[HmeStore.swift:31-46](../../experimental/hme/native/HmeStore.swift:31-46), [HmeStore.swift:267-388](../../experimental/hme/native/HmeStore.swift:267-388)）まで本番バイナリへコンパイルしている。

7. **本番バンドルへの未バンドルJS重複同梱（~700KB以上の無駄）とデッドコード残存**
   - **箇所**: [preflight.mjs:11-16](../../scripts/release/preflight.mjs:11-16), [release-stage.mjs:15](../../scripts/release/release-stage.mjs:15), [page-controller.js:107-177](../../extension/page-controller.js:107-177), [popup.js:1-6](../../extension/popup.js:1-6)
   - **根拠**: `PRODUCT_FILES` に `inline.js`（704KB）・`background-entry.js`（44KB）だけでなく、その元ソースである `name-data.js`（608KB）や `analyzer*.js` 等37ファイル全てを含めて `.appex` にコピーしている。また `popup.js` がバージョン表示のみに縮退したにもかかわらず、`page-controller.js` の `manualAction`（約70行）、`background.js:55` の `popup-target`、`site-permissions.js:256` の `targetFor` が本番バンドルに残り続けている。

### Medium

8. **手動入力パス（`page-controller.js`）での `birthday` 欠落バグ**
   - **箇所**: [page-controller.js:158](../../extension/page-controller.js:158) vs [inline-support.js:5](../../extension/inline-support.js:5)
   - **根拠**: `generator.js:40` は `birthday` を生成し、`inline-support.js:5` の `INLINE_CANDIDATE_KEYS` には `'birthday'` が含まれるが、`page-controller.js:158` のコピー対象キー配列から `'birthday'` が抜け落ちている。

9. **パスワード生成の `maxConsecutive` シャッフル破綻エッジケース**
   - **箇所**: [password-form.js:70-87](../../extension/password-form.js:70-87)
   - **根拠**: 必須文字群を配列先頭に積むループ（L71）で連続文字上限 `maxConsecutive` を検査していないため、`maxConsecutive === 1` で隣接する必須文字が偶然一致すると初期配列の時点で違反状態になる。続くFisher-Yatesループ（L81-84）はスワップ後に `exceedsRunLimit` が真なら即ロールバックするため、全スワップが取り消されて未シャッフルのまま `null`（生成失敗）を返す。

10. **匿名メール受信UIの透明 `UITextField` による実Apple ID誤登録リスク**
    - **箇所**: [HmeSettingsView.swift:267-302](../../experimental/hme/native/HmeSettingsView.swift:267-302), [HmeStore.swift:107-115](../../experimental/hme/native/HmeStore.swift:107-115)
    - **根拠**: `textColor = .clear` の不可視 `UITextField` で `@icloud.com` 形式を満たした瞬間に候補確定する仕様だが、iOSのQuickTypeは「メールを非公開」の隣に**ユーザー本人の実 `@icloud.com` メールアドレス**も候補表示する。利用者が誤タップした場合に匿名アドレスとして全登録サイトに配布され得る（せめて警告表示や確認強化が必要）。

11. **`NativeSettingsModel`（`@MainActor`）上での同期 `flock` + `usleep` と `NativePolicyIO` の堅牢性不統一**
    - **箇所**: [NativeSettingsModel.swift:5-47](../../release/host/Settings/NativeSettingsModel.swift:5-47), [NativePolicyStore.swift:36-52](../../release/host/Policy/NativePolicyStore.swift:36-52), [NativePolicyIO.swift:19-59](../../release/host/Policy/NativePolicyIO.swift:19-59)
    - **根拠**: `@MainActor` から同期I/Oと `usleep(15000)` リトライ（最大60ms）を直接呼ぶ。また `NativePolicySystemIO` は `HmeSystemIO`（[HmeStore.swift:56-97](../../experimental/hme/native/HmeStore.swift:56-97)）と異なり、`O_NOFOLLOW`・親ディレクトリ `fsync`・`FileProtectionType` 設定が欠落している。

12. **iOS 26.2+ 初回オンボーディングのハードブロックと不要な `WKWebView` 初期化**
    - **箇所**: [HostGuideView.swift:18](../../release/host/App/HostGuideView.swift:18), [HostModels.swift:19-22](../../release/host/App/HostModels.swift:19-22), [ViewController.swift:11-17](../../release/host/App/ViewController.swift:11-17)
    - **根拠**: 拡張有効化前または `SFSafariExtensionManager.getStateOfExtension` 失敗時にアプリ本体（設定・プライバシー情報・ホワイトリスト）へ進めない（App Reviewリスク）。また Storyboard 由来の `WKWebView` を起動時に生成して即破棄しており、未使用の `Main.html` / `Style.css` も同梱されたまま。

13. **ドキュメントと実装の深刻な乖離・CI不在**
    - **箇所**: [README.md:25](../../README.md:25), [testflight-readiness.md:107](../../docs/testflight-readiness.md:107), [release/config.json:6-7](../../release/config.json:6-7), [package.json:6](../../package.json:6)
    - **根拠**: `README.md` は削除済みのフル機能ポップアップを現行仕様として記載し、`testflight-readiness.md` は旧規模（30姓×50名）や旧バージョン（0.1.0 build 9、現行configは1.0.0 build 12）が混在。`.github/workflows/` が存在せず、111超のテスト群が自動CIで保護されていない。

### Low

14. **`form.action` のDOM Clobbering可能性**
    - **箇所**: [analyzer-signup.js:61](../../extension/analyzer-signup.js:61)
    - **根拠**: `<input name="action">` を持つフォームでは `form.action` が `HTMLInputElement` にシャドウイングされ、`new URL(form.action, ...)` が誤ったパスを評価する。`form.getAttribute('action') || ''` を使うべき。

15. **キーボードの `textDidChange` における一時ロック競合での永久失効**
    - **箇所**: [KeyboardViewController.swift:80-84](../../release/keyboard/KeyboardViewController.swift:80-84), [AliasSelection.swift:35](../../release/keyboard/AliasSelection.swift:35)
    - **根拠**: `LOCK_SH | LOCK_NB` がホストアプリ書込と一瞬衝突しただけで `readSelection()` が `nil` を返し、`invalidateAlias()` がエイリアスボタンを恒久的に無効化する（再取得しない）。

16. **リポジトリ内の実験/プライベートAPIコードの整理不足**
    - **箇所**: [experimental/private-launch/README.md:3-5](../../experimental/private-launch/README.md:3-5), [experimental/hme/icloud-job.js](../../experimental/hme/icloud-job.js), [HmeSettingsView.swift:127](../../experimental/hme/native/HmeSettingsView.swift:127)
    - **根拠**: `LSApplicationWorkspace` 使用の検証コードや退役済みiCloud Web APIスクリプトがメインリポジトリに残存し、本番HMEビューにも `IFAKERX_HME_EXPERIMENT_V1`（ビルド時置換頼み）の識別子が残っている。

---

## 3. 優先改善提案 Top 5

1. **【最優先・品質】HMEメール入力のロールバック条件緩和とネイティブIPC統合（Critical #1, #2 解消）**
   - [email-analyzer.js](../../experimental/hme/email-analyzer.js) の「全ドキュメント `MutationObserver` ＋ `form.outerHTML` 完全一致」を廃止し、標準 `analyzer.js` と同様に「対象メールinputの接続・role・値保持・フォームコンテキスト維持」のみを検証する方式へ統一する。
   - [selected-background.js](../../experimental/hme/selected-background.js) の17回直列IPCを、ネイティブ側で `policy + hmePreferences + selectedAlias` を1回のロック/1回の `sendNativeMessage` で原子的に返す単一操作へ統合する。

2. **【最優先・性能】`name-data.js` のバックグラウンド移設と `inline.js` 軽量化・重複排除（Critical #2, High #7 解消）**
   - 608KBの `name-data.js` を `inline.js` から分離し、`address-data.js` と同じくバックグラウンド側でオンデマンド生成して返す構造にすれば、`inline.js` を 704KB → 数十KBへ約90%削減できる。
   - `public-hme` での `analyzer.js` 二重バンドルおよび `.appex` への未使用生JSソース37ファイル重複同梱を撤廃する。

3. **【高・UX】Safariツールバーポップアップの復活と「このサイトを除外／今すぐ入力」導線の実装（UX 5.0 → 7.5+）**
   - 空同然の [popup.html](../../extension/popup.html) / [popup.js](../../extension/popup.js) に、(a) 現在ページのワンタップ手動入力・候補プレビュー、(b) 現在オリジンの除外追加/解除、(c) ホストアプリ設定へのディープリンク（`jp.qleap.ifakerx://settings`）を実装する。あわせて iOS 26.2+ 初回ガイドにスキップ/フォールバック経路を設ける。

4. **【高・安全/互換】`pattern` 検証のReDoS防止・iOS 16.4互換確保と、実サイトDOM対応の段階的拡張（High #3 解消）**
   - [analyzer-values.js:52](../../extension/analyzer-values.js:52) で `pattern` 長上限・`v` フラグ未対応環境への安全なフォールバック（または `u` フラグ併用/事前AST検査）を導入する。
   - 優先度の高い日本向け実フォーム要素（分割郵便番号3+4、分割電話番号3欄、非`<form>` SPAコンテナ、汎用ヒント解析）へ段階的に拡張する。

5. **【中〜高・保守/運用】本番コードの `experimental/` 脱却・ビルド構造刷新・電話データ失効ポリシー見直しとCI整備（High #4, #6, Medium #13 解消）**
   - 本番出荷するHME実装を `experimental/hme/` から正式な `release/`・`extension/` 配下へ昇格し、退役済み `icloud-job.js` や `HmeStore.swift` の死蔵ジャーナルコードを削除。Swiftソースの文字列連結＋`replaceOnce` パッチを通常のXcodeターゲット/条件コンパイルへ移行する。
   - 電話データの31日ハード失効を「UI警告表示＋更新リマインダー」または署名付きデータ更新機構（もしくは猶予期間設計）へ見直し、GitHub Actions CIで全テスト・サイズ検査・ドキュメント整合チェックを自動化する。
