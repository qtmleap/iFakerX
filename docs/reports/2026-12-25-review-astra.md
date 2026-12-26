<!-- Source: Astra (gpt-6.3-astra, high) | Date: 2026-12-25 | Commit: d73e8e6 -->

# iFakerX 機能評価・コードレビュー

**総合評価：7.0 / 10　｜　技術的な完成度は高いものの、現時点ではリリース要修正**

対象は `d73e8e6`、2026年12月25日時点。リポジトリ全体を読み取り専用で調査しました。

最大の強みは、日本語の登録フォームに特化したデータ生成と、誤入力を抑える保守的なDOM判定です。一方、電話データの期限切れによるリリース停止、入力制約による全項目の入力中止、匿名メールの運用設計に改善余地があります。

## 1. 機能評価

| 評価項目 | 点数 | 良い点 | 悪い点・課題 |
|---|---:|---|---|
| 日本市場特化・データ品質 | **8.5** | 日本語氏名、読み仮名、ローマ字、全国住所の整合性が優秀 | 分割入力、番地、電話データ更新、氏名データの利用条件 |
| フォーム認識・DOM解析精度 | **7.0** | 登録文脈、確認欄、既存値、競合ラベル、DOM変化を考慮 | メール単独、複数ステップ、SPA、分割フィールドに弱い |
| 安全性・プライバシー・権限設計 | **7.5** | ローカル生成、権限再確認、設定異常時の停止、機密値の非永続化 | 広範なHTTPS権限、匿名メールのサイト間共用、DOM情報の一時保持 |
| UX・使いやすさ・導入障壁 | **6.0** | 標準確認ダイアログ、サイト別設定、日本語UI、導入ガイド | 手動再実行、候補確認、失敗理由の表示が不足 |
| 差別化・独自価値 | **8.0** | 日本語ダミーデータとSafari・iCloud+の組み合わせ | エイリアス管理、再現可能なテスト、汎用性で競合に劣る |
| 実運用・保守性・リリース準備度 | **5.0** | 回帰テスト、署名・成果物検査、実機検証記録が充実 | 現在のpreflight失敗、独自ビルド機構、CI不足、文書の陳腐化 |
| **総合（均等平均）** | **7.0** | **日本のSafari利用者向けという明確な価値** | **運用品質と入力失敗時の体験が主要課題** |

### 評価上の前提

- 現行の配布設定は **1.0.0 build 12、iOS 16.4以上**。[config.json](../../release/config.json:6)
- 配布用プロジェクト生成は `--ios-only`。macOS版の配布準備完了は確認できません。[release-stage.mjs](../../scripts/release/release-stage.mjs:55)
- 匿名メールは `public-hme` 指定時のみ搭載。既定の `standard` には含まれません。[SETUP.md](../../fastlane/SETUP.md:20)
- Keyboardは `debug-hme` 開発ビルド限定。AutoFill診断も実験段階です。[release-bundle.mjs](../../scripts/release/release-bundle.mjs:15)

これらの実験機能は、配布済み製品の能力として加点していません。

## 2. 競合比較

競合は公開仕様に基づいて比較しました。同一フォームを使った実機ベンチマークは実施していません。

