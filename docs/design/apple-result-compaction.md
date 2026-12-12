# Apple 応答の整形と秘匿

App Store Connect は各リソースに `links.self`、各関連に `links.{self,related}` を付ける。どのツールも入力に使わず、一覧の応答を数倍に膨らませてアシスタントの文脈を消費するだけだったため、共通登録（`src/index.ts`）が `src/apple/compact.ts` の `compactJsonApi` で整形する。

- `data`・`included` のリソースと関連ごとの `links`、空になった関連を除く。
- リソースの `type`/`id`/`attributes`、関連の `data`・`meta`、最上位の `links`・`meta`（`links.next` などのページング）は残す。
- JSON:API と認識できない結果と、Google の結果は変えない。
- `demoAccountPassword` は、空でない値を `<redacted>` に置き換える（空・null はそのまま）。全応答経路とエラー文の引用に適用し、審査用パスワードを会話へ出さない。

ハンドラーは生の応答を受け取るので、内部のページング（`links.next` の追跡など）は影響を受けない。
