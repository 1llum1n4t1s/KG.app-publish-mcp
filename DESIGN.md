# システム設計

## 目的

`@kagayoi/app-publish-mcp` は App Store Connect と Google Play Console の操作を1つの MCP サーバーで公開する。stdio で動き、npm レジストリから Bun 実行ファイル（`#!/usr/bin/env bun`）として配り、起動時の認証情報に応じて各プラットフォームを独立に使えるようにする。

## 構成と境界

| 構成要素 | 責務 | 境界 |
| --- | --- | --- |
| `src/cli.ts` | サーバー起動か `auth google` かを選ぶ | プラットフォーム API の処理を持たない |
| `src/index.ts` | MCP サーバーを組み立て、ツール・プロンプト2件・リソース2件を登録し、結果とエラーを MCP の内容へ変換する | stdio と共通の MCP 動作を持つ |
| `src/tool-def.ts` | 両レジストリ共通の `ToolDef<C>` 型 | 型のみ |
| `src/apple/tools.ts` / `src/google/tools.ts` | Zod の入力スキーマ、ツール名・説明、ハンドラー | 通信や認証情報ではなくクライアントに依存する |
| `src/apple/client.ts` | ES256 の短命 JWT を作り、Apple API の要求とアップロードを行う | `.p8` をローカルで読む。MCP の整形は持たない |
| `src/apple/compact.ts` | Apple の結果から `links` を除き、`demoAccountPassword` を伏せる | 純粋関数。Google の結果は通らない |
| `src/google/client.ts` / `errors.ts` | Android Publisher v3 の操作と、未設定・API 失敗の文面 | サービスアカウントか OAuth を受け付ける |
| `src/auth.ts` | Google OAuth を行い保存トークンを書く | `~/.app-publish-mcp/google.json` だけに書く |
| `src/i18n.ts` + `src/locales/` | 人が読む文章を9言語で返す | アシスタントへ返す文章は英語のまま |

レジストリは Apple 78件・Google 47件のツールを持つ。プロンプトは `app_release_checklist`・`app_store_optimization`、リソースは `app-publish://config`・`app-publish://supported-platforms`。npm の tarball には `dist`（`dist/locales` を含む）、`package.json`、`LICENSE`、各言語の README が入る。

## 実行時のデータの流れ

1. MCP ホストが `bun x --bun @kagayoi/app-publish-mcp@latest` で起動し、stdin/stdout で通信する。
2. 初期化でパッケージ情報と認証の環境変数を読み、使えるクライアントを作る。
3. 全ツールを登録し、MCP SDK が Zod スキーマで引数を検証してからハンドラーを呼ぶ。
4. クライアントが参照されたローカルファイルを読み、公式 API を HTTPS で呼ぶ。
5. 成功値はインデント付き JSON テキストで返す（Apple は先に整形する）。例外は `isError: true` のテキストに変え、診断は stderr へ出す。

Google の edit 系の操作は `editId` を受け渡し、呼び出し側が作成・変更・検証・確定か削除を明示する。レビューと収益化は対応する直接のエンドポイントを使う。

詳細は次を参照する。

- 審査提出の2つの所有経路と失敗時の境界: [docs/design/apple-review-submission.md](docs/design/apple-review-submission.md)
- Apple 応答の整形とパスワードの秘匿: [docs/design/apple-result-compaction.md](docs/design/apple-result-compaction.md)
- 認証情報の優先順位と部分設定: [docs/design/authentication.md](docs/design/authentication.md)
- 表示言語の解決順: [docs/design/display-language.md](docs/design/display-language.md)
- npm 公開の起動条件・検証・署名: [docs/design/package-publication.md](docs/design/package-publication.md)

## 不変条件

- ツール名は公開 API。各ツールはちょうど1つのレジストリに属し、共通の登録処理は1か所にまとめる。
- MCP の stdout はプロトコルのメッセージだけにする。
- アシスタントへ返す文章（ツールの説明・エラー）は英語。翻訳は人が読む文章だけ。
- `dist/`・`.env`・`.p8`・サービスアカウントの鍵・保存トークンは Git に入れない。
- npm の版がサーバーの実行時の版になる。
- Apple の一覧ツールは `links.next` の URL も受け取るが、使うのは `cursor` の値だけでその URL へは要求しない。App Store Connect の JWT を別ホストへ送らないためである。
- ローカルファイルのアップロードは呼び出し側が許可した入力。Apple のスクリーンショットは1回だけ読み、そのバイト列を予約サイズ・各アップロード操作・チェックサムに使う。返された URL には App Store Connect の JWT を付けない。

## 採用した設計判断

- **stdio と npm（`bun x`、Bun のみ）での配布:** 常駐の Web サービスなしで MCP ホストに対応できる。プロセスの寿命と認証情報はホストが持つ。
- **Zod による宣言的なレジストリ:** 一覧の情報・検証・ハンドラーをまとめ、登録とエラー処理を共有する。代わりに大きな2つのファイルはカテゴリで整理し続ける必要がある。
- **知らない引数は入力エラー:** 共通登録がスキーマを strict にし、入れ子のオブジェクトは `z.strictObject` で定義する。綴り違いや未対応の指定を黙って捨てると、効いていないのに成功に見えるためである。代わりに、余分な引数を送るクライアントは失敗する。
- **公式 API の薄いクライアント:** プラットフォームの意味を保ち、ブラウザー操作を避ける。Google の edit や Apple のアップロード操作の違いは呼び出し側に見える。Google は Android Publisher のファクトリーだけを読み込み、起動を軽くする。
- **複数の Google 認証方式:** 自動化にはサービスアカウント、利用者の権限には OAuth を使う。保存トークンはローカルに状態を持つため、リポジトリ外に置く。
- **テキストの JSON 結果:** 異なる上流の応答を一様に返す。構造が要るクライアントはテキストを解析する。

開発の手順と制約は [AGENTS.md](AGENTS.md)、利用方法は [README.md](README.md) にある。
