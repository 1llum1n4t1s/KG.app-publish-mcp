# パッケージ公開の境界

## 起動条件と版の照合

`.github/workflows/npm-publish.yml` は、`main` のコミットに付けた軽量タグ `vX.Y.Z` の push か、既存タグを `--ref` に指定した手動実行（再実行のみ）で動く。タグ参照であること、厳密な `vX.Y.Z` 形式、実行コミットを指す軽量タグ、既定ブランチの祖先のコミット、`v<package.json の version>` との一致を必ず確かめる。C# の公開処理も `GITHUB_REF_TYPE == tag` と `GITHUB_REF_NAME == v<version>` を再確認する。

## 構築と検証

公開先の正規のコミットを、ネイティブの git と一時的な HTTP 認可ヘッダーで取得する。公式の Bun 1.4.5 Linux アーカイブを固定の SHA-256 で確かめて入れ、Node ベースの Action は使わない。依存は `bun.lock`（テキストのロックファイル）が正本で、`package-lock.json` は管理しない。lint・`test`・`test:stdio` が失敗したら公開しない。

`bun pm pack` の tarball を `scripts/verify-bun-package.ps1` が検査する（エントリーの種類・名前・重複・期待するバイト列、CLI の実行属性と bun の shebang、manifest、版の一致、SHA-512）。公開は作業ツリーを再パックせず、検証済みの同じ tarball を使う。

依存の検証（PR と `main` への push ごと）も GitHub 提供の ubuntu-latest で同じ Bun を使い、同じ検査に加えて `scripts/verify-packaged-bun.mjs` を流す。これは tarball を `bun add` で入れ、利用者と同じく `.bin` のシムを起動し、見つかったツールを README の Features 表と照合し、`test/fixtures/network-guard.mjs` で外向き通信を塞いで Apple 審査のフィクスチャーを動かす。ガードは `Bun.fetch`・UDP・WebSocket・`node-fetch` を塞げない。製品の経路（Apple の `fetch`、Google の認証付き gaxios 8.x）は塞ぐが、googleapis-common 配下の認証なし gaxios 7.x は抜けうる。この導入はレジストリから範囲を解決するので、版が `bun.lock` と違うことがある。

## 公開

npm Trusted Publishing（GitHub OIDC）を使い、provenance のためにクラウドのランナーで構築する。保存した npm トークンは使わない。C# の公開処理は OIDC をパッケージ専用の短命トークンに交換し、cosign 3.1.6 で SLSA v1 provenance に署名する。バイナリのハッシュ、上流の署名、署名対象、ワークフローの身元、発行者、アーカイブのダイジェストをアップロード前に確かめる。既存の版は完全性が同一で、レジストリの provenance が有効であることを求める。PUT の成功ヘッダーを受理とみなし、本文の解析や公開の伝播は待たない。結果が不明なら PUT を再試行せずに失敗する。ソースのハッシュごとの名前空間で PowerShell の再読み込みの境界を保つ。ワークフローのファイル名と手動実行の条件は変えないので、既存の Trusted Publisher の登録がそのまま使える。
