# 認証モデル

- Apple は `APPLE_KEY_ID`・`APPLE_ISSUER_ID`・`APPLE_P8_PATH` がそろったときだけ接続する。JWT は ES256 で有効期間19分（App Store Connect は20分ちょうどを拒否する）とし、期限の1分前まで再利用する。`APPLE_VENDOR_NUMBER` は任意で、設定の有無を `app-publish://config` に出すだけ（使うツールはまだ無い）。
- Google の認証情報は `GOOGLE_SERVICE_ACCOUNT_PATH`、`GOOGLE_CLIENT_ID`＋`GOOGLE_CLIENT_SECRET`＋`GOOGLE_REFRESH_TOKEN` の完全な組、保存済みのユーザー別 OAuth トークン（`~/.app-publish-mcp/google.json`）の順に選ぶ。OAuth の環境変数が一部だけでも保存トークンへフォールバックする。保存トークンが無い・読めない・壊れている・不完全なら使えないものとして扱う。
- 認証情報が無くてもツールは一覧から消えない。未設定のプラットフォームのツールを呼ぶと MCP エラーを返す。1つのインストールで両方を公開し、片方だけ設定できるようにするため。
- `app-publish://config` は接続状態・認証方式・マスクした Apple の識別子・ツール数を返し、秘密鍵やトークンは返さない。接続状態はクライアントを構成できたことを示し、上流の認証成功は意味しない。
- `auth google`（`src/auth.ts`）は localhost のコールバックで OAuth を行い、保存トークンだけを書く。保存先はリポジトリの外で、可能なら所有者のみの権限にする。
