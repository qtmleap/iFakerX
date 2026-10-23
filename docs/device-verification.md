# 端末別の検証台帳

2026-10-16 JST。全端末が対象という利用者の指定に基づく。導入・入力・管理アプリ保存・再認証を分けて記録する。未実施の欄を成功とは扱わない。

## 2026-10-19 匿名メール・OS標準入力への置き換え

- 正式IDのデバッグ版0.1.0（3）をM3 iPad Air／iPadOS27.0.1へ導入。追加Entitlementなし。SafariのiCloud.com認証情報は使わず、ネイティブのメール入力欄からOS標準「メールを非公開」で発行・取得・再利用できた。既存のSafariログイン状態は変更していない。
- アプリ内で追加した2件の表示・切り替えと、再起動後の選択保持を確認。使用中アドレスは読み取り専用のText、編集可能な入力欄は追加Sheetだけ。Apple Account全体の一覧取得ではない。アプリ内削除はローカル記録だけを削除する。
- 選択した1件を対応登録フォームで共通使用する。管理下Workers `/1` で通常の確認をOKにすると、追加の匿名メール確認なしで空のメール欄へ入力された。DOM値とネイティブの選択値が一致した。
- 検証ホストをホワイトリストへ一時追加すると入力が停止。解除後、匿名メールだけをOFFにするとユーザー名は入力され、メールは空欄のまま。ONへの復元後は再び選択値が入力された。最終状態は匿名メールON、検証用除外は解除済み。
- 実機から取得した拡張コードのSHA-256は生成済み成果物と一致。新しい実行経路にWebブローカーは含まれず、検証中のiCloudタブ・拡張由来iCloudリソースはともに0件。検証クライアントもAppleのWeb APIを呼ばない。
- LocalGPT Proの実ファイルレビューで、最終認可中の選択変更と旧IPC操作の残存を指摘。両方を失敗テストで再現して修正した。開示直前の条件付きネイティブ読み取りはカタログのロック内で世代を照合し、古い要求はアドレスを返さない。アクティブIPCは設定・選択値の読み取りだけに限定した。修正後にClaudeとLocalGPTが再レビューし、重大・中程度の追加指摘なし。
- 本体へ統合した最終ソースの全体テストは **930件中929件合格・失敗0・対象外1**。最終署名付きデバッグ版をM3へ再導入し、空の新規フォームで入力を再確認した。取得した背景コードのSHA-256は最終成果物と一致。署名・App Groupも検証済み。TestFlightへの追加アップロードは行っていない。
- 証跡は `artifacts/hme-native-selected-20261019-TJtc5v/` の `native-probe.json`、`m3-selected-positive-evidence.json`、`m3-whitelist-evidence.json`、`m3-disabled-evidence.json`、`m3-restored-evidence.json`、`m3-postreview-final-evidence.json`、`root-tests-postreview.log`、`final-reviews.json`。匿名アドレスの実値・転送先・認証情報はログへ保存していない。
- 検証用Web Inspectorクライアントは終了。Capture KeyboardはOFFへ戻した。Web Inspector設定は利用者の指定どおり維持。Simulatorの起動・終了は行っていない。

## 2026-10-19 旧Web経路の匿名メール検証（履歴）