| 競合 | iFakerXの優位点 | iFakerXの劣位点 |
|---|---|---|
| [Fake Filler](https://fakefiller.com/) | 日本語氏名・住所の整合性、登録フォーム限定の判定 | 一括入力の手軽さ、カスタマイズ、汎用フォーム対応 |
| [Bug Magnet](https://github.com/gojko/bugmagnet) | 複数項目を関連付けた自然なデータ生成 | 境界値・異常値・探索的テスト、任意フィールドへの操作 |
| [FakerFill](https://chromewebstore.google.com/detail/fakerfill-%E2%80%93-form-filler-f/ajepcgeokfoanenjolfjfpfdbcpddooe) | 日本特有の入力規則とSafari向け設計 | 60以上のロケール、シードによる再現、汎用QA用途 |
| [Apple メールを非公開](https://support.apple.com/ja-jp/guide/iphone/iphbb888fde2/27/ios/27) | 氏名・住所・パスワードをまとめて補助 | 転送アドレスの発行、管理、サイトごとの使い分け |
| [iCloudキーチェーン](https://support.apple.com/ja-jp/109016) | 実際の個人情報を使わずにプロフィールを生成 | 認証情報の保存、再入力、同期、パスキー |
| [1Password＋Fastmail](https://support.1password.com/fastmail/) | 日本語プロフィールの生成 | サイトごとのMasked Email発行・保存・受信停止 |
| [Bitwarden](https://bitwarden.com/help/generator/) | 日本語住所と登録文脈の解析 | 複数の転送メールサービス連携、認証情報管理 |
| [DummyHub](https://www.freetoolist.com/tools/japanese-personal-data-generator/)・[LUFT](https://www.luft.co.jp/cgi/dummy-personal-data.php) | Safari上で直接入力できる | 大量生成、CSV・JSON出力、項目指定、データ分布の調整 |

### 特に評価できる点

**① 日本語データの品質**

実データを集計し、姓5,000件、男性名5,000件、女性名5,000件、中性名1,000件、全国47都道府県・115,909住所行を確認しました。

氏名と読みの対応を保ち、郵便番号・都道府県・市区町村・町域も同一レコードから選択しています。

- [generator.js:18–41](../../extension/generator.js:18)
- [address-data.js:57–71](../../extension/address-data.js:57)

**② 登録フォームの意味を考慮した解析**

`autocomplete`、見出し、ページタイトル、登録ボタン、現在のパスワード、決済関連フィールドなどを組み合わせています。誤ってログイン画面や決済画面を操作する可能性を抑える設計です。

- [analyzer-signup.js:86–145](../../extension/analyzer-signup.js:86)
- [analyzer.js:162–217](../../extension/analyzer.js:162)

**③ テストコーパスの出典管理**

107ケースの内訳は、観測由来14件、観測からの派生8件、合成85件です。実在サイトの観測と合成テストを区別している点は優秀です。

ただし、107サイトへの対応実績を意味しません。観測対象は8サイトで、実サイトの認識率・誤入力率は別途測定が必要です。

- [registration-patterns.md:7–22](../../docs/registration-patterns.md:7)
- [registration-corpus.test.js:46–99](../../tests/registration-corpus.test.js:46)

---

## 3. コードレビュー

### Critical

該当なし。今回の読み取りと機能検証の範囲では、Critical相当と断定できる問題は確認していません。

### High

#### H1. 電話番号データの期限切れでリリース工程が停止【再現確認済み】

- [phone-data.js:1](../../extension/phone-data.js:1)
- [phone.js:27–30](../../extension/phone.js:27)
- [preflight.mjs:198–205](../../scripts/release/preflight.mjs:198)

同梱データの基準日は2026年10月1日、有効期限は**2026年11月1日午前0時 JST**です。

読み取り専用のリリース事前検査を実行した結果、

```text
Phone data is invalid or expired
exit code 1
```

実行時の `validatePhoneData()` も `null` を返しました。

期限切れ時に電話入力を停止する仕様は妥当です。ただし、通常のリリース準備まで停止するため、現在のHEADから新規配布に進めません。

さらに、[registration-corpus.test.js:48–49](../../tests/registration-corpus.test.js:48) は時計を有効期間内に固定しています。回帰テストとデータ鮮度検査は独立して運用する必要があります。

**改善案**：公式データの更新、期限接近通知、実時計による定期preflight、更新不能時の電話機能無効化版を正式な配布構成として設計する。

#### H2. ユーザー名の長さ制約でフォーム全体の入力が中止される

- [generator.js:29–41](../../extension/generator.js:29)
- [analyzer-values.js:128–137](../../extension/analyzer-values.js:128)
- [analyzer.js:180–195](../../extension/analyzer.js:180)

ユーザー名はローマ字名＋区切り文字＋6文字で生成されます。通常の氏名・ユーザー名については、`buildPlan()` が長さや `pattern` への適合を確認せず計画に追加します。その後、全項目の書き込み前検査で不適合が見つかると、フォーム全体が `stale` になります。

既定の名前候補11,000件で集計しました。

| ユーザー名の最大長 | 上限を超える候補 | 割合 |
|---|---:|---:|
| 12文字 | 6,527件 | **59.3%** |
| 16文字 | 228件 | 2.1% |

これは該当する長さ制約を持つフォームでの候補不適合率です。実サイト全体の失敗率ではありません。

**改善案**：生成前にユーザー名制約を取得し、適合候補を選択する。適合不能時には該当項目だけをスキップし、DOM変更による `stale` と区別する。

#### H3. 匿名メールの実際の使用範囲と確認表示に差がある

- [experimental/hme/README.md:3–10](../../experimental/hme/README.md:3)
- [inline-controller.js:9–13](../../extension/inline-controller.js:9)
- [selected-page.js:95–101](../../experimental/hme/selected-page.js:95)
- [HmeSettingsView.swift:145–155](../../experimental/hme/native/HmeSettingsView.swift:145)

`public-hme` では選択済みの転送可能なメールアドレス1件を、複数の対応サイトで共通使用します。

設定画面には適用範囲の記載がありますが、通常の入力時の確認は「ダミーデータを入力しますか？」のみです。入力対象に利用者の実際の転送アドレスが含まれることが伝わりにくく、サイト間で同じアドレスが使われる点も匿名性の期待とずれます。

**改善案**：匿名メールを含むことを確認画面に明示し、サイトごとの利用選択・アドレス割り当てを導入する。自動入力モードでも匿名メールの利用範囲を独立して管理する。

### Medium

| ID | 指摘 | コード上の根拠・改善案 |
|---|---|---|
| M1 | **部分入力の結果が利用者に伝わらない** | [analyzer.js:203–215](../../extension/analyzer.js:203) は途中停止時に入力済み項目を返す一方、[inline-controller.js:236–245](../../extension/inline-controller.js:236) は結果を破棄。部分入力は[テストでも明示](../../tests/fixtures/registration-corpus-state.js:61)されている。入力件数・スキップ理由を表示する。 |
| M2 | **実際に入力可能な項目がゼロでも確認が出る** | [analyzer.js:85–104](../../extension/analyzer.js:85) がパスワードを候補に含め、[analyzer-values.js:111–122](../../extension/analyzer-values.js:111) で設定OFFの項目を除外する。確認前に実行可能な計画を確定したい。 |
| M3 | **メール単独の登録フォームに対応できない** | [registration-adapter.js:29–36](../../experimental/hme/registration-adapter.js:29) は通常入力が1件以上成功することを要求。[無印良品型のケース](../../tests/fixtures/registration-semantic-corpus.js:46) は `nothing-to-fill`。メール専用の明示操作が必要。 |
| M4 | **可視性判定の実装差** | [analyzer-roles.js:132–144](../../extension/analyzer-roles.js:132)、[inline-controller.js:248–262](../../extension/inline-controller.js:248)、[email-analyzer.js:23–31](../../experimental/hme/email-analyzer.js:23) で表示状態・矩形・透明度の基準が異なる。通常欄とメール欄で共通の判定仕様を定義する。 |
| M5 | **HMEで文書全体を繰り返し取得・保持する** | [registration-adapter.js:6–9,36–48](../../experimental/hme/registration-adapter.js:6) が文書全体の `outerHTML` と他フォームを含む入力値を保持。[selected-page.js:47–59](../../experimental/hme/selected-page.js:47) の処理終了時に `registration.clear()` がない。不要になった監視と参照を速やかに解放し、保持範囲を縮小する。 |
| M6 | **DOM再解析のコストが高い** | [analyzer-signup.js:34–49](../../extension/analyzer-signup.js:34) はフォームごとに文書内のフォームと見出しを走査。[analyzer.js:176–205](../../extension/analyzer.js:176) は入力ごとに文脈を再評価。大規模フォームの処理時間を計測し、判定の正しさを維持しながら重複処理を減らす。 |
| M7 | **正規表現処理の上限が統一されていない** | [password-pattern.js:13–22](../../extension/password-pattern.js:13) は512文字・16節上限だが、[analyzer-values.js:47–57](../../extension/analyzer-values.js:47) の最終判定は別経路。対応範囲、処理時間、未対応時の挙動を統一する。 |
| M8 | **住所データキャッシュが全件分まで増加する** | [address-data.js:6–12,65–70](../../extension/address-data.js:65) は都道府県別の遅延ロードを採用する一方、通常利用中の退避機構がない。長時間稼働時のメモリを計測し、キャッシュ件数の上限を設ける。 |
| M9 | **Keyboardの同期I/O** | [KeyboardViewController.swift:15–18,84–88,117–121](../../release/keyboard/KeyboardViewController.swift:15) と [ProfileDataset.swift:30–51](../../release/keyboard/ProfileDataset.swift:30) がUI処理中にJSONを読み込む。データ準備を非同期化し、実機で初回表示時間・ピークメモリを測定する。開発版限定。 |
| M10 | **公開機能と実験コードの境界が複雑** | [experimental/hme/build.mjs:64–113](../../experimental/hme/build.mjs:64) はJS・Swiftソースの文字列置換で配布機能を組み込む。[public-hme.mjs:9–26](../../scripts/release/public-hme.mjs:9) も実験ディレクトリに依存。公開HMEを製品モジュールとして分離する。 |
| M11 | **継続的な品質検査の不足** | [package.json:6–15](../../package.json:6) に複数の独立テストがあるが、`.github/workflows/` が存在しない。データ期限、JS、Swift、配布両構成の検証をCI化する。 |

### Low

- **L1. READMEと実装の乖離**  
  [README.md:28–30](../../README.md:28) は候補生成・プレビュー・手動入力を説明していますが、[popup.html:11–15](../../extension/popup.html:11) はアプリ名とバージョンのみです。[popup.test.js:54–64](../../tests/popup.test.js:54) も現在の簡素な仕様を保証しています。既定トリガーの説明も更新が必要です。

- **L2. 手動処理の残存**  
  [page-controller.js:109–179](../../extension/page-controller.js:109) には手動生成・解析・入力経路がありますが、現行ポップアップから操作できません。残す場合は復活条件と互換性方針を明記し、インライン版との生年月日対応差も解消したいところです。

- **L3. テスト数・リリース記録の陳腐化**  
  [registration-patterns.md:24](../../docs/registration-patterns.md:24) は106件、現在の実数は107件です。[testflight-readiness.md:5–10](../../docs/testflight-readiness.md:5) の最新記録は0.1.0 build 9で、現行設定との差があります。

- **L4. 氏名データの利用条件の記録不足**  
  [name-data-research.md:3–9](../../docs/name-data-research.md:3) にユーザー提供・別途ライセンス指定なしと記載されています。配布判断の根拠として、提供元と再配布許諾の記録を整理することを推奨します。

- **L5. SafariとKeyboardの住所抽選分布が異なる**  
  [address-data.js:65–66](../../extension/address-data.js:65) は住所行単位、[ProfileDataset.swift:62–67](../../release/keyboard/ProfileDataset.swift:62) は都道府県単位で抽選します。意図した違いか明文化すると保守しやすくなります。

## 4. アーキテクチャ・実装品質の評価

### 良い設計

| 領域 | 評価 |
|---|---|
| パスワード生成 | [generator-core.js:3–10](../../extension/generator-core.js:3) の乱数生成と、[password-form.js:6–26](../../extension/password-form.js:6) の複数欄の制約統合は丁寧。既定32文字、8〜128文字対応。 |
| App Group | [NativePolicyIO.swift:19–59](../../release/host/Policy/NativePolicyIO.swift:19) は読み込みサイズ制限、限定的なファイル権限、一時ファイルと原子的置換を採用。 |
| ネイティブメッセージング | [NativePolicyBridge.swift:8–35](../../release/host/Policy/NativePolicyBridge.swift:8) は操作名・キー集合・型を検証し、設定取得と移行処理に責務を限定。 |
| サイト権限 | [site-permissions.js:213–246](../../extension/site-permissions.js:213) は設定世代、タブ、URL、Safariの許可状態を再確認。 |
| Keyboard | [keyboard-contract.mjs:46](../../scripts/release/keyboard-contract.mjs:46) でフルアクセスを要求せず、[AliasSelection.swift:15–25](../../release/keyboard/AliasSelection.swift:15) で選択値を再確認。 |
| 配布工程 | [Fastfile:17–49](../../fastlane/Fastfile:17) の工程分離と、[preflight.mjs:221–287](../../scripts/release/preflight.mjs:221) の成果物・プライバシー・リソース検査は充実。 |
| 検証環境 | [probe/server.js:6–17](../../probe/server.js:6) で検証用環境を分離。AutoFill診断や端末検証も別管理している。 |

### パフォーマンスに関する実測値

配布用のスクリプトをメモリ上で生成し、非圧縮サイズを計測しました。

| 対象 | サイズ |
|---|---:|
| 標準版 `inline.js` | 約703 KiB |
| public-hme版 `inline.js` | 約778 KiB |
| 氏名辞書 `name-data.js` | 約607 KiB |
| 全国住所データ | 約4.6 MiB |

標準版では氏名辞書がインラインスクリプトの約86%を占めます。[build.js:37–68](../../extension/build.js:37) は機能初期化を遅延していますが、辞書自体はスクリプトに含まれます。

辞書の遅延取得や、候補生成をバックグラウンド側へ移す構成を検討する価値があります。実際のSafariでのメモリ使用量や起動遅延は未測定です。

## 5. 優先改善提案 Top 5

| 順位 | 改善項目 | 優先度 | 完了条件 |
|---:|---|---|---|
| 1 | 電話データ更新と鮮度監視 | P0 | 両配布構成のpreflight成功、期限接近時の検知 |
| 2 | 制約対応と入力計画の改善 | P0 | ユーザー名制約で他の入力を中止しない。入力可能項目ゼロで確認を出さない |
| 3 | 匿名メールのサイト単位管理 | P1 | 使用対象の明示、サイト別選択、メール単独フォーム対応 |
| 4 | 手動再実行・入力結果の表示 | P1 | 再生成、入力対象確認、部分成功・スキップ理由の表示 |
| 5 | 配布モジュール分離とCI整備 | P1 | 公開HMEの独立、両構成の自動検査、実機性能・回帰結果の継続記録 |

## 6. 今回の検証結果

| 検証項目 | 結果 |
|---|---|
| 氏名・住所・生成・パスワード設定・サイト設定のテスト | **103件合格、失敗0件** |
| ソースサイズ検査 | **合格** |
| 生成済みJSとソースの一致 | **合格** |
| 登録フォームコーパスの集計 | **107件** |
| 電話データの実時計検証 | **失敗** |
| リリースpreflight | **失敗** |
| 全テスト・Safari実機・Swiftビルド | 未実施。指定バージョンのjsdomが未導入で、読み取り専用条件を維持 |
| リポジトリへの変更 | **なし。作業ツリーがクリーンであることを確認** |

---

## 総評

iFakerXが最も競争力を持つのは、**日本の会員登録フォームで、実際の個人情報の入力を減らしたいSafari利用者**という領域です。

日本語データとフォーム解析の組み合わせには十分な独自性があります。特に、ユーザー名・氏名・住所・匿名メールを関連付けて入力する体験には、汎用Faker系拡張とパスワードマネージャの双方を補完する価値があります。

優先すべきは、電話データの運用復旧、入力成功率の向上、匿名メールの利用範囲の明確化です。この3点を改善し、実機での認識率・完了率を継続計測できれば、**8点台を狙える製品**と評価します。
