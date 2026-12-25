# 変更履歴

## 未リリース

## 1.0.12 — 2026-12-25

### App Store Connect

- `apple_create_subscription_offer_code` と `apple_create_iap_offer_code` が送る価格の ID を Apple の求める `${...}` 形式に直し、オファーコードを作成できない問題を修正しました。
- `apple_list_beta_testers` に `appId` を渡すとエラーになる問題を修正しました。
- `apple_update_age_rating` を現在の年齢区分の項目に合わせました。廃止された `gamblingAndContests` は受け付けず、`gambling`（真偽値）と `contests`（頻度）に分けて指定します。以前は指定できなかった `socialMedia`（未回答だと Apple が審査提出を拒否します）なども指定できます。
- `apple_get_app_info` がカテゴリと年齢区分の内容を返すようにしました。
- `apple_get_pricing` は基準地域と、地域ごとの通貨・価格・収益・期間を返します。`territoryFilter` で地域を絞れます。応答の形が変わりました。
- `apple_list_availability` は最大50件だった地域を全件、地域 ID 付きで返します。応答の形が変わりました。
- Apple の一覧ツールに `limit` と `cursor` を追加し、2ページ目以降を取得できるようにしました。`cursor` には前の応答の `links.next` をそのまま渡せます。`limit` は API の上限を超えると入力エラーになります。
- `apple_list_subscription_groups` がグループ内のサブスクリプション（ID を含む）も返すようにしました。
- `apple_create_beta_group` で `publicLinkLimit` を指定すると、公開リンクの人数制限も有効にします。
- `apple_update_accessibility_declaration` に `publish` を追加し、下書きの宣言を公開できるようにしました。
- `apple_release_version` を追加しました。手動リリース（`MANUAL`）の版を、承認後に公開できます。
- `apple_list_builds` がアプリの版（例: 1.2.0）とプラットフォームも返すようにしました。使い道のない `iconAssetToken` は返しません。
- `apple_list_versions` が、各版に割り当てられたビルドも返すようにしました。
- `apple_list_review_submissions` が、各提出に含まれる項目とアプリの版も返すようにしました。空の下書きを見分けられます。

### Google Play

- `google_create_release` と `google_promote_release` で完了（`completed`）のリリースを作ると、同じトラックの以前の完了リリースを置き換えるようにしました。これまでは2件とも送り、Google に拒否されていました。下書きと停止中のリリース、段階公開中の完了リリースは残ります。
- `google_get_track`・`google_create_release`・`google_promote_release` で、クローズドテストの独自トラック名を指定できるようにしました。
- `google_create_release` で、オープンテストなど製品版以外のトラックの段階公開も指定できるようにしました（1.0.11 では入力エラーになっていました）。
- `google_promote_release` で、同じトラックへの昇格を入力エラーにしました。
- `google_update_iap` で通貨と価格の片方だけを渡すと、価格を変えずに成功していた問題を修正しました。今後は入力エラーになります。
- 単発商品の `availability` を Google の定義に合わせました。存在しない `NOT_AVAILABLE` を除き、`NO_LONGER_AVAILABLE`・`AVAILABLE_IF_RELEASED`・`AVAILABLE_FOR_OFFERS_ONLY` を追加しました。
- 単発商品の購入オプションは、`buy` と `rent` のどちらか一方だけを指定する必要があります。両方の指定と両方の省略は入力エラーになります。
- `google_delete_image` と `google_delete_all_images` の `imageType` を、アップロードと同じ種類だけに限りました。
- `google_create_subscription` が、Google 側で決まる `state` を送らないようにしました。`basePlans` に `state` を渡すと入力エラーになります（これまでは無視していました）。
- レビュー取得の対象範囲（製品版・コメント付き・直近1週間）と、単発商品の購入オプションが下書きで作られることを、ツールの説明と README に反映しました。

### その他

- すべてのツールで、知らない引数を入力エラーにしました（価格や基本プランなど、入れ子の項目も含みます）。これまでは黙って無視し、指定が効いていないのに成功していました。
- Google Play がアプリへの権限不足で拒否したとき、権限を付ける場所をエラーに添えるようにしました。
- `app_release_checklist` の手順のうち、リリースノートを設定するツールと年齢区分の確認手順を直し、承認後の手動リリースを加えました。
- `server.json` と `smithery.yaml` に Google OAuth の設定項目を加えました。
- 依存ライブラリ（MCP SDK・google-auth-library など）を更新しました。

