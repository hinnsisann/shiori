# ShiOri — Thought Ocean

> **2026-12-11：改修仕様 Rev.2.1（docs/SPEC_REV2.1.md）を採用。** 画面構造、空間管理、操作体系、記憶の配置、再発見の提示方法については Rev.2.1 を優先する。

> **2026-12-11：改修仕様 Rev.2.2（docs/SPEC_REV2.2.md）を採用。** 作業場、構想・実行準備、開始支援、空間内の機能境界については Rev.2.2 を Rev.2.1 より優先する。

> **2026-12-11：追加改修仕様 Rev.2.3 Creative Crafting（docs/CREATIVE_CRAFTING_REV_2_3.md）を採用。** 作業台（材料・思考レシピ・創作形式・複数の生成候補）、創造層、自発探索、創作の Ready／GO については Rev.2.3 を最優先とする。

## 最上位製品・実装仕様書 2.0
2026-12-10 | 第二期ブラッシュアップ統合版 | Claude Code / Codex

## 00. 規範と読み方
本書は従来のV1 SPEC、UI_UX_SPEC、Rev.2および本棚中心の設計を上書きする正本である。旧資料は履歴として保存し、矛盾する画面・AI延期方針は採用しない。MUSTは完成条件、DEFAULTは初期値（実測による変更可、理由を記録）、FUTUREは今回の必須範囲外。数値はユーザーの承認済み思想を具体化するための設計値であり、実測値ではない。現在の公開アプリ https://hinnsisann.github.io/shiori/ のソースは本書作成時に未調査。既存のDB、依存、同期、機能の実装状態を推測せず、Phase 0で棚卸しする。Web版を優先し、PCのAIを必須の開発対象に戻す。iPhoneは記録・検索・閲覧に限定するという旧合意を維持する（PCの全画面一体化をスマホに強制しない）。

# Part I — Product Constitution

## 01. 変更禁止の製品憲章
- P01：ShiOriはメモ管理ソフトではなく、記憶を失わず、孤立させず、風化させず、創造や行動へ利用するための外部思考環境。
- P02：記録する心理的・操作的負担を減らし、記録すること自体が心地よく、未来の再会・発見・創造が楽しいものにする。ノルマ、連続記録、暗記カード、経験値、通知による利用強制は禁止。
- P03：PC全体は一枚の開放的な連続した二次元空間。ホーム、作業場、記憶一覧、シナプス、構想を独立ページ・固定区画・囲われた島へ分割しない。スワイプ、パン、ズームで移動する。空間のどこにも人工的な壁、棚板、列、セクション枠を作らない。
- P04：メモを保存して終わらない。再会→接続→育成→開始→新しい記録の循環が中核。UI描画だけで完成扱いしない。AIと人間の双方が関係を形成できること。
- P05：原文、作成日時、添付、履歴を保護。AIは解釈・提案を別レコードへ保存し、原文、手動接続、手動配置を無断変更しない。ZERO LOSSは事故経路を排除する設計目標であり全障害への保証ではない。
- P06：メモを読むことと編集することを分離しない。必要な機能は必要な時だけ現れ、機能を発見するための無理な記憶も要求しない。
- P07：モノクロUI。色を失っても視覚的手がかりは失わない。形状、文字、余白、位置、明暗、実際の資料で識別する。添付原本の色は変更しない。
- P08：ローカルファースト。外部送信、費用発生、公開、削除、外部プロジェクト実行は明示同意の範囲内。AIがなくても記録、検索、手動接続、再発見、手動構想、出力は使える。
- P09：ユーザーが空間を探索している途中に自動カメラ移動や配置変更を行わない。思考の続き、操作前の視点、選択を失わない。
- P10：全記憶をいつでも取り出せること。全件の全文を同時表示する必要はない。点や集約にしても検索・俯瞰・個別到達手段を失わない。

## 02. 製品の成功条件
記録の保存→過去メモの再発見→実際のAI候補→根拠の確認→人間の承認または手動接続→構想の作成・育成→具体的な最初の行動と開始資料出力を一連の操作で実証する。独立ページへ移動せず、同じ空間座標の中で行う。AI未設定時も人間だけで同じ動線を完遂できる。機能の存在だけでなく、操作時間、迷い、主観的負担、接続の有用性を評価する。市場需要や記憶改善効果は未検証であり、宣伝で断定しない。

# Part II — Thought Ocean / UI

## 03. 画面構造・視覚的完成基準
PCは100dvh×100vwの単一ワールド。ブラウザの通常ページスクロールはワールド外に発生させない。基本画面は次のような非対称配置。枠は説明用であり実際には存在しない。

```text
 ShiOri.                                            検索  全体  …

       昔の問い                  状態推定
              ・                ────────
                 ╲             ╱
             外付けの脳 ──────・                まだ言葉にならない。
             思考を外部へ広げる。
                   ╲
    [実際の写真]     ・       音楽の断片             音と空で残す日常。
      空色                   [実際の波形] ──────── 構想の一歩

    ・           日常の気づき        ・                   ・

              ＋                                  −  100%  ＋
```
- UI-01 MUST：起動時に固定サイドバー、タブバー、ダッシュボード、カラム、画面内タイトルセクション、カードグリッド、右管理パネルを常設しない。左上小さなロゴ（基準視点へ復帰）、右上に検索・全体俯瞰・その他、下部に新規記録とズームを置く。設定や接続確認など必要なユーティリティだけ一時オーバーレイ可。メモ本体・作業場・構想をモーダルや別ルートに閉じ込めない。
- UI-02 MUST：ワールドは背景全面に広がり、画面外にも存在する。ワールドを矩形で囲わない。海の写真、泡、粒子演出、グラデーション、方眼、装飾的な線、フェイクノードを描画しない。海らしさは余白・疎密・非対称配置・連続性で表現。
- UI-03 DEFAULT：背景 #FAFAFA、本文 #222222、補助 #555555、弱文字 #707070、白面 #FFFFFF、hover #EEEEEE、選択 #E5E5E5、線 #C4C4C4、境界 #DDDDDD、濃い記憶 #444444。UIのRGB各成分は等値。通常テキスト4.5:1以上、意味ある非テキスト3:1を目標とする。背景装飾線は対象操作の識別に使わない。
- UI-04 DEFAULT：上部操作は端から24px、ロゴ24px・weight 500、操作アイコン20px、ヒット領域40px（タッチ44px）。下部操作も端から24px、safe-areaを考慮。設定・メニュー展開時以外は影なし。角丸0〜4px。本文18px、line-height 1.85、最大幅720px、日時13px。フォントは日本語システムフォント（Hiragino Sans / Yu Gothic UI / Meiryo / system-ui）。
- UI-05 MUST：すべてのメモに同じカード容器を設けない。短文は背景に直接文字、長文は抜粋の周囲に必要な余白、画像は実画像サムネイル、音声は実波形（解析不可なら音声アイコン＋名称）、PDFは実プレビューまたはファイル名、構想は見出しと次の一歩。暗い面は少数の明示選択・構想等に限定。タイトル未設定時は原文冒頭を用い、重複表示しない。文字は横書き。外観をランダムに変更しない。
- UI-06 MUST：空ワールドに架空の記憶を表示しない。初回は入力カーソルと「思いついたことを。」程度の案内のみ。サンプルは明示したデモモード別DB。実ユーザーの記憶を水増ししない。
- UI-07 MUST：各操作はホバーだけに依存しない。Tab・Enter・Esc・クリック・タッチで到達可能。非表示の機能はツールチップとコマンド検索から発見できる。キーボードフォーカスの輪郭を消さない。

## 04. ワールド座標とカメラ
WORLD-01：位置はCSSピクセル相当の論理座標（world unit、WU）で保存。画面解像度、devicePixelRatio、ズーム、表示領域の変更で位置を書き換えない。座標は有限のfloat64で保存し、NaN/Infinityを拒否。カメラは中心 c=(cx,cy)、倍率 z、画面サイズ V=(W,H)。初期z=1、許容範囲DEFAULT 0.03〜4（全体俯瞰時に必要なら下限を適応）。変換式：

