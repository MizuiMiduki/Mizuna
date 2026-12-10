# Mizuna UI Design & Quality Guidelines

UI の見た目・操作感・モバイル表示の品質を維持するため、UI を変更・追加する際は以下の規約を必ず守ってください。

## 1. ボタンスタイルとアクション行の統一
- モーダルやダイアログ内のボタンは手組みせず、共通コンポーネント（`ModalActions`）または統一クラスを使用する。
  - 確定・保存・作成：`mizuna-btn mizuna-btn-primary`
  - キャンセル・閉じる：`mizuna-btn mizuna-btn-outline`（テキストのみの `mizuna-btn-text` は使用しない）
  - 削除などの破壊的操作：`mizuna-btn mizuna-btn-danger-outline`（補助行では `mizuna-btn-sm` を併用）
- 3つ以上のアクションを持つモーダル（例：削除 / 加工 / キャンセル / 保存）は、**左グループ（補助・破壊的操作）**と**右グループ（キャンセル・保存）**に分け、右グループは `flex-wrap: nowrap` として**狭いスマホ画面幅（360px）でも「キャンセル」と「保存」が縦に並ばない**ようにする。

## 2. 狭いモバイル画面幅（360×800）でのレイアウト保証
- コンポーネントやモーダルを追加・修正するときは、横幅 360px を基準に折り返し・はみ出し（`scrollWidth > innerWidth`）が起きないか確認する。
- `<label>` 要素の内部に別の操作ボタンやテキスト入力欄（インラインフォルダ作成など）を入れない（クリック時に `<select>` や別入力へフォーカスが転送されるのを防ぐため、`<div>` コンテナを使う）。

## 3. 角丸・ボーダー・ガラス効果の描画ルール
- `border-radius` と `backdrop-filter` / `border` / `overflow` を組み合わせる要素は、縁が 2 色に分離したりちらついたりしないよう、`background-clip: padding-box` や単一の合成レイヤー設定を確認し、二重の半透明ボーダーを重ねない。

## 4. 戻るボタン（履歴スタック）の整合性
- モーダル・ライトボックス・フルスクリーンエディタ（画像加工など）を新しく追加・開閉する場合は、必ず `pushModalBackHandler`（`src/utils/modalHistory.ts`）へ登録し、Android の戻るボタンやブラウザバックで背後の画面へ誤遷移しないようにする。
- 編集・確認系モーダルの「閉じる／キャンセル」では、必要に応じて元の詳細モーダルに戻るか、履歴スタックを正しくクリーンアップする。

## 5. ブランチ作成時のバージョン同期
- 新しいリリースブランチ（例：`6.4.0`）を作成したら、`package.json` の `version` および `src/config/mizunaOptions.ts` のフォールバックバージョンも同じバージョンに更新する（`vite build` で `public/sw.js` と `public/version.json` にも自動反映される）。

## 6. 変更後の検証手順
UI を変更したら、以下を実行してすべてパスすることを確認する。
1. `./node_modules/.bin/tsc --noEmit`
2. `./node_modules/.bin/vitest run`（`tests/uiConsistency.test.ts` を含む）
3. `./node_modules/.bin/vite build`
4. `node scripts/ui-audit.mjs`（ローカル Chrome を使った 360px モバイル幅レイアウト検査）