## 1.0.11 — 2026-12-12

- `google_create_release` と `google_enroll_app_signing` の入力の相互制約が、MCP クライアントからの呼び出しでも検証されるようにしました。これまでは `status: inProgress` で `userFraction` を省略した場合、`draft` に `userFraction` を付けた場合、production 以外のトラックでの段階公開、新規登録で `pemCertificatePath` を省略した場合などがツール内部まで届いていました。今後は入力検証エラーとして拒否されます。
- `auth google` の `--client-id=`・`--client-secret=` に `=` を含む値を渡すと、後ろの部分が欠けて認証に失敗する問題を修正しました。
- 実行環境を Bun 1.4.5 以上に変更しました。
- 依存ライブラリ（googleapis・google-auth-library・cross-spawn など）を更新し、既知の脆弱性 3 件を解消しました。

## 1.0.10 — 2026-11-18

- 利用者に見える変更はありません。配信の起動を release ブランチの push から、main のコミットに付けた版タグ（v1.0.10）の push へ変更しました（MCP サーバーの動作に変更なし）。

## 1.0.9 — 2026-11-15

- Apple のツール応答から、入力に使われない JSON:API の `links`（リソースと関連ごとの URL）を除き、応答サイズを削減しました。ページングの `links.next` と `meta`、関連先の `data` は残ります。Google の応答は変わりません。
- Apple のツール応答で、審査用アカウントのパスワード（`demoAccountPassword`）を `<redacted>` に置き換え、会話に表示されないようにしました（値の有無は分かります）。
- 提出前に現状を確認できるよう、`apple_get_review_detail`（審査情報の取得。未作成は `exists: false`）と `apple_list_review_submissions`（審査提出の一覧、状態で絞り込み）を追加しました。
- TestFlight の内部配信に必要な操作として、`apple_add_build_to_beta_groups`・`apple_remove_build_from_beta_groups`（ビルドのベータグループへの追加・削除）、`apple_set_build_whats_new`（「テスト内容」の設定。locale が既にあれば更新、無ければ作成）、`apple_list_build_beta_localizations`（一覧）を追加しました。

## 1.0.8 — 2026-11-15

- 実行環境を Bun 1.4.4 以上に変更しました。npx・Node.js での起動には対応しなくなりました。MCP クライアントの登録は `"command": "bun"`、`"args": ["x", "--bun", "@kagayoi/app-publish-mcp@latest"]` へ書き換えてください（Google 認証は `bun x --bun @kagayoi/app-publish-mcp@latest auth google`）。
- 依存ライブラリ（googleapis・google-auth-library など）を更新し、MCP SDK が使う `@hono/node-server` の既知の脆弱性 2 件を解消しました。
- `llms.txt` のツール一覧に `apple_get_app_price_points` を追加し、`apple_set_price` の説明を現在の価格設定方式に合わせました。

## 1.0.7 — 2026-11-15

- `auth google` のメッセージと Google 認証のブラウザー画面を 9 言語（日本語・英語・簡体字中国語・繁体字中国語・韓国語・スペイン語・フランス語・ドイツ語・ブラジルポルトガル語）に対応し、`APP_PUBLISH_MCP_LANGUAGE` などで切り替えられるようにしました。MCP ツールの説明は英語のままです。
- README を英語版に合わせて 9 言語（`README.ja.md`・`README.zh-CN.md`・`README.zh-TW.md`・`README.ko.md`・`README.es.md`・`README.fr.md`・`README.de.md`・`README.pt-BR.md`）へ更新・追加し、`README.zh.md` を `README.zh-CN.md` へ改名しました。

## 1.0.6 — 2026-11-15

- App Store Connect の認証トークンの有効期限を19分にし、20分ちょうどで認証が拒否される問題を回避しました。
- smithery.yaml の起動引数を `--yes` 表記に揃え、固定版で登録済みの場合に起動引数を `@latest` へ書き換える移行案内を README（英語・日本語・韓国語・中国語）に追加しました。