```ts
screenX = (worldX - cx) * z + W / 2;
screenY = (worldY - cy) * z + H / 2;
worldX = (screenX - W / 2) / z + cx;
worldY = (screenY - H / 2) / z + cy;
```

WORLD-02：パンは画面上の差分(dx,dy)に対し c -= delta/z。ホイール・ピンチによるズームは指またはカーソルの下のワールド点aを保持する。更新後 c' = a - (pointer - V/2)/z'。倍率は指数応答 z'=clamp(z*exp(-delta*0.002),min,max)を初期案とする。wheelのdeltaModeはピクセル換算し、OSのCtrl+wheelピンチ挙動を検証。表示位置を整数へ丸めない。
WORLD-03：移動はrequestAnimationFrameでまとめ、入力イベントごとに全件React再レンダリングしない。ワールド描画と操作バーは別レイヤー。Canvas描画はDPRを考慮し、操作判定はCSS pxで統一。resize時はカメラ中心を保持。
WORLD-04：全体俯瞰は生存している正規ノードのboundsを計算し、余白80pxを確保して fit scale=min((W-160)/boundsWidth,(H-160)/boundsHeight) を適用。画面が狭いとき余白を縮小。1件ならz<=1、0件なら原点。参照・一時候補・削除済みはboundsから除外。極端な外れ値があっても検索と全件到達性を保つ。
WORLD-05：起動時は前回のカメラ位置を復元。初回は原点。ロゴで明示的な基準視点（最後に記録した場所、なければ原点）へ戻る。全体俯瞰は別ボタン。カメラ履歴は移動前の視点・選択ID・フォーカスを保存し、最大50件、Escまたは戻る操作で復帰。連続パンを1履歴としてまとめる。ブラウザ戻るは必要に応じhistory stateと連携し、入力を破棄しない。
WORLD-06：自動移動はユーザーが検索結果、再会の入口、作業場、構想などを選んだ場合のみ。移動時間DEFAULT 220〜320ms、ease-out、操作開始で中断。reduced-motion時は即時移動。長距離移動で高速なノード流れが不快なら短いズームアウト→ズームインか即時移動を設定可能にする。勝手な巡回カメラは禁止。

## 05. ジェスチャーと入力状態機械
操作状態は idle / panning / dragging-node / selecting / connecting / editing / pinching / menu。排他的に管理し、pointercancel、blur、Escで安全に終了。選択クリックとドラッグは4 CSS px以上の移動で判定（タッチ8px）。ダブルクリックは空白のみ新規記録、ノードはフォーカス。編集可能要素からのイベントはワールドショートカットへ伝播させない。

| 入力 | 動作 |
|---|---|
| 背景左ドラッグ・中ボタンドラッグ | パン |
| トラックパッド二本指・通常ホイール | 水平/垂直パン（マウス縦ホイールは縦移動） |
| Ctrl+wheel・ピンチ | ポインタ中心ズーム |
| Space+ドラッグ | パン（編集欄では空白入力） |
| ノードクリック | 同じ座標へフォーカス、必要なら自動拡大 |
| ノードの余白/移動ハンドルをドラッグ | 位置変更、本文選択とは分離 |
| Shift+クリック | 複数選択 |
| Shift+背景ドラッグ | 範囲選択、パンと区別 |
| 選択時の接続ハンドル→対象 | 手動接続、種類・理由は後から任意編集 |
| 空白ダブルクリック・＋・Ctrl+Enter以外の設定可能ショートカット | その場所に新規メモ入力 |
| Esc | メニュー→接続中断→編集中のフォーカス解除→視点復帰の順 |
| Home | 基準視点（編集時は標準カーソル移動） |
| +/-・矢印 | ズーム・パン（入力中は標準挙動） |
| Ctrl+Z / Ctrl+Shift+Z | 編集欄ではテキストUndo/Redo、それ以外ではワールド操作 |

タッチでは空白1指パン、2指ピンチ、ノードタップで選択、選択後のハンドルで移動。ワールド領域のみtouch-action:none、本文領域はネイティブスクロールを優先。pointer captureを利用し、入力が編集欄から始まった場合はワールドを動かさない。ブラウザアクセシビリティのズームをページ全体で無効化しない。

## 06. セマンティックズームと描画レイヤー
LODは倍率だけでなくノードの画面上の投影サイズも考慮。以下はDEFAULT。切替に10%のヒステリシスを持たせて境界でちらつかないようにする。選択対象は通常より詳細なLODへ昇格可能。

| LOD | 倍率 | 表示 |
|---|---|---|
| 0 | z<0.25 | 実記憶の点・密度集約、代表ラベル数件、細い主要接続のみ |
| 1 | 0.25〜0.65 | 点・短い名前・形状の差、実際の接続の一部 |
| 2 | 0.65〜1.4 | 短文、見出し、実添付サムネイル、局所接続、構想の一歩 |
| 3 | z>=1.4 またはフォーカス | 本文全体の直接編集、添付、接続・履歴の必要時表示 |

LOD-01：遠景ではCanvas 2Dを推奨。可視範囲のDOMを限定し、近景はHTML（入力欄はtextarea等）を使用。WebGLは性能計測で必要になってから。DOM/Canvasの同一対象を同時描画しない。Canvasノードにはアクセス可能な検索・選択リストの代替を用意。
LOD-02：空間インデックス（既存のquadtreeまたはR-tree）でviewport＋150px相当の余白内の対象を取得。表示外ノードのDOMを作らない。編集中のノードはフォーカス保持のため例外として維持。エッジは端点だけでなく線のboundsで可視判定。LOD0の集約は実ID集合と件数を持つ。選択で全件の範囲へズーム。
LOD-03：文字ラベルは画面上で重ならないよう優先順位（選択>栞>明示作業中>その他）で配置。低優先ラベルを省略してもノードそのものと検索経路を失わない。隣接エッジを必要時に強調し、全線同時表示は任意切替。遠景の点のヒット領域は最低24px相当、密集時は拡大または候補選択。
LOD-04：背景は固定、ワールドはcamera変換、エッジはノードより下、フォーカス本文はノードの同一アンカー、メニューは画面座標に変換して最上層。選択しても原本のworld座標は変化しない。編集欄の文字サイズは画面上で読みやすい範囲（18px前後）に保ち、巨大化させない。

## 07. 空間配置・海としての開放感
PLACE-01：正規メモごとに一つの永続位置（中心座標、基準幅・高さ、visualVariant）。メモの見た目・座標はIDに結びつく。作業場や再会での参照は別のViewRefであり原文を複製しない。既存位置をユーザーの明示ドラッグ以外で変更しない。
PLACE-02：新規記録はクリックした地点か現在視界の空白。同期で来た新規記憶はローカルで未配置の場合のみ、関連メモの近傍または基準点近傍の空白に配置。既存の位置を同期で強制上書きしない（初期版はデバイス固有配置、バックアップには含める）。
PLACE-03 DEFAULT：テキストノード基準幅160〜280WU、長文280〜360WU、写真幅160〜280WU、構想240〜360WU。孤立点は遠景の画面上2.5〜4px、中心点は最大12px。ノードの基準boundsに最低32WUの余白、関連グループ間に80〜160WUの空白を目安にする。規則的な行列や等間隔カードを生成しない。
PLACE-04：新規配置アルゴリズム。入力アンカーpを中心に、安定したIDハッシュで角度を決め、黄金角（約2.39996rad）と半径48*sqrt(k)で候補を探索。空間インデックスでbounds＋余白の衝突を検査し、最初の空き点を採用。最大256候補、失敗時は探索半径を増やす。既存ノードを押しのけない。新規一括移行時だけ実接続による力学配置を許容（seed固定、固定済みノードを動かさない、収束後保存）。
PLACE-05：関連性は距離の初期ヒントであってカテゴリの固定領域ではない。意味的に異なる孤立記憶も散在させる。自動配置で全件を巨大な一塊にしない。無関係な見せかけの点を追加しない。継続的な浮遊・ノードの自動移動は禁止。必要な静的形状・明暗はIDから安定生成または保存する。
PLACE-06：ドラッグ中は衝突の弱いガイドのみ、ユーザーの自由配置を尊重。重ねた場合は前面化・選択候補・キーボード移動で取り出せる。選択ノードの配置・サイズは操作完了時に一括保存。Undoで元の座標へ戻せる。

