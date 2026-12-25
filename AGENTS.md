# リポジトリの作業規約

このリポジトリは stdio MCP サーバー `@kagayoi/app-publish-mcp` を提供する。実行時の境界や認証を変える前に [DESIGN.md](DESIGN.md) を読む。

## 構成

- `src/index.ts` がサーバーを組み立て、ツール・プロンプト・リソースを登録し、stdio を持つ。`src/cli.ts` は通常起動か Google OAuth コマンドかを選ぶ。
- `src/apple/`・`src/google/` はプラットフォームごとのクライアントと宣言的なツール一覧。API の通信は `client.ts`、MCP のスキーマとハンドラーは `tools.ts` に置き、共通の `ToolDef<C>`（`src/tool-def.ts`）を使う。Apple の結果は `src/apple/compact.ts` で整形・秘匿される。
- `src/i18n.ts` と `src/locales/<tag>.json` が人向けの文章を9言語（ja, en, zh-CN, zh-TW, ko, es, fr, de, pt-BR）で持つ。
- `test/` は Bun のテスト、`test/fixtures/` は審査・アップロードのフィクスチャーと通信遮断（`network-guard.mjs`）。
- `scripts/` はパッケージ検証（`verify-bun-package.ps1`・`verify-packaged-bun.mjs`）と C# の npm 公開処理。
- `server.json`・`smithery.yaml`・`glama.json`・`llms.txt` は公開メタデータ、`.github/workflows/npm-publish.yml` が npm の公開経路。

## 開発の規則

- 製品は Bun だけで動く（`bun x --bun @kagayoi/app-publish-mcp@latest`、shebang は `#!/usr/bin/env bun`）。Node.js と `npx` は対象外。依存の正本はコミット済みの `bun.lock` で、`package-lock.json` は管理しない。`package.json` の `engines`（`bun >=1.4.5`）を保ち、CI の固定版 Bun（1.4.5）と合わせる。ソースは厳格な ESM の TypeScript で、`dist/` は追跡しない。
- stdout は MCP のプロトコル専用。起動時や診断のメッセージは stderr へ出す（stdout を汚すとクライアントが壊れるため）。
- ツールは `ToolDef` として足し、`appleTools` か `googleTools` に入れる。登録・JSON 整形・エラー変換は `src/index.ts` に任せる。
- ツールの入力では、入れ子のオブジェクトを `z.strictObject` にする（知らない引数を黙って捨てないため。最上位は `src/index.ts` が strict にする）。Apple の一覧ツールには `pageFields` と `pageParams` を使う（`cursor` の扱いを揃え、JWT を応答内の URL へ送らないため）。
- 認証情報の優先順位と部分設定の挙動（DESIGN 参照）を保つ。`.p8`・サービスアカウントの JSON・OAuth トークン・認証値はコミットしない。
- 利用者に見える変更では README と公開メタデータ、9言語の README とロケール辞書を同じ変更でそろえる。詳しくは [docs/agents/documentation-sync.md](docs/agents/documentation-sync.md) を読む。

## 検証とリリース

変更後は lint・test・build・`test:stdio`・pack・パッケージ検証・`git diff --check` を流す。実行時・プロトコル・公開処理の変更では追加の確認があり、リリースは `package.json`・`server.json`・軽量タグ `v<version>` の一致が必要になる。手順と理由は [docs/agents/release-validation.md](docs/agents/release-validation.md) を読む。
