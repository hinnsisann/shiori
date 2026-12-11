# Rev.2.3 Phase 記録

仕様: [CREATIVE_CRAFTING_REV_2_3.md](CREATIVE_CRAFTING_REV_2_3.md)（実行指示 [IMPLEMENT_REV_2_3.md](IMPLEMENT_REV_2_3.md)）。判断は [DECISIONS.md](DECISIONS.md)、試験は [CREATIVE_TEST_REPORT.md](CREATIVE_TEST_REPORT.md)。

## Phase 0：現状調査・バックアップ・移行計画

- 保存: Dexie（IndexedDB）。同期とバックアップは変更履歴（changes）が正本で、placement は端末ごと（バックアップに含む）。AI の派生物（profiles・vectors・jobs・candidates）は端末ごとで同期しない。
- AI: `OllamaAdapter.generateStructured`（localhost のみ、JSON スキーマ指定）、`verifyQuote`（一か所だけの完全一致）、ジョブ（lease・再試行 2/8/30 秒）。この PC では Ollama に qwen3:14b と gemma3:4b がある。
- 作業場: Rev.2.2 の領域（placement variant `workshop`）とカード（参照）。構想: Concept（`sections`・状態は計算）。開始資料: `buildConceptFiles`。
- 移行計画: Dexie の版 3 で表を追加するだけ（既存の行は書き換えない）。新しい項目はすべて省略可能（`workspace.craft`、Concept の `form` など）。既定のレシピ 12 種と形式 13 種はコード内の定数で、DB に書かない（ユーザーのデータに混ざらない）。回復手順: 設定のバックアップ（ZIP）から復元。版 3 の表もバックアップに含めた。
- 既存構想は `form` を付けずそのまま（2.2 の編集と判定）。推測で形式や ready を決めない。

## Phase 1：作業台と Harbor の実体

- 作業台を作業場の中の placement（`bench:<作業場ID>`）として置く。遠くでは Canvas の面と名前、近くで操作部品（DOM）。作業場をドラッグすると一緒に動く。
- 材料は作業場のレコード（`craft.ingredients`）に保存。追加は検索・この作業場の参照・候補・構想・自由記述（記憶として保存も可）・抜粋。同じ revision・抜粋・役割の重複は追加しない。外すのは参照だけで、直後に戻せる。

## Phase 2：レシピ 12 種・形式・手動案・分岐

- 12 のレシピ（05）と 13 の形式（06）をデータとして実装。融合・反転・類推と 5 形式をすぐ選べ、他は一操作で展開。
- 「自分で書く」で AI なしの案（題名・核心・形式の要素・最初の一歩）。「この発想を育てる」で構想・実行準備へ。分岐・形式を変えた分岐・別の案から要素の取り込み。

## Phase 3：創造層・実 AI クラフト・三方向・根拠検証

- 創造的属性の抽出（07、`creativeProfiles`）と、深化・融合・飛躍を別々のリクエストで生成（09.1）。引用・材料 ID・固定ブロックをアプリ側で検証（13.4）。

## Phase 4：自発探索・偏りの抑制・風化防止

- 4 つの候補プール（関連・補完・異分野・未活用）と、拒否した組み合わせの除外。許可（「AI に探索させる」）があるときだけ、入力中・変換中・移動中を避けて提案を置く。上限は 1 起動 3・1 日 10・未読 12。

## Phase 5：13 形式・育成・固定・独自レシピ／形式

- 構想・実行準備で形式ごとのプレビューと編集（中身のある要素だけ表示し「＋要素を追加」）。固定（残す）、並べ替え、分岐。独自レシピ（版つき）と独自形式（項目とファイル名）。

## Phase 6：Ready・GO・manifest

- Ready は「最初の一歩を始められるか」で判定。GO は形式ごとの言葉（描き始める・書き始める・作曲を始める・試作する・始める）。資料は Markdown と manifest（サイズ・sha256・revision）で、読み直して照合する。

## Phase 7：回帰

[CREATIVE_TEST_REPORT.md](CREATIVE_TEST_REPORT.md) を参照。

## 未実装・未検証

- L2/L3 の生成器（画像・音声・MIDI・PDF・外部制作環境）は未実装。資料に「生成していません」と明記する。
- 創造的な埋め込み（creative embedding）と cosine による重複判定は未実装（埋め込みモデル未導入）。
- 自発探索は 1 seed あたり 1 セット・1 方向（DECISIONS 参照）。
- 作業場ごとの介入モードの上書き（`modeOverride`）はデータのみで、切り替える画面はない。
- 外部 API（有料）の費用予約・予算は未実装（ローカルモデルのみ対応、外部送信なし）。
