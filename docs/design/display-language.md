# 表示言語

人が読む文章（CLI の出力、起動時の診断、OAuth のブラウザー画面）は `src/i18n.ts` と `src/locales/<tag>.json` の9言語で出す。テストで切り替えられるよう、言語は呼び出しごとに解決する。

- CLI と起動時の診断: `APP_PUBLISH_MCP_LANGUAGE` → `LC_ALL` → `LC_MESSAGES` → `LANG`（空・`C`・`POSIX` は飛ばす）→ OS のロケール → 英語。
- OAuth のコールバック画面: ブラウザーの `Accept-Language` → 英語。
- キーが無ければ英語、それも無ければキー自体を返す。全辞書は同じキーとプレースホルダーを持ち、`test/localization.test.ts` が確かめる。

MCP のツール名・説明・スキーマ・アシスタントへ返すエラーは英語のまま。ストア掲載の `locale`/`languageCode` 引数は API のデータで、表示言語ではない。利用者向けの設定は [README.md](../../README.md#3-google-credentials) にある。