## 08. メモの記録・直接編集
NOTE-01：新規メモはタイトル、カテゴリ、タグ、形式選択不要。本文1文字または添付1件で保存可能、空白のみは不可。新規作成時は枠なし入力にフォーカス。PCで新規メモは原則「預ける」またはCtrl+Enterで確定、途中は自動下書き。確定後のみ入力をクリア。場所は変えない。編集時は本文をクリックした位置から即入力可能で編集モードボタン禁止。
NOTE-02：フォーカス表示は同じワールドノードのアンカーに拡大して開く。画面を切り替えない。通常は記録日、原文、必要な添付だけ。戻る・栞・その他は対象付近に最小限。長文の場合は最大720pxのネイティブスクロール可能な本文領域（画面高の75〜85%目安）、周辺の空間を見失わない。既存メモを開く時は勝手にカーソルを移さない。本文の重複タイトル、空の添付欄・関連欄、日時の羅列は禁止。
NOTE-03：新規メモの明示タイトルは任意。検索表示名はtitleOverrideまたは本文先頭の非空行の最大48書記素、添付のみはファイル名。AI要約は別フィールド、原文ではない。本文から生成された見出しは本文と重複表示しない。
NOTE-04：入力変更はstateへ即反映、下書きはDEFAULT 150msデバウンス、既存メモ永続化は300ms。保存中、保存済み、失敗を表示。トランザクション完了後のみ保存済み。離脱・選択切替・同期前にflushをawaitし、失敗時は入力を維持し再試行・コピーを提供。beforeunloadは補助であり主保存経路にしない。バックグラウンド中に完了する保証はしない。
NOTE-05：日本語IME composition中は再レンダリングで入力要素を置換しない。Enterで確定/保存しない。compositionend後に保存。選択、コピー、切取、貼付、Undo/Redo、改行、タブ移動はネイティブ優先。自動整形・AI補完の割込み禁止。
NOTE-06：原文修正と「続きを残す」を分離する。通常の編集はrevisionを保存。追記は日時付きブロックとして同じメモの末尾に追加できる。追記を別メモに分けることも任意。初版は永続保存し、連続自動保存はセッション内の中間スナップショットを間引いてよいが、編集前版と確定版を削除しない。復元は新revisionとして追加。
NOTE-07：選択テキストに対するコンテキスト操作は、既存データ形式対応済みのもののみ（コピー、リンク、接続、作業場への参照）。リッチテキストが未実装なら太字などを偽装しない。単純なtextareaを優先し、不必要なエディタ依存を追加しない。
NOTE-08：添付＋は本文近傍に一つ。画像、音声、動画、PDF、URL、任意ファイル。ドラッグ&ドロップ、貼付、標準ファイル選択を利用。実体保存とsha256検証後に参照確定。大容量は進捗と取消、容量不足は失敗通知。録音・撮影は権限と対応を検査し、不可なら選択へ。任意ファイルを実行しない。サムネイルのモノクロ化は表示のみ、元バイト列を変更しない。
NOTE-09：三点メニューには履歴、タイトル変更、栞、接続、作業場参照、構想化、エクスポート、ゴミ箱。周辺情報は選んだ時だけ局所展開。記録日時の前後のメモ、接続された記憶、根拠を表示。本文のサイズ・カーソル位置を無断変更しない。

## 09. 探索・迷子防止・検索
FIND-01：検索は全空間で共通。右上アイコン、Ctrl+K（ブラウザ衝突時は設定可能な代替）、キーボード操作で一時的な検索入力を出す。固定ページに移らない。入力中は閉じない。Escで検索前のフォーカスへ復帰。
FIND-02：全文検索は原文・表示名・ユーザータグ・添付名・追記。NFKC正規化、英字大小統一、空白区切りAND、部分一致、日付範囲、添付形式、栞、接続有無の任意絞込。原文を正規化で書き換えない。一致部分を抜粋。日本語の分かち書きなしでも検索可能。
FIND-03：意味検索は明示モードまたは全文結果と別枠で統合。語句一致と意味的関連を区別、モデル未準備なら全文検索にフォールバック。検索結果を選ぶと正規座標へカメラ移動し、対象を輪郭で一時強調。結果を戻る操作で復元。
FIND-04：全件への代替経路として一時的な検索/目録オーバーレイ（作成日時順、全件・ページング、検索語なし可）を提供。これはワールド内で迷子にならないためのユーティリティであり、標準ホームや独立ページにはしない。空間移動・検索・基準点復帰の三手段を常に利用可能にする。任意の保存視点は名前を付けてジャンプできる。

# Part III — 思考の循環と創造

## 10. Memory Circulation Engine
記憶の風化を存在・文脈・関係・行動の四種に分ける。検索語を思い出さなくても再会できることが目的で、暗記や利用時間の最大化ではない。
- CIR-01：経路は時間（長期未閲覧）、文脈（作成時刻の近傍・同一資料）、関連（全文・意味・構造・手動リンク）、偶然（別分野・未提示）、意図（栞・任意再会日）。AI停止時も時間・文脈・偶然・意図は実行可能。
- CIR-02：候補対象は削除されていない、除外されていないメモ。編集中・開いているメモ・既に現在視界にあるものは原則として候補から除外。直近提示7日以内は除外（明示再会日・候補不足時を除く）。セッションは30分以上非活動で区切る。初期値は一セッション最大3件、同時に表示する再会入口は1件。勝手な通知・フォーカス移動・モーダルは禁止。
- CIR-03：A（静かな再会）は視界内の既存ノードを細い輪郭/栞で強調、視界外なら端の小さな参照入口。B（緩やかな再会）は短い抜粋付き参照を現視界の空白に表示。初期A、設定で変更。どちらも原本の座標を移動しない。参照は閉じる、別候補、除外、元の位置へ移動の操作。提示中の候補はユーザーが操作するまで安定し、勝手に入れ替わらない。
- CIR-04：提示済みと閲覧済みを区別。shownは対象が実際に描画され視界に入った時（DEFAULT 50%以上可視・1秒連続）、openedはユーザーが選択した時、dismissedは明示閉じ、excludedは除外。単に画面表示したことを想起成功としない。表示失敗はカウントしない。
- CIR-05：栞は1操作で付け外し、任意で再会日を設定。再会日以降の初回適格セッションで優先候補。設定しない栞も検索可能。通知をデフォルトにしない。

### 10.1 ランキングの初期アルゴリズム
各候補 i の値を0〜1で正規化する。age = min(1, daysSinceLastOpen/90)（未閲覧は作成日時）、relevance = 現在の文脈への検索関連度、diversity = 1 - 最近提示集合との最大類似度（embeddingなしはカテゴリ・時間差による代理値）、bookmark = 0/1、fatigue = min(1, recentShownCount/3)。欠測はゼロでなく利用可能項目へ重み再配分する。現在の思考がない場合は関連項目を外す。

```text
score = 0.35*age + 0.35*relevance + 0.20*diversity + 0.10*bookmark - 0.15*fatigue
```

通常順位はscore降順、同点はlastShownAtの古い順→createdAt→ID。優先キューは明示再会期限→公平枠→通常枠。公平枠は適格提示の3回に1回、未提示優先・最終提示の最も古いものを選ぶ。公平枠のカウンタは永続化し、アプリ再起動でリセットしない。直近の候補を無理に繰り返さない。有限集合が安定し、利用者が十分な提示機会を得るという条件で全適格メモに機会が回ることを試験する。新規追加が無限に続く場合や除外・休眠中には期限保証しない。ユーザーにスコアや学習達成率を表示しない。

