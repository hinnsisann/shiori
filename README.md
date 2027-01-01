# ShiOru

個人の外部記憶・思考空間（Thought Ocean）。PC では境界のない一枚のワールドに記憶を置き、手やローカル AI の候補で結び、構想として持ち出す。
PC ブラウザ版と iPhone ブラウザ版（記録・検索・閲覧のみ）。データは各端末の IndexedDB にだけ保存され、端末間はサーバーを介さず WebRTC で直接同期する。

公開URL: https://hinnsisann.github.io/shiori/ ／ Windows アプリ: https://github.com/hinnsisann/shiori/releases

使い方: [docs/TUTORIAL.md](docs/TUTORIAL.md) ／ 仕様: [docs/SPEC.md](docs/SPEC.md) ／ 進捗: [docs/PROGRESS.md](docs/PROGRESS.md) ／ 判断: [docs/DECISIONS.md](docs/DECISIONS.md) ／ 試験: [docs/TEST_REPORT.md](docs/TEST_REPORT.md)

## ローカル起動

Node.js 20 以上（CI は 24）。

```powershell
npm ci
npm run dev
```

`http://localhost:5173/` を開く。本番ビルドの確認は `npm run build` の後 `npm run preview`（`http://localhost:4173/`）。
検査一式は `npm run check`（lint・型検査・テスト・build）。

初回は空。メニュー → 設定 → デモ空間 で、あなたの記憶とは別のデータベースに「デモ」と明記された匿名サンプルを開ける。

PC の操作: 何もない所をドラッグ／ホイールで移動、Ctrl+ホイール／ピンチで拡大縮小、クリックで開いてそのまま編集、ダブルクリックか N で新しい記憶、Ctrl+K で探す、Esc で一つ戻る。一覧はメニューの「操作」。

## ローカル AI（任意）