## 1.0.5 — 2026-11-02

- 起動時にGoogle API全体を読み込まず、Android Publisher APIだけを読み込むよう改善しました。
- Appleスクリーンショットの分割アップロードで画像の重複読み込みを削減しました。
- Google商品の価格変換を共通化し、大きな金額の精度を維持しました。
- 認証情報の読み込みと依存関係を整理しました。


Git のバージョン記録・コミット差分と既存の変更履歴をもとに、確認できた版ごとの変更点をまとめています。「Git 記録日」は公開日ではありません。番号の欠番だけから未確認のリリースは補っていません。

## [1.0.4] — 2026-09-12

- 対応環境を Node.js 22 以上へ統一。Node.js 18・20 を使用している場合は、更新前に Node.js をアップグレードしてください。
- App Store の既存審査下書きを指定し、アプリ本体と購読などの項目をまとめて提出できるようにしました。
- 審査提出の応答が途切れても自動で取り消さず、同じ下書きIDで提出済み状態を確認できるようにしました。
- 下書きのアプリ・プラットフォーム・バージョンの不一致と空のIDを拒否し、意図しない提出を防ぎます。

## [1.0.3] — Git 記録日: 2026-09-01

- アプリ公開操作の安全性と対応機能を拡張する

出典: [版の記録](https://github.com/1llum1n4t1s/KG.app-publish-mcp/commit/2521cc27c17e2cf2ead09aedebf928b181755740) / [変更差分](https://github.com/1llum1n4t1s/KG.app-publish-mcp/compare/a9a95d85418bd4b4cdf3a9c1dee960061511c071...2521cc27c17e2cf2ead09aedebf928b181755740)。

## [1.0.2] — Git 記録日: 2026-09-01

- Docker の実行環境を Node.js 26 へ更新し、npm パッケージを公開。

出典: [版の記録](https://github.com/1llum1n4t1s/KG.app-publish-mcp/commit/a9a95d85418bd4b4cdf3a9c1dee960061511c071) / [変更差分](https://github.com/1llum1n4t1s/KG.app-publish-mcp/compare/e0c6b88bd9ab9460feb71bd0701c46c83a82e4a1...a9a95d85418bd4b4cdf3a9c1dee960061511c071)。

## [1.0.1] — Git 記録日: 2026-08-09

- 画像MIME判定とリリース上書きガードを追加
- Google OAuth フローのESM互換性・Windows起動・権限を修正
- 価格設定・配信地域・スクリーンショットcommitを現行API仕様へ修正

出典: [版の記録](https://github.com/1llum1n4t1s/KG.app-publish-mcp/commit/e0c6b88bd9ab9460feb71bd0701c46c83a82e4a1) / [変更差分](https://github.com/1llum1n4t1s/KG.app-publish-mcp/compare/9749d8d352872321941e351c58dffb55fe93fa6b...e0c6b88bd9ab9460feb71bd0701c46c83a82e4a1)。

## [1.0.0] — Git 記録日: 2026-08-08

- パッケージバージョンを 1.0.0 へ変更。機能変更はありません。

出典: [版の記録](https://github.com/1llum1n4t1s/KG.app-publish-mcp/commit/282d59a42b25240ba8732244245c88e6edb9cddc) / [変更差分](https://github.com/1llum1n4t1s/KG.app-publish-mcp/compare/95d958523a536486e28e3a44781e5b30fdce56e2...282d59a42b25240ba8732244245c88e6edb9cddc)。

## [0.4.1] — Git 記録日: 2026-08-06

- 上流の変更履歴。一回払い商品の更新パラメーターを型定義に対応させ、型検査を改善。

出典: [版の記録](https://github.com/1llum1n4t1s/KG.app-publish-mcp/commit/9749d8d352872321941e351c58dffb55fe93fa6b) / [変更差分](https://github.com/1llum1n4t1s/KG.app-publish-mcp/compare/1bc6fab9539cf310e5ac8e0dcd6918d2cceb098f...9749d8d352872321941e351c58dffb55fe93fa6b)。

## [0.4.0] — Git 記録日: 2026-08-06

- 上流の変更履歴。googleapis を更新し、App Store Connect・Google Play の収益化ツールを追加。審査取り消し処理を修正。

出典: [版の記録](https://github.com/1llum1n4t1s/KG.app-publish-mcp/commit/1bc6fab9539cf310e5ac8e0dcd6918d2cceb098f) / [変更差分](https://github.com/1llum1n4t1s/KG.app-publish-mcp/compare/282d59a42b25240ba8732244245c88e6edb9cddc...1bc6fab9539cf310e5ac8e0dcd6918d2cceb098f)。

## [0.3.4] — Git 記録日: 2026-08-08

- TypeScript、Node.js 型定義、Google API・認証ライブラリ、Zod を更新。

出典: [版の記録](https://github.com/1llum1n4t1s/KG.app-publish-mcp/commit/95d958523a536486e28e3a44781e5b30fdce56e2) / [変更差分](https://github.com/1llum1n4t1s/KG.app-publish-mcp/compare/3d47672984a104c879239d928109654c57dc859e...95d958523a536486e28e3a44781e5b30fdce56e2)。

## [0.3.3] — Git 記録日: 2026-08-04

- create subscriptions + activate base plans (#3)

出典: [版の記録](https://github.com/1llum1n4t1s/KG.app-publish-mcp/commit/3d47672984a104c879239d928109654c57dc859e) / [変更差分](https://github.com/1llum1n4t1s/KG.app-publish-mcp/compare/6ba2255dfcd6b406096501cda440ccd26716bbc5...3d47672984a104c879239d928109654c57dc859e)。

## [0.3.2] — Git 記録日: 2026-08-04

- Apple の審査提出 API、Google Play のレビューページ取得を更新し、紹介動画の設定に対応。

出典: [版の記録](https://github.com/1llum1n4t1s/KG.app-publish-mcp/commit/6ba2255dfcd6b406096501cda440ccd26716bbc5) / [変更差分](https://github.com/1llum1n4t1s/KG.app-publish-mcp/compare/8e48b5d18844cfd034448f44dda017c8dc651080...6ba2255dfcd6b406096501cda440ccd26716bbc5)。

## [0.3.1] — Git 記録日: 2026-03-20

- bump version to 0.3.1 for MCP Registry publish
- add createSandboxServer for Smithery registry
- Add mcpName to package.json and server.json for official MCP Registry
- Add smithery.yaml for Smithery registry listing
- add agent-first distribution files (llms.txt, templates, when-to-use)

出典: [版の記録](https://github.com/1llum1n4t1s/KG.app-publish-mcp/commit/8e48b5d18844cfd034448f44dda017c8dc651080) / [変更差分](https://github.com/1llum1n4t1s/KG.app-publish-mcp/compare/8941d6e8127667443db274ace494de219fb216f8...8e48b5d18844cfd034448f44dda017c8dc651080)。

## [0.3.0] — Git 記録日: 2026-03-19

- add MCP prompts, resources, and MIT LICENSE for LobeHub compliance

出典: [版の記録](https://github.com/1llum1n4t1s/KG.app-publish-mcp/commit/8941d6e8127667443db274ace494de219fb216f8) / [変更差分](https://github.com/1llum1n4t1s/KG.app-publish-mcp/compare/2e3ec6819819af6639e89226038ff2d9eb18e952...8941d6e8127667443db274ace494de219fb216f8)。

## [0.2.0] — Git 記録日: 2026-03-19

- auth.js main() guard to prevent process.exit when imported
- add OAuth + auto-token auth for Google Play API
- add npm publish metadata (repository, files, engines)
- add 30 missing Apple API tools

出典: [版の記録](https://github.com/1llum1n4t1s/KG.app-publish-mcp/commit/2e3ec6819819af6639e89226038ff2d9eb18e952) / [変更差分](https://github.com/1llum1n4t1s/KG.app-publish-mcp/compare/3307466af5b6bc3653acc367a9a99ee53a7dfd5c...2e3ec6819819af6639e89226038ff2d9eb18e952)。

## [0.1.0] — Git 記録日: 2026-02-16

- implement unified MCP server for App Store Connect & Google Play

出典: [版の記録](https://github.com/1llum1n4t1s/KG.app-publish-mcp/commit/3307466af5b6bc3653acc367a9a99ee53a7dfd5c)。