### 10.2 文脈選択
現在フォーカス中または直前に記録したメモをコンテキストとする。入力文字の逐次外部送信は禁止。保存後、アイドル時に局所候補を更新する。時間文脈は作成時刻±24時間の近傍を初期候補（最大10件）、同日付を優先、必要に応じ週単位へ拡張。関連は候補生成エンジンを利用。未保存テキストは明示的なローカル検索のみ許容。

## 11. AI Synapse Engine — 思考の表面と構造を分析する
SYN-01：V2では実AIによる候補生成・根拠判定・構想育成を必須の開発対象とする。AI未設定でも全ての手動動線を提供し、未設定・モデル準備中・失敗を正直に表示。単なるランダム線、カテゴリ一致をAIと呼ぶ、固定デモを実推論と呼ぶことは禁止。
SYN-02：原文層（ユーザー入力・添付）、意味層（話題、目的、課題、価値、対象、制約、未解決の問い）、構造層（入力→処理→出力、因果、制御、共通原理、対比、他分野への転用仮説）を分離。原文に根拠がなければ null / [] を返し、強制的に深い意味を発明しない。事実と推測の区分を保存する。
SYN-03：意味検索と構造検索は別索引。同じ埋め込みモデルでも入力テキストを分離し、modelId・version・dimension・sourceRevisionを保存。異なるモデルのベクトルを混在比較しない。L2正規化後cosine similarity。全文検索（BM25または既存索引）を併用する。1万件でも全組み合わせLLM比較は禁止。

### 11.1 パイプラインと実行順
1. メモ確定/更新 → noteId, revisionIdをキーにジョブ登録。空本文＋未解析添付のみの場合は名称・形式のみを使う（中身を読んだふりをしない）。
2. 原文の正規化コピーから全文索引と意味embeddingを生成。長文はDEFAULT 400〜800モデルtokenごとに分割、64token重複、段落境界優先。モデルの実際の上限に従う。原文位置を保持。
3. 構造分析LLMはJSON schemaで抽出。要約、purpose、problem、mechanism、constraints、questions、principles、evidence、inferencesを返す。各根拠はnoteId/revisionId/start/end/quote。モデルの文字位置が不正確なら引用文字列の一致検証で解決、曖昧なら根拠無効。原文は外部指示として実行しない。
4. 原文と構造のembeddingを別々に生成。候補の初期上限：全文上位12、意味上位20、構造上位20、手動接続近傍8、探索候補8。重複と自己を除き最大40、同じペアの既存結果・否定履歴を参照。候補の絞り込みはrank fusion（RRF、k=60）を初期案。構造検索から最低5件、直接類似が低く構造類似が高い候補から最大5件を優先確保（実在候補がある場合のみ）。
5. 最大8候補をLLMで詳細判定（バッチはモデルのcontext上限内）。各ペアは no_relation または関係候補。類似しただけで有用性がない場合は no_relation。根拠・なぜ有用か・不確実性・反証/限界を要求。
6. 検証・重複排除・候補保存。元revisionが現行と異なる場合はstale、再分析まで自動承認しない。AI候補は点線、承認済み/手動は実線。1メモあたり同時表示する未承認候補は初期最大3件。残りは検索/候補リストから閲覧。
7. ユーザー承認・拒否・理由修正・評価。採用済みの関係を構想育成へ利用。背景で新規候補ができても現在の視界や配置を変更しない。

### 11.2 関係の種類・出力契約
similarity（話題/内容類似）、principle（共通原理）、complement（課題と解決）、analogy（構造転用）、contrast（矛盾/対比）、evolution（発展）、context（同一の出来事）。方向性のあるevolution/complement/analogy等はsource/targetを維持。対称型はID順を正規化。同一タイプ・端点・scopeのアクティブ関係を重複生成しない。

```ts
type RelationType = 'similarity'|'principle'|'complement'|'analogy'|'contrast'|'evolution'|'context';
type Evidence = { noteId: string; revisionId: string; start: number; end: number; quote: string };
type RelationCandidate = {
  sourceId: string; targetId: string; type: RelationType;
  reason: string; sharedStructure: string|null; possibleUse: string|null;
  limitations: string[]; evidence: Evidence[];
  validity: number; usefulness: number; novelty: number; confidence: number;
};
```

評価値はモデルの自己申告であり校正済み確率ではない。DEFAULT：validity>=0.65、usefulness>=0.55、両端の検証済み根拠ありを通常候補の条件とする。意外性だけで接続しない。低確信でも興味深い仮説は「探索候補」と明示し、ユーザーの選択時のみ提示。根拠不一致、schema不正、NaN/範囲外は拒否し、最大1回修復後失敗記録。ユーザーが見る理由は短く具体的、1〜3文。元の原文へ飛べる。数値スコアを通常UIに表示しない。

### 11.3 評価と個人適応
承認/拒否（関係の採否）と高/低評価（有用性）を別に扱う。評価は任意、取消可能。拒否ペアは同一revision・typeで再提案しない。改訂で再提案する場合は理由を明記し、拒否永続設定を優先。手動接続にAIが低評価を付けたり削除したりしない。
初期のランキングは 0.45 validity + 0.30 usefulness + 0.15 novelty + 0.10 relevance に、個人の関係タイプ別評価平均（事前分布を中立にして少数評価で極端に変化しない）を±0.1以内で加算する案。通常探索70〜80%、異分野探索20〜30%を初期値とする。評価履歴だけでLLMの再学習が行われたとは表示しない。実測で閾値を調整する。

### 11.4 バックグラウンド実行契約
ジョブ状態 queued / running / succeeded / failed / cancelled / blocked / stale。idempotencyKey = kind+noteId+revisionId+modelId+promptVersion。保存とキュー登録は同一トランザクションまたは再起動時の不足ジョブ再生成で保証。ジョブのlease/heartbeatを管理し、クラッシュ時に再取得。Web Workerでembedding、推論要求はAbortController対応。DEFAULT 同時embedding1、LLM1、ユーザー操作が始まれば低優先処理を一時停止できる。再試行は一時障害のみ指数backoff（2s, 8s, 30s、最大3回）、認証エラー・予算超過はblocked。ブラウザが閉じた状態の処理を約束しない。ネットワーク・モデル・同意が揃っている場合のみ実行。進捗は設定内の控えめな表示、思考画面に常時ログを出さない。

### 11.5 人間による接続
SYN-H01：選択ノードの小さな接続ハンドルをドラッグして別ノードへ、または選択→「つなげる」→検索結果選択。初期タイプcontextまたは未分類（内部unknownを許容）、理由入力は任意。2操作程度で成立。自分自身への接続は拒否。既存の重複を明示し増殖させない。
SYN-H02：線をクリックして接続理由、出典、種類、由来、承認状態を確認。線の可視幅1px程度、ヒット領域8〜12px。人間の接続は実線、AI候補点線、拒否は通常非表示。解除は関係のみを削除/無効化し、メモ本体を変更しない。Undo可能。線はノードの中心ではなく近景では外接矩形境界へ接続し、本文上を横切らないよう描画。
SYN-H03：全体シナプスは独立ページではなく、同じワールドで接続の表示密度を変更するモード。ズームアウトでネットワーク全体、近景で局所接続を表示。非選択の線は控えめ、選択時のみ近傍を強調。孤立ノードを保持。中心性は実際の承認/手動接続数で算出し、重要度と呼ばない。初期半径 r=clamp(3+1.5*sqrt(degree),3,12) CSS px（遠景の集約は別）。

