import { draftEntity } from '@shiori/storage';
import type { Repo, WriteOp } from '@shiori/storage';
import type { Category, Note, Relation } from '@shiori/core';

/**
 * Anonymous sample data for demonstrations. Every note is flagged `demo` and
 * shown with a 「デモ」 badge; relations use origin "demo". None of it claims
 * to be AI output or real research.
 */
const SAMPLES: [number, string, number][] = [
  [700, '朝の散歩で、同じ道でも季節で聞こえる音が違うと気づいた。音で季節を記録する日記はどうだろう。', 0],
  [680, '図書館の返却ポストに入っていた付箋。誰かの読書の途中経過が残っていた。', 0],
  [655, '会議のメモは決定事項しか残らない。迷った経緯こそ後で役に立つのでは。', 1],
  [640, '古いノートを読み返すと、当時は気づかなかったつながりが見える。', 1],
  [610, '料理のレシピを「失敗した版」も含めて残すと上達の記録になる。', 0],
  [590, '駅の掲示板の手書き文字。デジタルでは失われる筆圧の情報。', 2],
  [560, '問い：思いつきを忘れる不安が、考える余裕を奪っていないか。', 1],
  [540, '本棚の並びそのものが自分の興味の地図になっている。', 1],
  [520, '短い詩を一日一行だけ書く。続けると季節の流れが見える。', 2],
  [500, '旅先で拾った切符の写真。場所と時間の手がかりは文字より強い。', 0],
  [470, '付箋を壁に貼って並べ替えると、文章の構成が急に見えることがある。', 1],
  [450, '子どもの頃の遊びのルールを思い出して書き出してみる。', 2],
  [420, '家計簿を続けられないのは、入力の手間より振り返る場がないから。', 0],
  [400, '問い：記録を「整理しなくてよい」と思えたら、もっと書けるのでは。', 1],
  [380, '朝と夜でアイデアの質が違う気がする。時間帯でタグを付けてみる？', 1],
  [350, '植物の成長を毎週撮る。並べると時間が目に見える。', 0],
  [330, '昔の手紙の書き出しの言葉を集めたい。', 2],
  [300, '散らばったメモ同士を線で結ぶと、一枚の地図になる。', 1],
  [280, '地域の小さな祭りの記録を残す人が減っている。', 0],
  [250, '短編のアイデア：失くしたものだけが集まる図書館。', 2],
  [230, '考えが煮詰まったら、半年前の自分のメモを一つだけ読む。', 1],
  [200, '自転車で通る坂の名前を調べたら、昔の地名が残っていた。', 0],
  [180, '問い：思い出すことと、見せられることは同じだろうか。', 1],
  [150, '週末に作る小さな木の箱。用途は決めずに作る。', 2],
  [120, '読書メモを本の中の位置ではなく、読んだ日付で並べてみる。', 1],
  [100, '雨の日の音を録音しておくと、あとで集中のBGMになる。', 0],
  [75, 'プロジェクトの始まりは、たいてい誰かの小さな違和感。', 1],
  [60, '手帳の余白に描いた落書きにも、その日の気分が残る。', 2],
  [40, '三つの古いメモをつなげたら、新しい企画の形になった。', 1],
  [20, '問い：記録から実行までの距離をどう縮めるか。', 1],
  [9, '近所の古本屋の店主が話していた、本の「前の持ち主」の痕跡。', 0],
  [3, '今週考えたことを、来月の自分に栞として渡す。', 1],
];

const CATEGORIES: [string, string][] = [
  ['暮らし（デモ）', '#7d8f69'],
  ['思考（デモ）', '#6f8592'],
  ['創作（デモ）', '#9a7b6f'],
];

const LINKS: [number, number, string][] = [
  [2, 3, '経緯を残すと後で読み返せる'],
  [3, 20, '過去のメモを読み返す習慣'],
  [6, 13, '忘れる不安と整理の負担'],
  [10, 17, '並べ替え・結び付けで構造が見える'],
  [17, 28, 'つなげると企画になる'],
  [26, 29, '始まりから実行まで'],
  [9, 15, '写真で時間を記録する'],
  [0, 25, '音の記録'],
  [7, 24, '並び順が地図になる'],
];

export async function addDemoData(repo: Repo): Promise<number> {
  const categories = CATEGORIES.map(([name, color]) => draftEntity<Category>({ name, color }));
  await repo.write(categories.map((record) => ({ type: 'category', record })));
  const now = Date.now();
  const notes: Note[] = [];
  for (const [daysAgo, body, category] of SAMPLES) {
    const createdAt = new Date(now - daysAgo * 86_400_000 - (body.length % 7) * 3_600_000).toISOString();
    notes.push(await repo.createNote({ body, createdAt, demo: true, categoryIds: [categories[category].id] }));
  }
  const ops: WriteOp[] = LINKS.map(([a, b, reason]) => ({
    type: 'relation',
    record: draftEntity<Relation>({
      sourceNoteId: notes[a].id,
      targetNoteId: notes[b].id,
      type: 'related',
      origin: 'demo',
      evidence: '',
      reason,
      strength: 1,
      confidence: null,
      rating: 0,
      status: 'active',
      sourceRevisionIds: [notes[a].rev, notes[b].rev],
    }),
  }));
  await repo.write(ops);
  await repo.setMeta('demoCategoryIds', categories.map((c) => c.id));
  return notes.length;
}

export async function removeDemoData(repo: Repo): Promise<number> {
  const demo = await repo.db.notes.filter((n) => n.demo).toArray();
  for (const note of demo) await repo.purgeNote(note.id);
  const ids = (await repo.getMeta<string[]>('demoCategoryIds')) ?? [];
  await repo.write(ids.map((id) => ({ type: 'category' as const, id, remove: true as const })));
  return demo.length;
}
