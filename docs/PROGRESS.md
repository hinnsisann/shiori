# 進捗

最終更新: 2026-12-11。仕様の正本は [SPEC.md](SPEC.md)（2.0 Thought Ocean）に、優先改修仕様 [SPEC_REV2.1.md](SPEC_REV2.1.md)（Living Thought Space）と [SPEC_REV2.2.md](SPEC_REV2.2.md)（専用領域・連続空間、**最優先**）を加えたもの。Phase ごとの記録は [REV2.1_PHASES.md](REV2.1_PHASES.md)・[REV2.2_PHASES.md](REV2.2_PHASES.md)。V1 の仕様は [history/](history/) に保管。

## 現在地

**2026-12-13**：[SPEC_STUDIO.md](SPEC_STUDIO.md)（思考空間・シナプス・構想スタジオ）を実装し、90fbc6e として push・GitHub Pages に公開した（公開版のバンドルがローカルのビルドと sha256 で一致）。左のタブで同じデータの 3 つの見え方を切り替える。記憶は付箋。シナプスは接続を線の形で示す関係の地図（承認・拒否・種類と理由の編集・手動接続・解除）。構想スタジオはホーム・作業台・構想の編集。未実装：外部情報の探索、PDF 出力。未確認：AI 候補の承認の画面操作、大量データでの速度、実機、初心者評価。

**2026-12-12**：技術仕様 [CREATIVE_CRAFTING_SPEC_2.3.md](CREATIVE_CRAFTING_SPEC_2.3.md) を採用し、先行実装との差分（形式別 Ready、成果物名と JSON、必須材料、部分採用、AI 形式変換、この思考を材料にする、構想・創作準備の表示、生成器の一覧、探索の上限と公平性）を実装し、447e0aa として push・GitHub Pages に公開した（公開版のバンドルがローカルのビルドと sha256 で一致）。受け入れ試験は CREATIVE_TEST_REPORT.md の先頭。**Creative Crafting 全体はまだ完成ではない**：Phase 7（MIDI・SVG・画像・音声の生成器）は未実装、実機・IME・初心者評価は未実施。

**Rev.2.3 Creative Crafting** を Phase 0〜7 まで実装し、b1ae600 として push・GitHub Pages に公開した（公開版のバンドルがローカルのビルドと sha256 で一致）。仕様 [CREATIVE_CRAFTING_REV_2_3.md](CREATIVE_CRAFTING_REV_2_3.md)、記録 [REV2.3_PHASES.md](REV2.3_PHASES.md)、試験 [CREATIVE_TEST_REPORT.md](CREATIVE_TEST_REPORT.md)（71 項目：PASS 66（多くは範囲つき）、NOT RUN 5）。

| Rev.2.3 | 状態 |
| --- | --- |
| 作業台（材料・役割・12 レシピ・13 形式・意図・三方向） | ローカル確認＋自動 |
| AI なしの手動案 → 構想・実行準備 → 資料 → GO | ローカル確認 |
| 実 AI の三方向生成・引用検証 | 実モデルで深化・飛躍を確認（融合は未完了） |
| 創造的属性・自発探索 | 実モデルで 1 件ずつ確認 |
| 13 形式の L1 資料と manifest | 自動 |
| L2/L3（画像・音声・MIDI・PDF） | 未実装 |

## 未完了の MUST / 次の作業

1. 公開版の作業台をユーザーの環境（Windows）で確認してもらう。
2. Rev.2.3 の未確認：実モデルの融合方向・「残して作り直す」・方向ごとの差の改善（このモデルでは差が小さい）、200% ズーム／キーボードのみ／IME、1 万件の性能、初心者評価。
3. 創作ノードのプレビューが枠で切れる（大きさの算出に中身を含める）。
4. 公開版での動作をユーザーの環境（Windows・iPhone）で確認してもらう。
5. Rev.2.2 の未実装: 10 章 AI によるバックグラウンド準備、06.3 遠方の領域の方向表示（任意）。詳細は REV2.2_PHASES.md。
6. Rev.2.2 で画面未確認: 複数選択からの作業場、単独メモからの構想、変更後の実 AI 動作、実データでの移行。
7. 実機確認: Windows の Edge／Chrome でトラックパッド・ピンチ・日本語 IME・キーボードのみの操作、iPhone Safari、PC⇔iPhone 同期。
8. AI の速度: qwen3:14b で 1 判定 2〜3 分。既存約 120 件の分析に数時間。小さいモデルや埋め込みモデルの導入はダウンロードを伴うためユーザーの判断。
9. 構造の近さの実候補、意味検索（埋め込み未導入）を画面で未確認。
10. 構想は検索の対象外（記憶だけを探す）。構想へは空間で移動するか、出典の記憶から辿る。
11. 描画のフレーム時間（1,000／10,000 件）を未測定。計算部分は TEST_REPORT に記録。`relatedAnchor` は 10,000 件で約 0.1 秒。
12. 公開版から AI を使うには Ollama 側で `OLLAMA_ORIGINS` に公開 URL を許可する（README）。

## 阻害要因

- iPhone 実機・Windows のトラックパッド操作・会場ネットワークはこの環境から操作できない。
- ローカル LLM の速度（qwen3:14b で 1 判定 約3分）。
- 埋め込みモデルが未導入。