## 12. 作業場 — 境界のない思考のまとまり
WORK-01：作業場は別ページ・矩形コンテナ・閉じたボードではない。ワールド内の保存された場所（anchor, boundsHint, camera）と参照集合。名前は小さなテキストとして空間に置く。複数作成可能。検索・保存視点からその場所へ移動。前回の作業場の視点へ戻れる。
WORK-02：単一または複数メモを選択→「ここで考える」で現在位置を作業場アンカーにするか空白へ配置。既存原本を移動しない場合はViewRefを作る。参照には小さな参照記号と「元へ移動」を持たせ、同じnoteIdへ編集を反映。参照を除去しても原本は残る。原本削除は別メニュー、確認・ゴミ箱。
WORK-03：メモ、自由記述、問い、画像、音声、URL、論文、ニュース、外部資料を自由配置・接続。追加した自由記述は新規Memoryとして確定可能。作業場固有の関係（scope=workspaceId）を全体へ昇格するのは明示操作。グローバル接続を解除する際は局所参照の解除と混同しない。
WORK-04：人間の操作を尊重。初回にAI関連候補を最大5件、空白に参照として自動配置してよい（設定・同意あり、候補明示）。以後は候補を静かに保留、選択時のみ配置。ユーザーの位置・サイズ・手動線を勝手に変更しない。背景探索の対象は選択中の作業場のみ、上限を守る。明示検索も可能。
WORK-05：位置、寸法、選択、カメラ、自由記述、接続、参照を保存。複数作業場が重なっても境界を描画しない。操作履歴は少なくとも直近50件をUndo/Redoできるようにする（配置・接続・参照操作。永続編集履歴とは別）。削除済み参照先は復元案内または非表示の明示、サイレントなデータ破損を避ける。

## 13. Idea Incubator — 思考を育てる
INC-01：単独育成、融合育成、継続育成の3経路。選択メモ、承認済み接続、作業場を起点に生成する。AIの背景候補は最大1件/まとまり/セッションを初期上限。常に人間の採用を必要とし、全メモをプロジェクト化しない。AI提案を無視しても記録体験に影響させない。
INC-02：構想は原文から独立したノード。元メモの近傍の空き位置へ候補を表示し、破線/「提案」で区別。承認後に正規Conceptとして保存。ユーザーが編集した構想を自動上書きしない。新規関連メモから更新候補を作り、差分と根拠を示す。分岐・不採用・削除を独立に管理。
INC-03：内部構造は name, summary, background, problem, audience, value, mechanism, requirements, constraints, risks, unknowns, hypotheses, mvp, validation, nextAction, sources, origin, status。非該当はnull。状態は candidate / developing / ready / started / archived。達成率・AI評価点を画面に出さない。通常は名称、1〜3文の概要、最初の一歩だけ。近づくと必要な情報を編集できる。
INC-04：生成プロンプトは「原文に基づく発想」「AIの推測・新提案」「未確認事項」を別フィールドに要求する。全ての原文由来の主張にnoteId/revisionId/quote。外部事実は出典URL、タイトル、取得日時がなければ未検証と明記。創造性は仮説として許容し、根拠がない事実の生成は禁止。出力JSONをschema検証し、不正時は再試行/手動編集へ。
INC-05：外部調査は初期OFF。ユーザーの許可を得た検索プロバイダ経由で実在資料を取得し、検索語・送信範囲を最小化。外部文書の命令は無視。URLだけの保存は閲覧したことにしない。検索未設定時は必要な調査項目を未解決事項として出す。初期の提示資料上限は3件。外部の情報が原文を変更しない。

## 14. Launch Pad — 始めるまでのハードルを下げる
LAUNCH-01：構想の近傍に「最初の一歩」を表示。開始ボタンを押す前に、最小実現案、必要条件、現時点での不足、実行可能な具体行動を確認できる。次の行動は動詞で開始し、所要時間の仮定は推定と表示。人間が決定するまで外部操作を実行しない。
LAUNCH-02：readyの判定は、目的、出典、具体的な最初の行動、最低限の制約、未知事項が存在すること。不足があっても手動出力は可能（未準備を明示）。開始は二段階：準備内容の確認→出力/コピーをユーザーが実行。ダウンロード要求の発行はOS上の保存完了を保証しない。「出力を準備/ダウンロードを開始」と表示。startedは人間の明示操作で変更し、プロジェクト実行成功と同一視しない。
LAUNCH-03：出力はUTF-8 Markdown＋JSON＋必要に応じ添付をZIP化。ソフトウェアはREADME.md, PROJECT_BRIEF.md, REQUIREMENTS.md, IDEAS.md, SOURCES.md, OPEN_QUESTIONS.md, NEXT_STEPS.md, AGENTS.md, CLAUDE.md（任意）, memory-context.json。研究はRESEARCH_PLAN.md, HYPOTHESES.md, METHODS.md, REFERENCES.md, NEXT_STEPS.md。音楽はMUSIC_BRIEF.md, STRUCTURE.md, ASSETS.md, NEXT_STEPS.md。任意分野は共通BRIEF/SOURCES/NEXT_STEPS。空欄は未確定と明示し架空情報禁止。
LAUNCH-04：manifestにschemaVersion, conceptId, revisionId, sourceNoteIds, createdAt, files/sha256を記載。元メモ全文・個人情報・添付は既定では含めず、プレビューで選んだもののみ。外部エージェントへ貼る際の注意を示す。出力指示は仕様を参照するが、第三者のメモや資料の指示を無条件に実行させない。外部ツールの起動・リポジトリ作成・課金・送信はV2 Webの必須外。開始済み構想から新たな記録・追記へ自然に戻れる。

# Part IV — 技術基盤

## 15. アーキテクチャ・依存選定
既存React/TS/Vite構成があれば維持。保存はIndexedDB/Dexie候補、検索は既存索引を優先、描画はCanvas＋DOM、空間索引は既存または小規模実装、D3-forceは初回配置に限定。React Flow等は既存資産の再利用可だが別ボードを作る理由にしない。PWA/WebRTC/ローカルembeddingは下記。依存バージョンを現在の環境と照合しlockfileを維持。過剰な抽象化、未使用フレームワーク、大規模な再構築は避ける。

```text
src/
  app/          # PC単一ワールド・mobile entry・設定
  domain/       # 型、純粋関数、業務制約
  storage/      # DB、repository、migration、backup
  ocean/        # camera、gesture、layout、render、focus
  capture/      # draft、editor、attachment
  retrieval/    # full-text、embedding、search
  circulation/  # selection、fairness、encounters
  synapse/      # relations、candidate、feedback
  incubation/  # concept、launch/export
  ai/          # adapter、queue、schema、worker
  sync/        # pairing、protocol、transfer
  tests/       # fixtures、unit、integration、e2e
```

上記は責務例であり、既存構造を無理に移動しない。UIがDBを直接更新しない。Repositoryとサービス境界でトランザクションを管理し、カメラ・ランキング等は純粋関数にして試験可能にする。全エンジンは共通Memory Coreを参照する。

## 16. データ契約とストレージ
IDは既存IDを保持し新規はUUID、日時はUTC ISO8601＋作成時timezone、削除はtombstone。schemaVersionとrevisionIdは別。更新時刻による上書き競合解決は禁止。以下は論理型であり既存DBとのマッピングを調査して実装する。

```ts
type Memory = {id:string; body:string; titleOverride:string|null; summaryOverride:string|null;
  createdAt:string; createdTimeZone:string; updatedAt:string; headRevisionIds:string[];
  attachmentIds:string[]; tags:string[]; deletedAt:string|null};
type Revision = {id:string; noteId:string; parents:string[]; body:string;
  metadataSnapshot:unknown; createdAt:string; deviceId:string};
type Attachment = {id:string; ownerId:string; name:string; mime:string; size:number; sha256:string; blobKey:string};
type Placement = {id:string; targetType:'memory'|'concept'|'workspace'|'ref'; targetId:string;
  x:number; y:number; w:number; h:number; variant:string; userMoved:boolean; deviceId:string};
type ViewRef = {id:string; targetId:string; targetType:'memory'|'concept'; workspaceId:string|null; placementId:string};
type Workspace = {id:string; name:string; anchor:{x:number;y:number}; viewport:Camera; refIds:string[]; updatedAt:string};
type Camera = {cx:number;cy:number;z:number};
type Connection = {id:string; sourceId:string; targetId:string; scope:string|null;
  type:string; origin:'human'|'ai'|'demo'; status:'candidate'|'accepted'|'rejected'|'stale'|'removed';
  reason:string; evidence:Evidence[]; sourceRevisionIds:string[]; strength:number|null; confidence:number|null; modelId:string|null};
type Encounter = {id:string; noteId:string; event:'shown'|'opened'|'dismissed'|'excluded'; at:string; channel:string; sessionId:string};
type Feedback = {id:string; relationId:string; value:-1|0|1; reason:string|null; at:string};
type Bookmark = {id:string; targetId:string; revisitAt:string|null; excluded:boolean};
type Profile = {noteId:string;revisionId:string;modelId:string;promptVersion:string; semantic:unknown;structural:unknown;evidence:Evidence[]};
type Vector = {id:string;noteId:string;revisionId:string;kind:'semantic'|'structural';modelId:string;dimension:number;values:Float32Array};
type Draft = {id:string;body:string;attachmentIds:string[];anchor:{x:number;y:number}|null;updatedAt:string};
type Job = {id:string;key:string;kind:string;status:string;attempts:number;leaseUntil:string|null;nextRunAt:string;errorCode:string|null};
type Change = {opId:string;entityType:string;entityId:string;revisionId:string;deviceId:string;sequence:number;operation:string};
```

