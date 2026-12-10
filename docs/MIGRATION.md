# 移行（MIG-01..03）

V1（本棚版）から 2.0（Thought Ocean）への移行は **追加のみ** で行う。既存のデータベースを削除・作り直さない（`deleteDatabase` を使わない）。

## 何が変わるか

| 対象 | V1 | 2.0 | 方法 |
| --- | --- | --- | --- |
| IndexedDB `shiori` | Dexie version 1 | version 2 | ストアを追加するだけ。既存ストアの定義・内容は変更しない |
| 配置 | なし（本棚は日付から算出） | `placements`（端末ローカル） | 初回表示時に `placeMissing` が欠けている分だけ決定的に配置し、`bulkAdd` で追加。既存の配置は上書きしない |
| 作業場のカード | 板ごとの独立座標 | 作業場ラベル左上からの相対座標 | 値はそのまま。作業場の場所（ラベル）がワールドに置かれ、カードはその相対位置に描かれる |
| 関係の種類 | related / similar / basis / transfer / development | unknown / similarity / principle / complement / analogy / contrast / evolution / context | 保存値は書き換えない。読む時に `relationKind()` で対応付ける |
| 構想 | 状態5種・項目 | 状態に「提案」「保管」、項目に「仮説」「検証方法」を追加 | 既存値はそのまま有効 |
| AI | なし | `profiles` / `vectors` / `candidates` / `jobs`（端末ローカル） | 空で作成。承認された候補だけが同期される関係（origin `ai`）になる |
| 設定 | theme など | `ai`、`showAllLinks` を追加 | 既定値と合成して読む。theme は残るが使われない |

追加されたストア：`placements, candidates, profiles, vectors, jobs`。いずれも同期対象外（変更ログに載らない）。

## 確認方法

- 自動試験 `packages/storage/src/storage.test.ts`「migration (T01)」: V1 の生 Dexie DB を作り、2.0 で開いて version 2 になること、メモ・関係・下書きが一致すること、再度開いても重複しないことを確認する。
- 自動試験 `packages/core/src/ocean.test.ts`: 旧作業場が残り、カードがメモと重ならないこと、後から来たメモが既存の位置を動かさないこと。
- 復元: 2.0 のバックアップは `placements` を含む。取り込み時は手元に無い配置だけを追加し、既存の配置は上書きしない。V1 のバックアップ（`placements` なし）も取り込める。

## 戻す場合

V1 のコードは version 2 の DB を開けない（Dexie の仕様）。戻す必要がある場合は、2.0 で「バックアップ」を書き出し、V1 で新しいブラウザプロファイルに取り込む。2.0 で追加された配置・AI の記録は V1 では使われない。

## デモ空間

デモは別のデータベース `shiori-demo` に置く（設定 > デモ空間）。V1 で同じ DB に追加したデモメモ（`demo: true`）は、設定の「この空間のデモデータを削除」でまとめて削除できる。