- 正式ID `jp.qleap.ifakerx` のデバッグ版0.1.0（3）をM3 iPad Air／iPadOS27.0.1へ導入。既存の開発署名・App Groupを検証した。TestFlightへの追加アップロードはしていない。
- 管理下のWorkers `/2` で、通常のダミー入力→匿名メール利用→新規発行の確認→フォーム入力を実施。Apple側の再取得は200、入力値と一致する有効アドレスは1件。ネイティブの確定済み記録・対象サイト・ダイジェストも一致した。
- 再読み込み後は発行確認なしで同じアドレスを取得・入力。Apple側の総件数は **3→4→4**。新規発行は1件だけ。実在サービスへの登録・フォーム送信は行っていない。取得・発行は検証用APIの直接呼び出しではなく、インストール済み拡張の実装を通して確認した。
- 通常閲覧でプロフィールキーがない場合を、[Appleの説明](https://developer.apple.com/documentation/safariservices/messaging-between-the-app-and-javascript-in-a-safari-web-extension)に従い `default` として区別するよう修正。UUIDのあるプロフィールとは記録を分離し、不正なメタデータは拒否する。実機で確認したのは通常閲覧。プライベート閲覧の拒否とプロフィール切り替えは自動テストで確認した。
- 凍結したソースの全体テストは **904件中903件合格・失敗0・対象外1**。macOSの一時パスは実体パスの `TMPDIR` を指定した。Claudeの独立コードレビューを実施。LocalGPTの計画レビューは完了したが、追加レビューは履歴APIのレート制限で結果未確認のため、完了とは扱っていない。
- 証跡は `artifacts/hme-lookup-first-20261019/issuance-evidence.json`、`reuse-evidence.json`、`tests-all-final.log`、`development/report.json`。メール本文・認証情報・匿名アドレスそのものは証跡へ保存していない。
- 匿名メールは引き続きデバッグ版限定・既定OFF。実機で既にONだった選択は維持した。再利用対象は、この拡張が同じサイト・プロフィールで発行して確認済みのもの。取得できなければメール欄を変更しない。
- 安全上、所有を確認できない未読込タブは閉じない。空タブの片付けは短い回数制限付きであり、遅い初期読み込み時にはタブが残る可能性がある。実機検証で作成したブローカーと照合用iCloudタブは閉じた。検証フォームは利用者が確認できるよう残した。Simulatorの起動・終了は行っていない。

## 22:30 JST 最新の検証範囲と結果

- 利用者の最新指示により、管理アプリ保存・再ログインの反復を終了。必須条件はランダム生成と郵便番号・都道府県・市区町村・町域の整合性とする。1Passwordの保存・再認証は成功扱いにせず、追加検証を配布準備の条件にはしない。
- 正式ID版のMac Safari27.0.1で、標準OK確認→合成値入力→Apple保存→空ログインへの保存候補入力→認証成功を確認。ログアウト後の空ログインからも再認証成功。未認証のwelcomeはloginへ戻り、誤資格情報はInvalid credentialsで拒否された。平文パスワードの表示・取得はしていない。
- Mac証拠: `artifacts/native-release-resume-20261016/mac-final-native-confirm.png`、`mac-final-generated-registration.png`、`mac-final-apple-save-prompt.png`、`mac-final-apple-refill.png`、`mac-final-invalid-credentials.png`、`mac-final-apple-relogin-success.png`。M3の同じJavaScript/dataでのApple成功は下記21:53の記録を参照。管理下ホストだけのSafari権限で、ホワイトリストは0件。ホワイトリスト＝停止先という仕様は変更していない。
- Macの1Password拡張は利用者がロック解除したが、その後の検証は最新指示で中止。M3は利用者が現在サインインできないため、秘密情報の取得や代行はしていない。
- 支給アイコンのみの更新前後でWebリソース71件を比較し、変更は4つのPNGだけ。JavaScript・住所・含有アプリのソースは同じ。新アイコンで管理アプリ検証を繰り返すことはしない。
- Device HubのCapture KeyboardはOFF。Simulatorは起動・作成していない。InterceptorへM3使用調整の終了を連絡した。旧診断用Macアプリは終了し、退避していた元の署名済みバンドルを復元した。保存済み合成資格情報は削除していない。

以下は各時点の履歴であり、古い手動チェック待ち等の状態は上記結果に置き換わる。

## ホワイトリスト＝除外への変更

### 21:53 JST 再開時の現行版検証

- 現行正式ID `jp.qleap.ifakerx` / `.Extension`、iOS16.4以上の開発署名版をM3 iPadOS27.0.1へ導入。全71同梱Webリソースが現行ステージと一致する。M3使用は利用者が再承認し、Interceptor側の操作停止も確認した。
- ホワイトリストは0件のまま。Safariは管理下HTTPSホストだけ1日許可。任意のサイト別入力方式で同ホストのパスワードをオン、電話はオフにした。これは実行対象リストではない。
- 実機で見つかったbackground再起動後の設定保存エラーを修正。明示保存時に最新状態を比較し、実際の設定変更は拒否する。権威側のrevision検査は維持。回帰RED→GREENとM3の待機後保存成功を確認した。
- M3で標準確認のCancel後は空欄、再読込後OKで氏名・カナ・整合する町域住所・ユーザー名・両マスクパスワードを入力。合成データ専用fixtureへ登録し、Appleの「Save Password?」で保存した。
- 登録後の空ログインからAppleの保存済み候補を選び認証成功。ログアウト後の空ログインでも再入力し、ログイン送信後の認証成功を確認。パスワードの平文は取得していない。
- 証拠は `artifacts/native-release-resume-20261016/` の `m3-apple-save-prompt.png`、`m3-apple-saved-candidate-empty-login.png`、`m3-apple-first-login-success.png`、`m3-apple-after-logout-empty.png`、`m3-apple-refilled-after-logout.png`、`m3-apple-relogin-success.png`。1Passwordの結果とは区別する。
- Mac現行正式ID版もビルド・厳密署名・71リソース一致を確認。Safariが自動有効化を拒否したため、手動チェック待ち。M3の1Passwordも同ホストだけの1日権限承認待ち。両者の現行版完了はまだ主張しない。

以下の除外変更直後の記録と過去の実機記録は、その時点の履歴として保持する。

承認済み仕様は `superpowers/specs/2026-10-16-excluded-sites-design.md`。Safariで許可した対象HTTPSで動作し、ホワイトリスト登録originでは停止する。旧設定は反転せず、初回の動作範囲確認まで停止する。

本体改修後、Mac上の全体テスト466/466、データ監査Python6件＋Node1件、preflight・stage・prepareは合格。独立レビューの初回確認前の編集に関する指摘も、background側で拒否する修正と回帰テストで対応した。記録は `artifacts/exclusion-policy-20261016/full-tests-reviewed.log`。実機確認の代用ではない。

以下のMac／iPad成功記録は旧アーキテクチャの履歴であり、新しい権限・除外・document停止の実機検証を意味しない。新方式のAsk／Deny／一時許可・失効／取り消し、全サイトAllow＋個別Deny、profile境界とSafari16.4相当は未確認。M3は今回使用しない。Nodeとモックの結果は別途 `artifacts/exclusion-policy-20261016/` に記録し、実機未確認は配布ゲートとして残す。

本体のNode全体テスト464/464、データ監査Python6＋Node1、実Mac上のpreflight／stage／prepareは合格。これらは署名済み実機アプリやSafari権限の合格ではない。入力デモを削除したモックは16/16項目と390／320幅の実ブラウザ表示を確認した。検証中にSimulator・M3・OS権限は変更していない。

## 過去の実機記録

**最新差分（15:56 JST）:** 大きなページ内パネルをSafari標準の「ダミーデータを入力しますか？」（OK／Cancel）へ置換。Mac実機で表示・Cancel後の全空欄・再表示なし・OK後11項目入力・送信なしを確認し撮影した。M3 iPadOS27.0.1でも同じ最終版で標準ダイアログ・Cancel後の全空欄・別欄を触れても再表示なし・OK後の入力を確認した。既定では氏名・カナ・整合する町域住所・ユーザー名の9項目、サイト設定でパスワードを明示ONにした追試では両マスク欄を含む11項目が入った。電話は空欄、合成データ確認チェックは未選択、登録画面のままで送信なし。自動テスト342/342、データ検査Python6＋Node1、最終iOS archiveとMac版の署名、全71同梱Webリソースのバイト一致も確認済み。旧パネルの記録は新版標準確認の証拠として扱わない。

画像: `artifacts/screenshots/standard-confirm-mac-20261016.png`、`standard-cancel-mac-20261016.png`、`standard-ok-mac-20261016.png`。iPad本体の2732×2048画像は`artifacts/screenshots/standard-confirm-ipad-native-20261016.png`、`standard-password-ok-ipad-native-20261016.png`。Cancel・既定9項目・設定復元のDevice Hub画像も同ディレクトリに保存。詳細は `artifacts/standard-confirm-20261016/progress.md`。この追試では登録・管理アプリ保存・再ログインは行っていない。Safariが抑制した場合は入力しない設計であり、すべてのSafari条件で表示できることを保証する記録ではない。

Device Hubの入力停止は、利用者承認の「Quit and Keep Simulators Running」によるアプリのみの再起動後、実際の新規タブ・入力操作で復旧を確認した。iPadは管理下の検証ホストだけを許可リストに登録し、有効・実行対象の表示を確認。Safariの当該ホスト1日許可を利用者が承認した後、再開時には許可シートは閉じていたため、Codexが選択したとは記録しない。revision不一致は保存せず停止し、画面を再読み込みして内容を確認した新しい明示保存で登録できた。追試後はパスワードOFF／電話OFFへ復元して確認し、設定タブを閉じ、Capture KeyboardをOFFにした。元の3タブは維持し、検証フォームは未送信で残した。Simulatorは作成・起動・停止・削除していない。

**旧差分（14:50 JST）:** 許可リスト方式②のHTTPS版を実装。自動テスト361/361、データ監査Python6件＋Node1件、fastlane check/prepare/archiveと署名検査は合格。Cloudflare Workersに管理下の合成データ専用ページを作成し、HTTPSの登録・ログアウト・再ログインをHTTPクライアントで確認した。Mac Safari27.0.1でTLSページとフォームの表示は目視・撮影したが、新拡張の有効状態・保存・再入力は未確認。以前のApple成功記録は新版の証拠ではない。

## HTTPS・動的許可リスト版（方式②）

### 15時頃の追試

利用者の手動有効化後、CodexがSafari設定の新しい`jp.ifakerx.httpsprobe.Extension`をOnと確認。「Settings」から実際のoptionsを開き、管理下hostだけのSafari許可要求で「Allow for One Day」を選択した。最初の保存はrevision相違で停止し、画面が読み直した設定からの次の明示保存で1/100・有効となった。広い権限やAlways Allowは選んでいない。

期限切れの検証cookieは入場URLから更新した。姓欄への操作だけでページ内候補を表示し、確認入力で氏名・カナ・ユーザー名・整合する町域住所の9項目を入力。電話と両パスワード欄は空のまま、送信なしを目視。古い候補の別試行は入力せず閉じたが、失効理由や正確なbackground寿命は計測していない。新しいreload・候補での9項目成功と区別する。

続いて当該サイトのパスワード設定だけを明示オンにした。再読込後、候補確認で11項目と両欄の20文字マスクを確認。電話は空欄のまま。合成データ確認欄を選択して管理下fixtureへ登録し、Appleの「Save Password?」を観測・撮影。「Save Password」を押した結果、登録後の空ログインページへ移動した。検証用ユーザー名は`ai-oztay8`。パスワード自体は読んだり記録したりしていない。

画像: `artifacts/screenshots/https-inline-preview-mac-20261016.png`、`https-inline-filled-mac-20261016.png`、`https-password-filled-mac-20261016.png`、`https-apple-save-mac-20261016.png`。

空のログイン欄へフォーカスしてApple AutoFillボタンを確認した段階で、利用者から標準の簡単な確認ダイアログへの変更希望が入ったため追試を中断。**新版の管理アプリ再入力・再ログインはまだ未完了**。旧版の成功を転用しない。簡易確認UIの実装・検証は冒頭の最新差分を参照。以下の14:50時点の制限はこの追試で一部前進した履歴として読む。

- 現在の製品対象はiOS/iPadOS16.4以降。iPhone7/iPadAir2は対象外。Safari16.4相当のdocument/権限契約は未検証で、配布ゲートを閉じたままにする。
- 管理下origin: `https://ifakerx-probe-20261016-ce4ae0f92d35.lemonandchan.workers.dev`。入場URLは公開せず、`artifacts/https-fixture-20261016/entry-url.txt`にmode0600で保存。2026-10-17 14:40 JST以降は410。1ブラウザ1件、30分期限、DBなし。詳細は`probe/HTTPS.md`。
- HTTPクライアントによる登録303→空login200→誤パスワード401→正しいlogin303→認証成功200→logout303→未認証303→再login303は合格。`artifacts/https-implementation/deployed-smoke.json`。管理アプリ・Safari操作の証明ではなく、計測値もCPU時間ではない。
- Mac Safari27.0.1の新規タブで、証明書警告を回避せずHTTPSページと空フォームを表示。平面UI・漢字/カナ・住所/郵便・電話・登録欄を目視した。画像`artifacts/screenshots/https-signup-mac-20261016.png`。小画面・ソフトキーボード・ページ内候補UIの証拠ではない。
- 同一IDの旧開発拡張を削除せず、Mac専用の分離ID`jp.ifakerx.httpsprobe.Extension`でビルド。Webリソース72件は最終iOSステージと同一ハッシュで検査済み。生成元と実行用コピーの2登録がある。新しい「iFakerX Beta」は旧「iFakerX Probe」と別である。
- 利用者は新拡張の有効化と当該hostへの1日許可を承認し、手動有効化したと報告。Codexの有効化クリックはSafariに拒否された。その後もAXは保護ダイアログを返し、クリックは「利用者が状態を変更した」として中断したため、再試行せずComputer Useを停止。有効状態の確認・ホスト許可・サイト登録・フォーム入力は合格扱いにしない。Safari保護は回避していない。
- Device HubでM3 iPadOS27.0.1と接続端末一覧を確認したが、端末表示は黒画面。新版の導入・タップ・パスワード管理アプリ検証は未実施。M2/iPhone15も今回の新版では未実施。1Passwordは未検証。
- 未実施: Safari16.4/currentのPort/documentId/非永続background/reload/bfcache、Ask/Deny/期限切れ/取り消し、同ホスト別port・subdomain・cross-origin frame・広いSafari grant、小画面、Apple/1Password保存→空login再入力→再認証。
- 今回はSimulatorを起動・作成していない。既存端末・Simulatorは停止/削除していない。ローカルfixtureサーバーは起動していない。公開Workerは利用者依頼の成果物として期限付きで維持。Safariの自分のHTTPS検証タブ1件はUI操作が中断したため残る可能性があり、閉鎖成功を主張しない。既存タブや旧拡張は削除していない。

以下は旧ビルドの履歴である。

## サイト別モードの実機確認

11:45–11:52 JST、M3 iPadOS 27.0.1、署名済み `artifacts/build-ios-modes/Build/Products/Debug-iphoneos/iFakerXLanProbe.app`。

1. 空の登録画面で姓を一度タップし、ツールバー操作なしでページ内候補が表示された。入力前は空欄のまま、パスワード・電話はオフだった。
2. 候補を確認し入力ボタンを押すと、氏名・カナ・ユーザー名・郵便番号と整合する町域住所の 9 項目が入った。パスワード／確認／電話／番地は空欄、送信はされなかった。
3. 閉じた後の別の空欄タップでは再表示されなかった。自分で作った設定ページから LAN origin を focus＋auto として明示承認、パスワード・電話オフで保存した。
4. 新しい空の登録画面で姓をタップすると、入力ボタンを押さず 9 項目が一度だけ入った。送信なし。テストしたサイト設定を削除し、0 件の既定状態に戻した。
5. 空のログイン画面では iFakerX の候補・入力はなく、OS の既存合成資格情報の候補だけが出た。これは閉じており、この回に再登録・管理アプリ保存・認証は行っていない。

画像: `artifacts/screenshots/ipad-inline-preview-modes.png`、`ipad-inline-confirmed-modes.png`、`ipad-site-options-modes.png`、`ipad-site-auto-policy.png`、`ipad-site-auto-result.png`、`ipad-inline-login-negative.png`。この回のプレビューは全体スクロール式であり、後続の固定操作部を検証した写真とは扱わない。

Mac は同一 ID の開発用拡張が 3 件登録され、新しい options は直接 URL では表示されたものの、設定ボタン経由や inline 起動をクリーンに確認できなかった。自動で有効化警告を回避・拡張削除・Safari 全終了はしていない。

今回の検証サーバーはすべて終了し、8769/8770 の待受なしを確認。自分の M3 検証タブは閉じ、既存 3 タブは保持。後続 UI 再確認では新規タブ作成が反映されず、Capture Keyboard をオフに戻した。シミュレーターの作成・起動・終了はしていない。

| 端末 | OS | 接続・前提確認 | 入力 | Apple保存/再入力 | 1Password保存/再入力 | 再認証 |
|---|---|---|---|---|---|---|
| Mac Studio | macOS 27.0.1 / Safari 27.0.1 | 手動で拡張有効化、未署名拡張許可はOFF、Mac版1Passwordは未導入 | 旧ビルドの氏名等7項目と拡張の完了表示を目視確認。住所追加版は未実施 | 保存提案・保存操作・候補を確認。利用者が登録確認欄へ同じ保存項目を入力後、登録成功。空のログイン画面でApple候補から再入力を2回確認 | 未導入 | Appleの保存情報で初回認証と、ログアウト後の再認証に成功（loopback HTTPのみ） |
| iPad Air M3 | iPadOS 27.0.1 | 幅修正版LANアプリを導入、対象ホストを1日許可。1Password 8.12.36は更新前の確認値 | 空欄から氏名・カナ・住所・ユーザー名・パスワード確認・無効電話の12項目を入力、番地は空欄のまま、未送信を確認 | AppleのSave提案と保存、空のログイン欄から同じ保存項目の再入力を目視確認 | 未実施 | Appleの保存情報で初回認証とログアウト後の再認証に成功（LAN HTTPのみ） |
| iPad Air M2 | iPadOS 18.6.2 | 開発用ディスクのマウントが端末ロックで失敗し導入未完了。USB接続経路でも対象端末を取得できず | 未実施 | 未実施 | 未確認 | 未実施 |
| iPhone 15（端末名 iPhone） | iOS 26.5.2 | 最新LAN版の導入成功、1Password 8.12.40 | 未実施 | 未実施 | 未実施 | 未実施 |
| iPhone 15（端末名 iPhone 15） | iOS 18.6.2 | 最新LAN版の導入成功、1Password 8.12.40 | 未実施 | 未実施 | 未実施 | 未実施 |
| iPhone XR | iOS 18.7.7 | 利用不可、ネットワーク上で探索中 | 未実施 | 未実施 | 未確認 | 未実施 |
| iPhone 7 | iOS 15.8.3 | USB経由で最新LAN版を導入、対象bundle IDのアプリ一覧で確認。1Password 8/7の既知bundle IDは未導入 | 未実施 | 未実施 | 未導入 | 未実施 |
| iPad Air 2 | iPadOS 15.8.8 | USB経由で最新LAN版を導入、対象bundle IDのアプリ一覧で確認。1Password 8/7の既知bundle IDは未導入 | 未実施 | 未実施 | 未導入 | 未実施 |
| iPad Pro 10.5 | iPadOS 17.7.11 | USB経由で最新LAN版を導入、対象bundle IDのアプリ一覧で確認。1Password 8/7の既知bundle IDは未導入 | 未実施 | 未実施 | 未導入 | 未実施 |

旧3台はCoreDeviceの通常端末一覧では名前・OSの揃う実機として取得できなかったが、Mac上のlibimobiledeviceでUSB接続・端末名・OSを個別に確認した。開発用プロビジョニングにも登録済みであることを確認した。住所追加LAN版の導入成功は計6台、うち幅修正版への更新はM3だけである。導入成功だけでは、拡張有効化・入力・管理アプリ連携の成功を意味しない。iOS15/17のApple標準保存はSafari/iCloudキーチェーンとして確認し、iOS18以降の独立した「パスワード」アプリとUIを区別する。

## 観測済みの制約

- このMacのDevice Hubは実機画面共有にiOS/iPadOS 27以上を要求する。iPad Air M3で `Screen Sharing Unavailable` と明示された。手元のiOS18/26機の画面操作をCodexが完了したとは扱わない。
- 利用者によるM3の27.0.1更新後、Device Hubに実機の設定画面が表示され、更新後案内の「Not Now」を押して閉じる操作が反映された。画面共有・操作の準備確認であり、拡張の実機試験ではない。
- iPhone/iPadのlocalhostはその端末自身。Macの127.0.0.1で動くフォームへは到達しない。LANテストモードを別の明示的な起動経路として準備する。
- HTTPで保存・自動入力が提案されない場合は、HTTP環境・管理アプリの設定・フォーム判定を区別して記録する。HTTPSのCA追加や警告回避は行わない。
- RegExp `v` に未対応の旧Safariでは、`pattern` 付き入力欄を安全側でスキップする。iOS15へのインストール成功を、同OSでの全フォーム対応の証拠とは扱わない。
- パスワード管理アプリのロック解除、本人認証、実機の許可操作は必要に応じて利用者が行う。既存の認証情報は閲覧・書き出ししない。
- シミュレーターは起動・作成していない。他タスクの起動済みシミュレーターは使用しない。

## Macでの準備結果

- `iFakerXProbe` はApple開発用署名でビルド・起動でき、Safariの拡張一覧に表示された。
- 未署名拡張の許可は変更していない。署名済みアプリの通常経路で導入している。
- 拡張の有効化をComputer Useでクリックした際、Safari自身がクリックへ干渉するアプリを検出した旨の警告を表示し、有効化を拒否した。利用者へ手動の有効化を依頼した。回避操作は行っていない。
- 手動有効化の再確認後、AXでチェック値1とツールバーボタンを確認した。127.0.0.1だけを一日許可し、拡張ポップアップの生成・解析ボタンが表示された。生成ボタン操作でポップアップが閉じる現象があり、フォーム入力はまだ成功と扱わない。
- `http://127.0.0.1:8769/signup` がSafariに表示され、氏名・カナ・ユーザー名・パスワード・確認欄の空状態をAXとスクリーンショットで確認した。これだけでは拡張による入力成功や管理アプリ保存成功とは判定しない。
- macOS版、iOS無署名版、iOS開発用署名版、LAN検証用iOS署名版のXcodeビルドが成功。開発用プロビジョニングに対象8台のUDIDを確認した。実機へ導入できたこととは区別する。
- 幅修正後のNode自動テスト201件、住所データ加工のPythonテスト6件、同梱全行の元データ照合1件がMac上で成功した（`artifacts/codex-width-tests.log`）。幅修正前には元データキャッシュを一時退避した状態でも通常テスト200件が成功し、キャッシュを復元した。UIによる保存・自動入力・再認証とは別の証拠である。

## 検証したビルドと導入物

- Mac住所追加版（幅修正前）: `artifacts/build-macos-current/Build/Products/Debug/iFakerXProbe.app`。署名を `codesign --verify --deep --strict` で検証し、その時点のソースとの一致と47住所シャードのSHA256を確認した。保存検証を壊さないため起動せず、Safariの有効化済み旧版を維持した。後のCSS幅修正はこのMacアプリにはまだ反映していない。
- 実機用最新版: `artifacts/build-ios-lan-current/Build/Products/Debug-iphoneos/iFakerXLanProbe.app`。生成元は `artifacts/lan-profile-current.json` に記録。`artifacts/apple-lan-current/iFakerXLanProbe/iFakerXLanProbe.xcodeproj` を新規生成し、同様にソース一致・全シャードのハッシュ・署名を検証した。
- 旧端末用IPA: `artifacts/iFakerXLanProbe-validated.ipa`（約1.2MB）。同じ検証済み実機用アプリから作成し、iPhone7・iPad Air2・iPad Pro10.5へ導入した。ログは `artifacts/iphone7-install.log`、`artifacts/air2-install.log`、`artifacts/pro105-install.log`。
- M3とiPhone15の導入結果は `artifacts/m3-install.json`、`artifacts/iphone15-new-install.json`、`artifacts/iphone15-18-install.json`。M3の起動は `artifacts/m3-launch.json` とDevice Hubのホストアプリ表示で確認した。
- packagerで既存LANプロジェクトを再構築しても、以前の生成フォルダーの参照が残ることを検出した。住所リソースの欠落を配布前に発見し、新しいプロジェクトへ `--copy-resources` で生成し直した。古い `artifacts/iFakerXLanProbe-current.ipa` や旧LANプロジェクトは検証済み最新版ではなく、使用しない。
- M3の幅修正版: `artifacts/build-ios-lan-width/Build/Products/Debug-iphoneos/iFakerXLanProbe.app`。生成元は `artifacts/lan-profile-width.json`。新しいiOS専用プロジェクトのschemeは `iFakerXLanProbe`（`(iOS)` 接尾辞なし）。生成された親アプリIDを既存の `jp.ifakerx.lanprobe` に揃えて署名・埋込みID検証を通し、主要ソース8点・47シャード・署名を再確認した。M3の導入成功は `artifacts/m3-width-install.json`。他5台とIPAは幅修正前のまま。

## Macの保存提案と登録POSTの切り分け

旧ビルドのポップアップが7項目の入力完了を表示し、同じ氏名・ユーザー名とマスクされたパスワードがページに入った状態をCodexが確認した。その生成・入力操作自体をCodexの自動操作が完了したとは断定しない。登録クリック後、Safariの「Save Password」提案が出現し、保存を押した。後のAutoFillメニューに同じ検証用ユーザー名が表示された。ただし最初の登録POSTは403であり、これだけで再ログイン成功とは扱わない。

原因はサーバーの `Referrer-Policy: no-referrer` と厳密Origin検証の不整合。診断用の別loopbackサーバーで本文・cookieをログにせず、実ブラウザのフォームPOSTが `Origin: null`、`Sec-Fetch-Site: same-origin` になることを再現した。[Fetch仕様](https://fetch.spec.whatwg.org/#append-a-request-origin-header)とも一致する。レスポンスを `same-origin` に変更し、`Origin: null` の拒否は維持した。NodeのRED/GREENテストとアプリ内ブラウザの通常フォームPOST→登録後の空ログイン画面で修正を確認。これはSafariマネージャの再認証検証ではない。

Safariの保存済み項目選択メニューは自動クリックに反応せず、利用者へ今回の合成項目だけを選択するよう依頼した。秘密の表示・コピーや他項目の閲覧は行っていない。診断用サーバーは終了済み。

## Macで完了したApple保存・再ログイン検証

2026-10-16 JST、上記と同じSafari・loopback HTTP・有効化済み旧拡張ビルドで確認した。検証用ユーザー名は `ai-wo0q85`。パスワードは表示・コピー・記録せず、マスクされた欄と保存候補だけを観測した。

1. 利用者の候補選択後、ユーザー名と主パスワードが入力された状態をAXで確認。確認欄は別に選択が必要だった。利用者の追加選択後、確認欄もマスクされた値で埋まったことをAXで確認した。
2. 登録を実行し、`/login?registered=1` と登録完了表示、ユーザー名・パスワード両欄の空状態を確認した。
3. AppleのAutoFillメニューで、このホストの同じ検証ユーザー名だけが選択された状態を目視した。クリックでは反応しなかったが、下矢印→Returnでは入力に成功した。これは警告の回避や本人認証の自動解除ではなく、既存の候補メニューの通常操作である。
4. 再入力後にログインを実行し、`/welcome` とフィクスチャ認証成功表示をAX・スクリーンショットで確認した。
5. ログアウトして `/login` の両欄が空になったことを確認。同じApple候補で再入力し、もう一度 `/welcome` の認証成功を確認した。ログイン欄への拡張入力は行っていない。

これにより、このMacの旧拡張で生成した資格情報について、Appleの保存提案・保存、空欄からの管理アプリ再入力、サーバー再認証という一連の経路を確認した。住所追加版・HTTPS・実サイト・iOS/iPadOS・1Passwordでの成功へは一般化しない。保存済みの検証項目は削除せず残している。

## M3 iPadでのLAN準備

Device Hub経由で実機の設定を開き、`iFakerX Probe LAN Test` が既にOn、プライベートブラウズはOff、各許可ホストはAskであることを目視した。Onへの変更は行っていない。既存Safariタブ3つを変更せず検証用タブを追加した。

最初は入場ページの拒否文が表示されたため、cookie値・トークン・本文を出力しない一時診断ラッパーで切り分けた。未入場のroot要求はcookieなしで403、完全な入場URLの入力を確認して移動した後はentry 303→root 200、gate cookieは1個で一致、登録画面も200となった。SameSite・Host・Origin検証やSafariの設定は変更していない。最初の症状だけでSafariのcookie障害とは判断しない。

Claudeは同じSHA256のゲート実装を読み取り専用で診断した。元の応答文だけでは拒否理由を区別できないという指摘は妥当だが、upstream不達・cookie拒否等の仮説は、その後の実機entry→root成功を踏まえ修正根拠とはしない。診断ログは `artifacts/lan-cookie-diagnostic.log`（値なしのフラグのみ）。

新しい平面UIの氏名・住所・電話・登録欄を実機Safariで目視した。拡張を選択すると `192.168.1.115` への1日許可ダイアログが表示された。利用者から1日許可の承認を得た後、拡張ポップアップが開いた状態を確認した。拡張コードのLAN許可は8770番に限定され、外部サイトへの入力は行っていない。

## M3 iPadの幅修正・Apple保存・再認証

04:19 JST、ポップアップが極端に細く潰れた実機スクリーンショットを保存した。`body` の `max-width` が `100vw` を参照し、最小幅0のためSafariの初期自動サイズに引きずられる仮説を立てた。CSSの幅下限だけを320pxに変え、推奨幅360pxと画面幅上限は維持した。CSS宣言テストのRED→GREENを確認し、Claudeの読み取り専用の事前・実コードレビューを実施。04:27 JST、再導入後に同じ実機で幅崩れの解消を確認した。jsdomテストをレイアウト証拠とは扱わない。

04:29–04:32 JST、幅修正版で次をCodexが操作・目視確認した。

1. 登録ページを再読込し、全欄の空状態を確認した。
2. 候補生成、解析、マスクされたパスワードと無効電話番号の明示選択後に「入力する」を押した。松本太郎・カナ・`taro-7ri6zy`・`8740901`・大分県別府市中島町・無効電話番号・マスクされた両パスワードが入力された。拡張は12項目の完了と「送信はしていません」を表示し、番地・建物名は空欄だった。
3. 登録クリック後のApple「Save Password?」提案を記録し、今回の合成項目をSaveした。登録完了表示と両欄が空のログインページを確認した。
4. ユーザー名欄へのフォーカスで、今回のホスト・ユーザー名だけを示すApple「Fill Password」シートを確認した。その後にフィクスチャ認証成功を観測した。最初の遷移だけでは、再入力と送信の中間状態を別々に観測したとは扱わない。
5. ログアウトして空のログイン画面を確認。同じAppleシートのFill Passwordを押し、黄色のAutoFill表示・同じユーザー名・マスクされたパスワードの再入力を目視・撮影した。次にCodexがログインボタンを押し、フィクスチャ認証成功を再確認した。拡張でログイン欄を埋めてはいない。

証拠画像は `artifacts/screenshots/` の `ipad-popup-crushed.png`、`ipad-popup-width-fixed.png`、`ipad-fill-result.png`、`ipad-filled-form.png`、`ipad-apple-save.png`、`ipad-apple-signin-prompt.png`、`ipad-apple-refilled.png`、`ipad-apple-reauthenticated.png`。秘密そのものは表示・コピーしていない。

04:32 JST、今回のLAN診断ラッパーとloopbackサーバーを終了し、8769/8770の待受がないことを確認した。サーバーの合成アカウントは消去されたが、Appleの保存項目は残している。シミュレーターは起動・作成していない。1Passwordと残りの実機の保存・再ログインは未実施である。

## 共通の手動検証手順

1. 対象端末・OS・Safari・管理アプリ版と使用方式（Appleまたは1Password）を記録する。
2. 検証フォームを開き、拡張のプレビューから氏名・ユーザー名・生成パスワードを入力。入力時に自動送信されないことを確認する。
3. 利用者が登録を実行し、管理アプリの保存画面で検証用資格情報を保存する。保存提案がなければその事実を記録する。手動保存と自動提案を混同しない。
4. ログアウトし、ログインページを新しく開く。入力欄が空で、拡張による入力やサイト側の復元がない状態を確認する。
5. 指定した管理アプリを明示的に選び、保存済み項目から再入力する。パスワードそのものは記録・撮影しない。
6. ログインして、テストサーバーの認証成功表示を確認する。管理アプリ保存とサーバー認証は別の結果として記録する。
7. 利用者の報告だけで確認したものには「利用者報告」と付記し、Codexによる画面確認と区別する。
8. 検証用データだけを対象に片付け、サーバーを終了する。保存済みテスト資格情報の削除は利用者が確認して行う。