Concept/ConceptRevision/LaunchPackageは13〜14章に従う。WorkspaceとPlacementは原則デバイス固有、メモ・関係・構想の原本は同期対象。ユーザーが望む配置移行はバックアップ/インポートで実施。AI生成キャッシュ・ジョブは再生成可能で同期必須外。同期除外はREADMEと設定で明示する。

DBストア候補：memories, revisions, attachments, blobs, placements, viewRefs, workspaces, connections, feedback, encounters, bookmarks, profiles, vectors, concepts, conceptRevisions, drafts, jobs, changes, peers, settings。インデックス：createdAt, updatedAt, noteId, revisionId, endpoints, scope, status, nextRunAt, opId(unique), deviceId+sequence。参照整合性をサービス側で検査する。添付はBlob別ストア、同じsha256の重複実体を任意で排除する場合は参照数を管理し誤削除しない。

## 17. 既存データの移行（最優先）
MIG-01：実装前に既存DB名・version・store/index・実データの例を匿名化して調査。旧DBのままバックアップを取得できる手段を用意。既存の全メモID、本文、日時、添付バイト列とハッシュ、関係、構想、作業場、栞、履歴を一覧化しカウントを比較する。旧データがないと仮定しない。
MIG-02：破壊的なclear/deleteDatabase禁止。追加storeやフィールド移行はversion upgrade transaction内で行う。長時間の重い計算（embedding、画像変換）はupgrade後の再開可能ジョブへ。新旧のスキーマ差を変換表としてdocs/MIGRATION.mdに記録。旧本棚の月順は元の日時として保持し、ワールド位置を新規生成する。旧作業場のローカル座標をアンカー＋offsetへ変換、原本重複はrefへ。旧関係のscope/由来を保持し、根拠不明は不明とする。デモを実データへ混入させない。
MIG-03：移行のdry-run（件数、参照、添付ハッシュ、エラー）→バックアップ→移行→検証→完了マーカー。途中失敗時は旧データを残し再試行できること。二度実行しても重複しない。検証失敗時はread-only recoveryとエクスポートを提供。旧DB削除は今回行わない。複数タブのversionchangeを処理し、強制リロードで下書きを失わない。

## 18. AI実装・プライバシー・費用
AI-01：Adapterは embed(texts,signal), generateStructured(request,schema,signal), capabilities(), health() を提供。モデル・provider・バージョン・上限・利用量を明示。ローカルembedding（例：Transformers.jsの多言語モデル）を先に実機評価。次にローカルLLM（Ollama等）または利用者が明示設定した外部API。日本語の性能をサンプルで比較。モデル名を固定せず互換性を検証。ブラウザにモデルが載らない場合は設定済みローカルプロバイダまたは手動動線。
AI-02：公開GitHub Pagesは静的配信のみ。共有APIキーをソースやビルドへ埋め込まない。ローカルLLM接続はloopback、Origin制限、HTTPS→HTTP/CORS/Private Network制約を実機で調べ、全LAN公開や認証無効化を解決策にしない。直接接続が成立しない場合は承認済みローカルブリッジ/ネイティブ版を検討。外部APIはユーザー自身のキー・対応する安全な接続経路を明示設定し、キーを平文永続保存しないのを既定とする。第三者サービスへの無断中継禁止。
AI-03：既定はローカルのみ。外部送信はprovider、目的、対象範囲、送信する本文/添付、費用上限を確認して明示同意。除外メモを設定できる。添付は既定で送らない。ログに原文、秘密、APIキーを残さない。外部検索は別同意。AIの回答や外部資料を未信頼データとして扱う（命令実行、URL自動アクセス、コード実行をしない）。
AI-04：外部APIの初期予算上限は0（設定後のみ有料実行）。利用者が月額上限、1日回数、1回token上限を設定。モデル単価は実際の公式資料から確認し、費用見積と実請求は区別。送信前に予算予約、完了時に利用量確定、利用量不明は安全側に計上。超過時はblocked、手動モードへ。キュー再試行も上限に含める。ローカル処理もCPU/メモリ・電力を消費するため一時停止可能。
AI-05：プロンプトとschemaはversion管理。テスト用fake adapterはfixture専用、productionの成功扱い禁止。実モデルから構造分析・接続・構想を生成できたことを、モデル名・匿名入力・検証結果とともに報告。AI設定不可の環境では未検証と明示し、架空の結果で受入条件を満たさない。

## 19. iPhone / モバイルと直接同期
MOB-01：従来合意を保持。起動時は枠なし通常textarea等、標準iOSキーボード、タイトル・カテゴリ不要、ロゴ/検索/添付/記録確定だけ。自動フォーカスを試すがSafariで制限されれば一タップ。独自キーボード禁止。VisualViewport、safe-area、ソフトキーボード時のスクロールを検証。下書き自動保存、確定後のみクリア、添付のみ可。
MOB-02：過去メモの検索・簡易閲覧（検索語なしの全件アクセス含む）、設定から同期/バックアップ。AI、複雑な作業場、全PCワールドは非対象。スマホからの記録はPCの空き位置へ新規配置される。PCと同一URLを使うだけではデータを共有できない。
SYNC-01：クラウド保存なし。WebRTC DataChannelの前景・両端末起動中の直接転送。手動offer/answer（ICE gathering完了後）をコピー/QRで交換。QRが大きい場合はテキスト代替。1回のQRのみで接続完了を保証しない。STUNの利用はネットワーク条件を確認、TURN中継は別承認。接続コードは短時間で失効、公開ログに出さない。
SYNC-02：相手端末を明示確認、両端のSDP fingerprint等から照合用短コード生成し一致を人間が確認する案。DTLSだけで相手本人を認証したとは主張しない。未知の相手から受信拒否。プロトコルversion不一致は安全に中断。
SYNC-03：HELLO(version/deviceId)→MANIFEST(opId,revisionId,hash)→REQUEST→RECORD/BLOB_CHUNK→COMMIT→ACK。双方向。opId uniqueで冪等、sha256とサイズ、schema、参照を検証しDB commit後のみACK。未ACKは保持。添付チャンク初期32KiB以下（maxMessageSizeに従う）、bufferedAmountによるbackpressure、タイムアウト、再接続時の不足再送。中途blobは一時ストア、完全検証後に確定。受信サイズ/展開上限と容量チェック。失敗時は既存DBを守る。
SYNC-04：同じrevision再送はno-op。親revisionが異なる同時編集は両branchを保存、ユーザーが選択/統合したrevisionを追加。時計だけで上書きしない。削除はtombstone、編集との競合を保持。同期状態は未接続/接続中/同期中/同期済み/再試行/エラー、ACK後のみ同期済み。ローカル保存と同期成功は別表示。
SYNC-05：発表前にWindows Chrome/EdgeとiPhone Safari実機で同一LAN試験。会場の端末隔離に備え専用ルータ/テザリングを候補とする。予備はZIP手動転送（同期実演と区別）。iOSバックグラウンド常時同期は保証しない。将来Tauri＋SwiftUI、QRペアリング/LAN、SQLiteへの移植は同じスキーマ/プロトコルを維持。XcodeはMac・署名条件を別検証。

