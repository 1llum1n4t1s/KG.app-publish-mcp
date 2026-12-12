# 検証とリリースの手順

## 必須の検証

リポジトリのルートで実行する。pack と検証は build の後に行う（`test:stdio` が build する）。tarball と作業フォルダーはリポジトリの外に置き、終わったら片付ける。

```powershell
bun install --frozen-lockfile --no-save
bun --no-env-file --no-install --bun run lint
bun --no-env-file --no-install run test
bun --no-env-file --no-install --bun run build
bun --no-env-file --no-install run test:stdio
bun pm pack --quiet --destination <dedicated-absolute-work-path>
pwsh -NoProfile -File scripts/verify-bun-package.ps1 -PackageFile <tarball>
bun scripts/verify-packaged-bun.mjs <tarball> <empty-work-directory>
git diff --check
```

`verify-packaged-bun.mjs` は tarball を空のフォルダーへ `bun add` で入れ、`node_modules/.bin/app-publish-mcp` を stdio で起動し、見つかったツールを README の Features 表と照合し、外向き通信を塞いで Apple 審査のフィクスチャーを動かす。依存はレジストリから解決するので `bun.lock` と版が違うことがある。依存の CI（`.github/workflows/dependency-validation.yml`）も同じ検査を流す。

## 実行時・プロトコルの変更

自動テストを追加・更新し、ビルドした stdio サーバーを MCP クライアントで初期化して、影響する経路を許可されたアカウントか安全なフィクスチャーで動かす。`bun run test:stdio` は `test` と別に、認証情報もネットワークも使わずに次を確かめる。

- Apple 審査提出と応答欠落時の再試行（`test/fixtures/apple-review.mjs`）
- スクリーンショットのアップロードのバイト列、Google 商品の価格、保存トークンへのフォールバック（`test/fixtures/upload-pricing.mjs`）
- Apple 結果の整形とパスワードの秘匿（`test/fixtures/apple-compact.mjs`・`apple-redact.mjs`）

ほかの経路に影響するときは必要に応じて範囲を広げる。審査提出の所有と失敗の境界（[DESIGN の詳細](../design/apple-review-submission.md)）を保つ。

## 公開処理の変更

`pwsh -NoProfile -File scripts/Test-NpmPublisher.ps1 -WorkDirectory <dedicated-absolute-work-path>` も流す。C# の公開処理は PowerShell 7.4+ がメモリ内でコンパイルし、.NET SDK は要らない。テストはフィクスチャーの tarball、模擬の HTTP・cosign、localhost のリダイレクト確認を使う。空の作業フォルダーを使い、終わったら片付ける。新しい公開を試みてよいのは版の照会が 404 のときだけで、結果不明の PUT は自動で再試行しない。

## リリース

`package.json`・`server.json`・タグの版をそろえる。公開ワークフローは `main` のコミットに push した軽量タグ `v<version>`（release ブランチや GitHub Release は使わない）が `package.json` と一致することを求め、GitHub OIDC の Trusted Publishing で公開する。npm provenance の要件のため GitHub 提供の ubuntu-latest で動き、build と pack の前に lint・`test`・`test:stdio` を流し、失敗すれば公開しない。詳細は [package-publication.md](../design/package-publication.md)。