[Ollama](https://ollama.com/) をこの PC で起動し、メニュー → 設定 → AI（ローカル）で「モデルを確認」→ モデルを選び「ローカルAIを使う」をオンにする。接続先は localhost のみで、本文は PC の外へ送られない。結果は根拠付きの候補として別に保存され、承認したものだけがつながりになる。AI なしでも全ての操作ができる。

- 公開 URL から使うときは、Ollama に公開元を許可する（例: 環境変数 `OLLAMA_ORIGINS=https://hinnsisann.github.io` を設定して Ollama を再起動）。
- 埋め込みモデルを選ぶと意味検索と構造の近さによる候補探索が使える。選ばない場合は語句の重なりで候補を探す。
- 14B 級のモデルは1回の判定に数十秒〜数分かかる。分析はタブを開いている間だけ少しずつ進む。

## PC のアプリ（Windows）

`apps/desktop`（Tauri 2）。Rust（MSVC）と Visual Studio の C++ ビルドツールが必要。

```powershell
npm run app --workspace @shiori/desktop
```

インストーラーは `apps/desktop/target/release/bundle/nsis/` にできる。画面は `apps/web` と同じもの。Rust 側は通知領域、どこからでも書く小さな窓（`src/write.rs`、既定は F1）、自動バックアップのファイル、Ollama への中継を受け持つ。試験では環境変数 `SHIORI_BACKUP_DIR` でバックアップ先を変えられる。

公開するときは `apps/desktop/Cargo.toml` の `version` を上げ、同じ番号のタグ（例 `v2.0.1`）を push する。[desktop.yml](.github/workflows/desktop.yml) がビルドして Releases に置く。

## GitHub Pages への公開

1. 公開リポジトリを作り、このディレクトリを `main` ブランチとして push する（現在: https://github.com/hinnsisann/shiori ）。
2. リポジトリの Settings → Pages → Source を「GitHub Actions」にする。
3. `main` への push ごとに [.github/workflows/pages.yml](.github/workflows/pages.yml) が検査→ビルド→公開する。

`base: './'` と URL の `#` ルーティングにより、どのサブパスでも直接リロードできる。公開されるのはビルド済みの静的ファイルだけで、個人データは含まれない。
ライセンスは未選択（公開前に決める）。

## 端末間の同期

両端末で同じ公開 URL を開く（localhost は iPhone から開けない。WebRTC と Service Worker は HTTPS が必要）。

1. PC: 設定 → 端末間の同期 → 「接続を開始（コードを表示）」。QR とコードが出る。
2. iPhone: カメラで QR を読む（ShiOru が開き、コードを読み取って URL から消す）か、コードを貼り付ける。「応答コードを作成」で iPhone に応答コードが出る。
3. 応答コードを PC へ渡す: PC の「カメラで読み取る」で iPhone の QR を写すか、コピーして AirDrop 等で送り貼り付ける。
4. 両画面の6桁の確認コードが同じことを目で確かめ、両方で「一致している」を押す。押すまでデータは一切受け付けない。
5. 差分だけが双方向に送られる。添付は 32 KiB ずつ送り、ハッシュを検証してから保存する。途中で切れても次回は続きから。

接続コードは10分で失効し、通信路の情報を含むので他人に見せない。同一 LAN で繋がらない場合は設定で STUN を有効にする（Google の STUN サーバーへ接続情報の一部が送られる）。
通信できないときは、バックアップ ZIP を書き出して他端末で取り込めば同じ結果になる（マージなので重複しない）。

## バックアップ形式

設定 → バックアップ で ZIP を書き出す・取り込む。

```
manifest.json          format "shiori-backup", schemaVersion, exportedAt, deviceId,
                       counts, recordsSha256, attachments[{sha256,size}]
records.json           { changes: Change[], records: { notes: [...], ... } }
attachments/<sha256>   添付の中身（ファイル名はハッシュ）
```

`changes` が正本で、`records` は人が読むための現在値のスナップショット。取り込みはハッシュとデータ形を検証した後、同期と同じ規則で既存データにマージする（全置換はしない）。展開後 1 GB を超える ZIP、想定外のエントリ名は拒否する。

## 構成

```
packages/core     型・検索・カメラ・空間索引・配置・再会・構想出力・AI の検証（DOM/DB 非依存）
packages/storage  Dexie(IndexedDB) の Repository、変更ログ、マージ、バックアップ
packages/sync     WebRTC 接続・接続コード・同期プロトコル
apps/desktop      Windows アプリ（Tauri）。常駐・自動バックアップ
apps/web          React UI（PC: ワールド src/ocean、ローカル AI src/ai / スマホ: 記録・検索・閲覧）、PWA
```

## 将来の移植と AI の境界

- **iOS（SwiftUI）**: 記録専用アプリが `Change` を生成し、`packages/sync/src/session.ts` と同じメッセージ（HELLO → CONFIRM → MANIFEST → REQUEST → RECORD → COMMIT → BLOB_* → ACK）を話せば同期できる。LAN 発見（Bonjour）はその時点で追加する。
- **AI**: 検証・プロンプト・型は [packages/core/src/ai.ts](packages/core/src/ai.ts)、Ollama との通信とジョブは [apps/web/src/ai/engine.ts](apps/web/src/ai/engine.ts)。外部 AI への送信はこの版にはない。

## 未実装・既知の不具合

- iPhone 実機 Safari、Windows⇔iPhone 実同期、第三者環境からの公開 URL 確認は**未確認**（[TEST_REPORT](docs/TEST_REPORT.md)）。
- AI の候補表示は実モデルで UI 上の最後まで未確認（[PROGRESS](docs/PROGRESS.md)）。
- iPhone→PC の応答コードは、PC のカメラ読取かコピー＆ペーストで渡す必要がある。
- 添付の上限は1ファイル 200 MB（暫定）。端末の空き容量によってはそれ以下で失敗する。
- データベースは version 2（V1 から追加のみの移行、[MIGRATION](docs/MIGRATION.md)）。
- iOS ネイティブ版はない。Windows アプリは署名と自動更新がない。