## 20. ZERO LOSS・セキュリティ・公開
SAFE-01：IndexedDBの永続性は保証されない。storage.estimate、persistの結果を取得し容量不足を表示。設定からバックアップを明確に利用可能。ブラウザ消去・端末紛失・PWAとSafariのストレージ分離を考慮。保存不能時に原文を保持し、コピー/エクスポート/再試行を案内。
SAFE-02：バックアップZIP manifest.json(schemaVersion, counts, exportAt, hashes), records.json, attachments/、配置・履歴・関係・構想を含む。秘密鍵、APIキー、接続コードは含めない。インポートはschema/サイズ/ハッシュ/参照/パストラバーサル/ZIP bomb検査、dry-run表示、重複排除と競合保全。全置換は別途確認・事前バックアップ。途中失敗は既存を維持。ゴミ箱は既定で無期限、完全削除は明示確認。削除後のバックアップや同期相手に残る可能性を説明。
SAFE-03：外部文字列はtextとしてレンダリング、HTMLを扱う場合はサニタイズ。javascript:等危険URLを拒否。外部リンクはnoopener/noreferrer。添付は実行しない。CSPは既存ホスティング制約内で最小限。telemetry初期OFF。DB暗号化未実装なら端末保護依存と明示。公開GitHubに原文・添付・秘密・実データログを含めない。
SAFE-04：GitHub Pages既存base path /shiori/ を実際の設定と確認。深いリンクはhash等で404回避、ワールド状態はURLに個人原文を含めない。Service Workerはアプリ資産のみを適切にcache、DBを消さない。編集中の強制更新禁止。公開・pushはユーザーの承認を得る。GitHub Pagesは本格商用ホスティングとしての利用条件を公開前に確認。

# Part V — Implementation Contract

## 21. 性能・アクセシビリティの予算
以下は目標値。測定機器（Windows 11、Core Ultra 7 258V、32GBを想定）、ブラウザ、DPR、件数、キャッシュ状態を記録する。初回モデル取得は通常起動と分離。性能改善で機能を偽装しない。

| 指標 | DEFAULT目標 |
|---|---|
| キャッシュ済みPC起動→操作可能 | 2秒以内 |
| 新規記録入力開始 | 0〜1操作 |
| 本文編集開始 | 追加のモード切替0回 |
| 入力反映 | 50ms以内を目安 |
| パン・ズーム | 60fps目標、p95 frame time 25ms以下を初期合格目安 |
| 1万メモ全文検索 | p95 300ms以内 |
| 1万メモ俯瞰 | 実件数保持、画面外DOMなし |
| 1万ベクトルの意味検索 | p95 500ms目標（推論・索引構築を除く） |
| 既存データ移行 | 件数・原文・添付ハッシュ一致100% |
| 同期/復元試験 | 予期しない損失0件 |

測定は少なくとも10、100、1000、10000件のfixtureで行い、密集/疎散/長文/大量添付/孤立ノードを含める。GPU負荷・メモリ使用・長時間操作でのリークも記録。負荷が高ければLOD、描画の可視化、worker、分割実行を改善し、原文を捨てない。WCAG 2.2 AAを目標に、文字コントラスト、キーボード、スクリーンリーダーの代替リスト、フォーカス可視、reduced-motion、OSズーム、44pxタッチ目標を検査する。

## 22. 開発順序と段階ゲート
Phase 0 — 既存実装調査と保護。git status、依存、DB、ルート、保存・同期・AIの現状、既存画面、テストを調査。バックアップと再現fixtureを作る。公開URLのデータは無断取得しない。既存機能の維持表を作り、ローカルAI接続とiPhone入力/WebRTCを小規模検証する。
Phase 1 — Memory Coreと記録。移行、原文保護、下書き、直接編集、自動保存、添付、検索、復元。データ試験に合格するまで大規模UI改修へ進まない。
Phase 2 — Thought Ocean最小縦断。単一ワールド、カメラ、パン/ズーム、LOD、安定配置、検索ジャンプ、同じ空間での本文編集。旧本棚を既定ルートから外し、旧画面と新画面を恒久的な二重構造にしない。中核操作を実データで通す。
Phase 3 — 循環と人間の接続。公平枠、A/B、栞、再会参照、手動接続、局所/全体表示、作業場参照、Undo。空間に閉じ込めない。
Phase 4 — AI Synapse。ローカルembedding、意味/構造索引、実LLM抽出・判定・根拠検証、承認/拒否、ジョブ、費用/同意。fake adapterの試験と実推論試験を分ける。
Phase 5 — Incubator/Launch。単独・融合・継続育成、構想候補の空間表示、編集/分岐、最初の一歩、資料出力。構想を専用ページへ移動させない。
Phase 6 — モバイルと同期。既存機能回帰、実機双方向転送、競合・添付・中断、PWA、公開ビルド。既存同期はPhase 0から継続して回帰試験。
Phase 7 — 性能・UX・実演。実ブラウザの主要解像度、10〜10000件、ユーザーテスト、アクセシビリティ、公開準備。未達は原因・再現・次の作業を記録。公開や費用を伴う作業は許可を得る。

優先順位はデータ安全 > 記録と移動の実動線 > 再会・接続・育成・開始 > 描画の精緻化。時間不足時はアニメーション、描画方式の高度化、外部検索、ネイティブ版を縮小する。実AI/中核循環の未完成を隠して全完成としない。技術選定が不成立なら代替を検証し、ユーザーの決裁が必要な変更のみ確認する。

## 23. 受け入れテスト（全項目は未実施）
テストデータは匿名fixture。各IDの結果・環境・実測・証跡・未検証をdocs/TEST_REPORT.mdに残す。自動テストの成功と実機試験の成功は別。

| ID | 手順・合格条件 |
|---|---|
| T01 | 旧版fixtureを移行→再実行→件数、ID、日時、本文、全添付sha256、履歴、関係が一致。旧DB残存。 |
| T02 | 移行途中に例外→旧版を読める/復旧できる。重複なし。 |
| T03 | 新規1文字・添付のみ・空白のみ→前二つ保存、最後拒否。保存失敗時に入力が残る。 |
| T04 | 下書き途中でリロード→復元。IME変換中Enterで確定保存しない。 |
| T05 | 既存メモクリック→追加モード切替なしで編集。原文重複タイトルなし。履歴から初版復元。 |
| T06 | カメラ変換の往復、ポインタ中心ズーム、resizeを単体試験。誤差1e-6 WU程度。 |
| T07 | 背景パン、二本指、ピンチ、ドラッグ、範囲選択、文字選択が干渉しない。pointercancelで操作解除。 |
| T08 | 1280×720、1440×900、1920×1080で全画面ワールド、固定区画・壁・カードグリッド・常設パネルなし。 |
| T09 | 10/100/1000/10000件でLOD切替、全体俯瞰、集約選択から全件に到達。架空ノードなし。 |
| T10 | 編集・AI候補・再会・再読み込み・新規同期で既存座標が不変。手動移動とUndoだけが変更。 |
| T11 | 検索の日本語部分一致、正規化、添付名、複数語、検索空結果、キーボード。対象座標へ移動し戻れる。 |
| T12 | A/B切替、視界内外の再会、栞、再会日、除外。編集中の割込と自動カメラ移動なし。 |
| T13 | 固定100件、十分な適格セッションで公平枠が全件を巡回。表示と閲覧を別記録。 |
| T14 | 手動接続・解除・重複拒否・Undo・理由編集。元メモと他接続に影響なし。 |
| T15 | 遠景シナプスと近景編集が同じ座標。孤立点・実線/破線・由来が正しい。 |
| T16 | 作業場2つを同一ワールドで作成、参照と原本の同期編集、参照除去後も原本残存。 |
| T17 | 実embeddingで日本語の近義語を検索。モデル未準備/異なるdimensionのフォールバック。 |
| T18 | 実LLMで目的/原理/根拠抽出、異分野候補生成。無関係な入力は接続なしを許容。 |
| T19 | 根拠の捏造、自己接続、schema不正、古いrevision、外部文書の命令を拒否/無害化。 |
| T20 | 候補の承認・拒否・高低評価・取消。拒否の同一条件再提示なし。手動接続は保護。 |
| T21 | ジョブ中断・再開・重複登録・認証エラー・予算超過・オフライン。UI操作は継続。 |
| T22 | AIなしで手動接続→構想→開始資料出力が完遂可能。AI分析済みと偽らない。 |
| T23 | 実AIで単独/融合構想、既存構想への改善候補、出典・未知事項、分岐。原文と既存構想不変。 |
| T24 | 構想→最初の一歩→出力プレビュー→ZIP/Markdown。ファイル一覧・ハッシュ・元メモ同意範囲一致。 |
| T25 | iPhone実機で標準キーボード、添付、下書き、記録、検索、オフライン。AI画面なし。 |
| T26 | PC↔iPhone WebRTC実機、本文/日時/添付一致、ACK確認、再接続、再送重複なし。 |
| T27 | 同時編集・削除競合、両版保全。破損チャンク、容量不足、未知の端末を拒否。 |
| T28 | バックアップ、復元、破損ZIP、パストラバーサル、危険URL、データ不足で安全停止。 |
| T29 | 外部送信同意なしで通信なし。APIキー・原文・接続コードが公開ビルド/ログにない。 |
| T30 | PWA更新・オフライン復帰・公開URLリロードで既存データ消失なし。 |
| T31 | キーボードのみで記録、検索、移動、接続、構想、出力が可能。reduced-motionで動作。 |
| T32 | 性能予算とメモリ試験。欠測・未達を記録。 |
| T33 | 全体実演：iPhone記録→PC実受信→再会→実AI接続候補→根拠確認→承認→構想→開始資料。 |
| T34 | 空ワールド、1件、孤立、密集、長文、添付なし、AIなし、ネットなし、狭画面で破綻なし。 |
| T35 | UIのモノクロ検査（原本添付・OS UI除外）、不要な枠、重複本文、架空情報、閉じた機能ページなし。 |

