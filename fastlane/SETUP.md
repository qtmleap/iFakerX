# fastlane ローカルビルド

既存の検証済み Node パイプラインを fastlane から呼び出します。アプリと拡張の識別子・Team・バージョンは `release/config.json` が唯一の設定元です。Safariで許可されたHTTPS登録ページで動作し、ホワイトリストでは停止します。

## 実行

リポジトリのルートから実行します。Mac の Homebrew 版 fastlane 2.240.1 と PATH 上の Node.js を使用します。システム Ruby での `bundle exec` や追加 gem のインストールは不要です。

```sh
export FASTLANE_SKIP_UPDATE_CHECK=1
export FASTLANE_HIDE_CHANGELOG=1
export FASTLANE_OPT_OUT_USAGE=1
fastlane ios check
fastlane ios credentials
fastlane ios prepare output:artifacts/fastlane-prepared-001
fastlane ios archive prepared:artifacts/fastlane-prepared-001 output:artifacts/fastlane-archive-001
fastlane ios export archive:artifacts/fastlane-archive-001 output:artifacts/fastlane-export-001
```

匿名メールを含める場合は、`prepare`・`archive`・`export`すべてに `flavor:public-hme` を指定します。Releaseの最適化と公開APIだけを使い、デバッグ用flavorは受け付けません。省略時は従来の `standard` のままです。公開版のアーカイブ・書き出し時は、fastlaneが同じソースルートを渡して生成物との一致を検査します。

既存の配布用証明書とプロファイルを固定する場合のみ、`export` に `signing:<JSON のパス>` を追加します（例: `signing:"artifacts/signing.json"`）。JSON のキーは `teamId` / `certificateSha1` / `provisioningProfiles`（アプリと拡張の bundle ID をキーとするプロファイル UUID）のみで、16384 バイト以内の通常ファイルです。証明書 SHA1 と UUID はこの Mac 固有の値で、他環境へは流用できません。省略時は従来の自動署名です。

先頭のexportはfastlaneの起動前に設定し、更新確認と利用統計を止めます。出力ディレクトリは毎回新しいパスを指定します。既存ディレクトリの上書きは拒否します。相対パスは fastlane ディレクトリではなくリポジトリルートから解決します。空白を含む引数はシェルで引用してください。`prepare` はチェックイン済みの `iFakerX.xcodeproj` 向けの拡張リソースのステージング（プロジェクトは生成しません）、`archive` は既存署名でのアーカイブ、`export` は既存の配布用プロファイルによる IPA 書き出しと中身の検証です。どの lane もアップロードしません。

Nodeの検査結果とエラーはfastlane上にも表示します。秘密鍵はNodeへ読み込ませません。各段階の合否は終了コードで確認し、`prepare` 以降の成果物の詳細は指定した出力先の `report.json` と各ビルドログに残ります。Xcode自体のアカウントや署名処理の通信まで遮断するものではありません。

## 既存の認証設定

配置済みの `fastlane/.env` をそのまま使用します。新規設定時だけ `.env.example` を参考にしてください。`.env` と `.p8` は公開・コミット・チャットへの貼り付けをしないでください。

- `ASC_KEY_ID` は API キー ID、`ASC_ISSUER_ID` は Team API キーの Issuer ID です。
- `ASC_FILE_PATH` は、このワークスペース内の `.p8` のパスです。ルート基準の相対パスとワークスペース内の絶対パスに対応します。シンボリックリンクは使用しません。
- `.env` と `.p8` のファイル権限は `0600` にしてください。`credentials` が検査する権限はキーのファイル権限のみで、`.env` の権限は別に確認してください。秘密鍵の内容は読みません。API 認証の成功やキーのAPI権限・Team 一致を保証するものではありません。
- 既存の `MATCH_GIT_URL` と `MATCH_PASSWORD` は変更せず、今回の lane では使用しません。readonly の match も鍵や証明書を Keychain に導入するため、別途確認してから追加します。

現在の lane は API キーを Apple に送信・使用しません。Nodeとそのビルド用子プロセスへは `ASC_` と `MATCH_` の環境変数を渡さず、完了・失敗後にfastlane側の環境を復元します。API 認証を伴うプロファイル取得や署名同期は、正式な bundle ID・Team と実行範囲を確認してから別に追加します。秘密鍵や環境変数全体をログ出力しないでください。fastlane の共有用ログに `--verbose` を付けないでください。

## 配布の制約

`export` は Xcode の既存署名状態を使います。App Store 用プロファイルがなければ失敗し、証明書の作成・失効、プロファイルの強制再生成、Apple ID での再認証は行いません。gym / build_app / xcodeproj によるプロジェクト操作を避け、Xcode 27 のプロジェクトと `app-store-connect` 書き出し方式を既存パイプラインで扱います。

アーカイブ成功と配布用 IPA の検証成功は別です。IPA の検証成功も Apple の検証・アップロード・TestFlight 公開とは別です。
