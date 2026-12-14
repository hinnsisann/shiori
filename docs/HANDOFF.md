# ShiOri ソースコード引き継ぎメモ（2026-12-14 時点）

個人の外部記憶・思考空間。PC ブラウザ版とスマホ版があり、どちらも記憶を一枚の空間に置いて結ぶ（スマホは書く画面から始まる）。データは各端末の IndexedDB にだけ保存し、端末間は WebRTC で直接同期する。サーバーは持たない。

- 公開版: https://hinnsisann.github.io/shiori/ （GitHub Pages、静的配信のみ）
- リポジトリ: https://github.com/hinnsisann/shiori （`main` への push で自動公開）
- ライセンス: 未選択

## 動かし方

Node.js 20 以上（CI は 24）。

```powershell
npm ci
npm run dev
```

`http://localhost:5173/` を開く。最初は空。設定 → デモ空間で、別のデータベースにサンプルを開ける。
`npm run check` で lint・型検査・テスト（vitest、115 件）・ビルドを一括で実行する。ビルド結果は `apps/web/dist`。

## 構成

npm workspaces のモノレポ。TypeScript 約 17,000 行。

| 場所 | 役割 | 行数 |
| --- | --- | --- |
| `packages/core` | 型、検索、配置、カメラ、カレンダー集計、AI 結果の検証、創作支援のロジック。UI に依存しない | 約 4,100 |
| `packages/storage` | Dexie（IndexedDB）のスキーマと操作（`repo.ts`）、バックアップ ZIP の書き出し・取り込み | 約 1,300 |
| `packages/sync` | WebRTC 接続（`peer.ts`）、メッセージ分割（`link.ts`）、差分同期の手順（`session.ts`） | 約 900 |
| `apps/web` | React 19 + Vite の画面 | 約 11,000 |

`apps/web/src` の中:

| フォルダ | 内容 |
| --- | --- |
| `ocean/` | PC の思考空間。`Ocean.tsx` が画面全体（タブ、パネル、記録欄）を持つ。描画は Canvas と DOM の併用（`draw.ts`、`Nodes.tsx`） |
| `views/` | 構想スタジオ、カレンダーの各タブ（関係の地図は思考空間に統合） |
| `mobile/` | スマホ版（`MobileApp.tsx`）。書く画面と下の帯。空間・時間・構想は `ocean/Ocean.tsx` を phone モードで使う |
| `app/` | 設定、同期の管理（`syncManager.ts`）、QR 接続（`ConnectPanel.tsx`・`relay.ts`）、使い方の案内（`Tutorial.tsx`） |
| `ai/` | ローカル AI（Ollama）との通信と、AI 候補の生成 |

主な依存: react、react-router、dexie、@xyflow/react、d3-force、fflate、qrcode、jsqr、lucide-react。

## 押さえておくべき設計

- **原文を守る。** 保存に成功するまで入力を消さない。削除はまずゴミ箱へ移し、完全削除は確認してから行う。
- **位置は勝手に動かさない。** 記憶の位置はユーザーのドラッグでだけ変わる。カメラも勝手に動かさない。
- **AI は候補止まり。** 結果は根拠付きの候補として別レコードに保存し、人が承認したものだけが確定する。AI なしでも全操作ができる。接続先は localhost の Ollama のみで、外部の AI へは送らない。
- **同期は直接。** QR を読むと、接続情報だけを AES-GCM で暗号化して ntfy.sh 経由で受け渡す。メモ本文は暗号化した WebRTC で端末間を直接流れる。TURN（外部中継）は使わないため、同じ Wi-Fi 上でのみ同期できる。テザリングでは接続できないことを確認済み。それ以外の場面ではバックアップ ZIP で受け渡す。
- **Git に個人データを入れない。** `.gitignore` でバックアップ ZIP を除外している。共有の API キーは持たない。

## 文書

| ファイル | 内容 |
| --- | --- |
| `docs/SPEC.md` ほか `SPEC_*.md` | 仕様。最新の追加仕様は `CREATIVE_CRAFTING_SPEC_2.3.md` |
| `docs/PROGRESS.md` | 何が終わり、何が残っているか |
| `docs/DECISIONS.md` | 実装上の判断とその理由 |
| `docs/TEST_REPORT.md` | 実施した試験と結果。実機で確認済みかどうかを区別している |
| `docs/TUTORIAL.md` | 利用者向けの使い方 |
| `CLAUDE.md` | 開発時に守る方針 |

## 未確認・注意点

- 実機で確認済み: PC と iPhone を同じ Wi-Fi につないだ状態での QR 接続。
- 実機で未確認:
  - iPhone での自動再接続、削除の同期、使い方の案内、ゴミ箱・設定画面
  - Safari とホーム画面アプリとで保存領域が分かれる点
- `README.md` の「端末間の同期」の節には、QR 一回で接続する現在の手順より前の手順が残っている。今の手順は `docs/TUTORIAL.md` を参照。