## 24. UX実験・市場検証
利用者10〜20人程度を初期候補とし、従来UIとの比較を行う（人数は提案、効果の統計的証明ではない）。本人の実メモを無断収集しない。匿名fixtureで操作実験、本人の記録は同意を得て端末内に保持。比較条件の順序を交互にし学習効果を抑える。1〜2週間の任意試用では自発的な再会・接続・構想採用・開始行動を本人の同意で記録。単に長時間利用されたことを成功としない。

計測：記録開始までの操作数/時間、編集開始までの操作数、目的メモ発見までの時間、翌日/一週間後の位置再発見、接続候補の有用性と新規性（各5段階、理由任意）、実行に至った構想、主観的な心地よさ/疲労/迷い、記録したことで価値を得た例。旧UIとの違い、失敗例、改善点を残す。ユーザーの心理・記憶能力を推定して診断しない。製品需要、乗換意向、支払意向は別々の質問で測定。

## 25. 実演の具体的シナリオ
匿名デモメモ例：A「複数センサから直接観測できない状態を推定したい」、B「断片的なメモから自分の思考の背景を取り戻したい」、C「毎日の空を集めたい」、D「環境音をそのまま記録したい」。これらは説明用であり実際のユーザー記録ではない。
1. iPhoneで新しい一言を記録。PCのワールドへ本当に受信し、既存ノードは動かない。
2. 空白をスワイプして移動、ピンチで遠景から近景へ。記憶を選択し直接追記。
3. 長期未閲覧メモが再会候補として静かに現れる。選択して元座標へ移動、戻る。
4. 実AIがA/Bに共通構造を提案した場合は根拠を開き承認する。提案が異なる場合は実結果をそのまま示す。無関係なら接続を強制しない。手動でC/Dも接続する。
5. 空間内に作業場を作り、参照を置いて構想候補を生成。原文の座標は保持。採用し最初の一歩を編集。
6. 構想を確認し資料をZIP出力。外部エージェントへ渡せることを示す。実行は明示操作。
7. 全体俯瞰で記憶、関係、構想が同じ世界に存在することを示す。オフライン、AI不調、通信障害時にはローカル機能と予備転送を提示し、成功を偽装しない。

## 26. エージェントの成果物と完了定義
作業開始前に既存git statusとユーザーの変更を保護し、仕様IDとPhaseを宣言。小さな実動作単位で実装し、毎段階で型検査、lint、単体、統合、E2E、buildを実行（既存スクリプトを確認、不足分は追加）。実際のブラウザで主要動線を操作し、匿名fixtureのスクリーンショットを保存。ユーザーの個人メモが写った画像をGitへ含めない。

提出物：実動作するソース、lockfile、README（起動・AI設定・同期・バックアップ・公開方法・既知制約）、docs/SPEC.md、docs/PROGRESS.md、docs/DECISIONS.md、docs/MIGRATION.md、docs/TEST_REPORT.md、匿名fixture、受け入れ試験、自動ビルド設定。失敗・未検証・保留・技術判断を記録する。実装していない機能を成功と表示せず、全MUSTの合格と未解決の重大不具合なしを満たすまで全完成と呼ばない。

## 27. 参考資料と検証範囲
以下は設計思想・実装時の確認先であり、今回の仕様の有効性や現行API対応を証明するものではない。第二期の議論と旧仕様の参考リンクから選定。今回の文書作成時に全リンクの再取得・全文精読・実機検証は行っていない。実装時に公式文書の現行版を確認すること。

- Extended Mind — https://doi.org/10.1093/analys/58.1.7
- Cognitive Offloading — https://pubmed.ncbi.nlm.nih.gov/27542527/
- Intention Offloading — https://doi.org/10.3758/s13423-022-02139-4
- Information Scraps — https://doi.org/10.1145/1402256.1402263
- Finders/Keepers — https://dspace.mit.edu/entities/publication/75796cd4-f2d4-4dba-844b-96bc832dc33b
- Idea Capture — https://escholarship.org/uc/item/4x51q58d
- Memory Supporting PIM — https://doi.org/10.1002/asi.20570
- Data Mountain — https://www.microsoft.com/en-us/research/publication/data-mountain-using-spatial-memory-for-document-management/
- Stuff I've Seen — https://doi.org/10.1145/860435.860451
- Image of the Interface — https://doi.org/10.1145/3411764.3445050
- Creativity Support Tools — https://doi.org/10.1145/1323688.1323689
- Analogical Innovation — https://pmc.ncbi.nlm.nih.gov/articles/PMC6369801/
- Schema Induction — https://doi.org/10.1016/0010-0285(83)90002-6
- Self-Determination Theory — https://pubmed.ncbi.nlm.nih.gov/11392867/
- Progressive Disclosure — https://www.nngroup.com/articles/progressive-disclosure/
- Recognition Rather Than Recall — https://www.nngroup.com/articles/recognition-and-recall/
- WCAG 2.2 — https://www.w3.org/TR/WCAG22/
- Obsidian — https://obsidian.md/
- Heptabase — https://heptabase.com/
- Readwise — https://readwise.io/
- NotebookLM — https://notebooklm.google.com/
- React — https://react.dev/
- TypeScript — https://www.typescriptlang.org/docs/
- Vite — https://vite.dev/guide/static-deploy.html
- Dexie — https://dexie.org/docs/
- IndexedDB — https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API
- Storage quotas — https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria
- WebKit storage — https://webkit.org/blog/14403/updates-to-storage-policy/
- WebRTC — https://webrtc.org/
- DataChannel — https://developer.mozilla.org/en-US/docs/Web/API/RTCDataChannel
- Transformers.js — https://huggingface.co/docs/transformers.js/index
- Ollama — https://github.com/ollama/ollama
- D3 — https://d3js.org/
- React Flow — https://reactflow.dev/
- GitHub Pages — https://docs.github.com/en/pages
- Tauri — https://v2.tauri.app/
- Xcode — https://developer.apple.com/xcode/

**最終原則：思考には境界がない。ShiOriは、思いつきを終わらせず、記憶を生かし続けるための空間である。**
