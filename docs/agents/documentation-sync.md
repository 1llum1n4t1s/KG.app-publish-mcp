# ドキュメントと翻訳の同期

- ツール・プロンプト・リソース・設定の環境変数・パッケージ名・インストールコマンドが利用者から見て変わったら、同じ変更で `README.md` と該当する公開メタデータ（`server.json`・`smithery.yaml`・`glama.json`・`llms.txt`）を直す。README の Features 表はパッケージ検証でツール一覧と照合される。
- `README.md`（英語）が正本。変えたら同じ変更で `README.ja.md`・`README.zh-CN.md`・`README.zh-TW.md`・`README.ko.md`・`README.es.md`・`README.fr.md`・`README.de.md`・`README.pt-BR.md` も直し、全ファイルの1行目に9言語の切り替え行を保つ。コマンド・パス・設定キー・環境変数名・製品名・URL・パッケージ名は訳さない。
- MCP のツール名・説明・入力スキーマの文・アシスタントへ返すエラーは英語のまま。人が読む文章（CLI の出力、起動時やエラーの表示、OAuth のブラウザー画面）を足すときは、全 `src/locales/<tag>.json` に同じキーと `{name}` プレースホルダーで加え、`test/localization.test.ts` を流す。英語の文面を確かめるテストは `APP_PUBLISH_MCP_LANGUAGE=en` を設定する。言語の解決順は [display-language.md](../design/display-language.md)。
