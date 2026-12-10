import { draftEntity } from '@shiori/storage';
import type { Repo, WriteOp } from '@shiori/storage';
import type { Category, Note, Relation } from '@shiori/core';

/**
 * Anonymous sample data for demonstrations. Every note is flagged `demo` and
 * shown with a 「デモ」 badge; relations use origin "demo". None of it claims
 * to be AI output or real research.
 */
const SAMPLES: [string, number][] = [
  ['朝の散歩で、同じ道でも季節で聞こえる音が違うと気づいた。音で季節を記録する日記はどうだろう。', 0],
  ['図書館の返却ポストに入っていた付箋。誰かの読書の途中経過が残っていた。', 0],
  ['会議のメモは決定事項しか残らない。迷った経緯こそ後で役に立つのでは。', 1],
  ['古いノートを読み返すと、当時は気づかなかったつながりが見える。', 1],
  ['料理のレシピを「失敗した版」も含めて残すと上達の記録になる。', 0],
  ['駅の掲示板の手書き文字。デジタルでは失われる筆圧の情報。', 2],
  ['問い：思いつきを忘れる不安が、考える余裕を奪っていないか。', 1],
  ['本棚の並びそのものが自分の興味の地図になっている。', 1],
  ['短い詩を一日一行だけ書く。続けると季節の流れが見える。', 2],
  ['旅先で拾った切符の写真。場所と時間の手がかりは文字より強い。', 0],
  ['付箋を壁に貼って並べ替えると、文章の構成が急に見えることがある。', 1],
  ['子どもの頃の遊びのルールを思い出して書き出してみる。', 2],
  ['家計簿を続けられないのは、入力の手間より振り返る場がないから。', 0],
  ['問い：記録を「整理しなくてよい」と思えたら、もっと書けるのでは。', 1],
  ['朝と夜でアイデアの質が違う気がする。時間帯でタグを付けてみる？', 1],
  ['植物の成長を毎週撮る。並べると時間が目に見える。', 0],
  ['昔の手紙の書き出しの言葉を集めたい。', 2],
  ['散らばったメモ同士を線で結ぶと、一枚の地図になる。', 1],
  ['地域の小さな祭りの記録を残す人が減っている。', 0],
  ['短編のアイデア：失くしたものだけが集まる図書館。', 2],
  ['考えが煮詰まったら、半年前の自分のメモを一つだけ読む。', 1],
  ['自転車で通る坂の名前を調べたら、昔の地名が残っていた。', 0],
  ['問い：思い出すことと、見せられることは同じだろうか。', 1],
  ['週末に作る小さな木の箱。用途は決めずに作る。', 2],
  ['読書メモを本の中の位置ではなく、読んだ日付で並べてみる。', 1],
  ['雨の日の音を録音しておくと、あとで集中のBGMになる。', 0],
  ['プロジェクトの始まりは、たいてい誰かの小さな違和感。', 1],
  ['手帳の余白に描いた落書きにも、その日の気分が残る。', 2],
  ['三つの古いメモをつなげたら、新しい企画の形になった。', 1],
  ['問い：記録から実行までの距離をどう縮めるか。', 1],
  ['近所の古本屋の店主が話していた、本の「前の持ち主」の痕跡。', 0],
  ['今週考えたことを、来月の自分に栞として渡す。', 1],
  ['夕方の商店街、閉店間際の匂いがいちばん記憶に残る。', 0],
  ['冷蔵庫の残り物で作った汁物が意外とおいしかった。分量を控えておく。', 0],
  ['洗濯物を干す順番に自分なりのルールがあると気づいた。', 0],
  ['ベランダのミニトマト、今年は八個収穫。', 0],
  ['電車で隣の人が読んでいた文庫本の装丁がきれいだった。', 0],
  ['週に一度は知らない道で帰ってみる。', 0],
  ['近所のパン屋が月曜休みになった。', 0],
  ['古い腕時計の電池を替えたら、また動き出した。', 0],
  ['台所の引き出しを整理したら、同じ栓抜きが三つ出てきた。', 0],
  ['夏の終わりの夕立。アスファルトの匂い。', 0],
  ['湯船の温度を一度下げただけで、寝つきがよくなった気がする。', 0],
  ['祖母の家の黒電話の重さを、手がまだ覚えている。', 0],
  ['散歩の途中で見つけた小さな神社。由来の看板を写真に撮った。', 0],
  ['コーヒー豆を変えたら朝の気分が少し変わった。', 0],
  ['スーパーの棚の並びが変わって、いつもの物が見つからない。', 0],
  ['夜の公園のブランコが風で揺れていた。', 0],
  ['月末に一か月分のレシートを眺めると、生活の形が見える。', 0],
  ['金木犀が咲き始めた。毎年同じ週に気づく。', 0],
  ['部屋の照明を暖色にしたら、夜に本を読む時間が増えた。', 0],
  ['近所の川沿いでカワセミを見た。', 0],
  ['冬物を出した。去年の自分がポケットに入れたメモが出てきた。', 0],
  ['商店街のくじ引きで、ティッシュを五箱もらった。', 0],
  ['朝焼けがきれいな日は、だいたい午後に雨が降る気がする。', 0],
  ['図書館の新刊棚は、その街の関心の鏡かもしれない。', 0],
  ['鍋の季節。具材の切り方で味が変わるのはなぜだろう。', 0],
  ['毛布を一枚足した。季節の境目は寝具で分かる。', 0],
  ['年賀状の住所録を見直す時期になった。', 0],
  ['イチョウの葉で道が黄色くなっていた。', 0],
  ['問い：「わかった」と感じる瞬間は、何がつながったときなのか。', 1],
  ['人に説明しようとすると、自分の理解の穴が見つかる。', 1],
  ['メモは未来の自分への手紙。宛先が分かると書き方も変わる。', 1],
  ['問い：忘れることにも役割があるのでは。', 1],
  ['考えごとは机より、歩いているときのほうが進む。', 1],
  ['書いたことを一度寝かせると、翌朝には違って読める。', 1],
  ['同じテーマを違う季節に考えると、結論が少しずつずれる。', 1],
  ['問い：整理された記録と、散らかった記録、どちらが発想に効くか。', 1],
  ['他人のメモの取り方を見ると、その人の考え方が分かる。', 1],
  ['一つの言葉を辞書で引くと、意外な隣の言葉に出会う。', 1],
  ['考えを図にすると、足りない矢印が目立つ。', 1],
  ['問い：記憶の「場所」は、頭の中でどう決まるのか。', 1],
  ['手で書くと遅いぶん、言葉を選ぶ時間が生まれる。', 1],
  ['「なんとなく」を言葉にしておくと、あとで理由が見つかることがある。', 1],
  ['問い：比べる相手を変えると、同じ出来事の意味が変わる。', 1],
  ['過去の自分の意見に反論してみる練習。', 1],
  ['疑問を疑問のまま置いておける場所が欲しい。', 1],
  ['アイデアは量より、戻ってこられる場所があるかどうか。', 1],
  ['問い：よい問いは、どこから来るのだろう。', 1],
  ['二つの関係ない話題が、同じ週に頭に浮かんだのは偶然か。', 1],
  ['作業の区切りに一行だけ振り返りを書く。', 1],
  ['迷ったときの選択肢を全部書き出すと、本当の悩みが一つに絞れる。', 1],
  ['昔の自分のメモに「今ならこう考える」と書き足したい。', 1],
  ['問い：自分の興味は、いつから変わったのだろう。', 1],
  ['長い文章を書く前に、見出しだけを並べる。', 1],
  ['考えが行き詰まったら、反対の立場で一段落書く。', 1],
  ['問い：記録を見返すきっかけは、何がいちばん自然か。', 1],
  ['ものごとの「始まり」を記録しておくと、終わり方も見えてくる。', 1],
  ['人の話でいちばん覚えているのは、結論より例え話。', 1],
  ['一日の終わりに「今日いちばん考えたこと」を一つだけ選ぶ。', 1],
  ['問い：時間がたってから価値が出るメモの特徴は何か。', 1],
  ['短い言葉ほど、あとで読むと意味が広がる。', 1],
  ['今年考えたことを、来年の自分はどう読むだろう。', 1],
  ['問い：思考の「寄り道」を残す方法。', 1],
  ['短編のアイデア：毎晩同じ夢の続きを見る郵便配達員。', 2],
  ['色鉛筆で空の色だけを毎日塗る。', 2],
  ['詩の一行：「片づけた机に、昨日の音が残っている」。', 2],
  ['古いボタンを集めて小さな額に並べたい。', 2],
  ['物語の舞台：地図に載っていない駅。', 2],
  ['消しゴムはんこで季節の印を作る。', 2],
  ['短編のアイデア：記憶を預かる質屋。', 2],
  ['毎朝の影の長さをスケッチする。', 2],
  ['廃材で鳥の巣箱を作る計画。', 2],
  ['詩の一行：「雨音だけが時間を数えている」。', 2],
  ['キャラクター案：何でも二つずつ持ち歩く少女。', 2],
  ['手作りの栞を本に合わせて作る。', 2],
  ['物語の小道具：止まったままの時計塔。', 2],
  ['紙を折って作る小さな本。中身は白紙のまま。', 2],
  ['短編のアイデア：落とし物の気持ちで書く日記。', 2],
  ['身近な音を集めて一分の作品にしたい。', 2],
  ['布の切れ端でパッチワークのしおり。', 2],
  ['詩の一行：「ポケットの中で冬がほどける」。', 2],
  ['物語の舞台：夜だけ開く文房具店。', 2],
  ['写真の構図を真似して、同じ場所を別の季節に撮る。', 2],
  ['短編のアイデア：返事の来ない手紙を書き続ける灯台守。', 2],
  ['粘土で小さな家の模型。窓の数を毎日増やす。', 2],
  ['見慣れた文字を左手で書くと、別の人の字になる。', 2],
  ['物語の冒頭：「その町では、忘れ物が雪のように降った」。', 2],
  ['葉っぱの拓本を集めた小さな図鑑。', 2],
  ['詩の一行：「階段の途中で、季節が入れ替わる」。', 2],
  ['キャラクター案：地図を描くのが下手な探検家。', 2],
  ['古いカレンダーの写真を切り抜いてコラージュ。', 2],
  ['短編のアイデア：一日だけ時間が逆に流れる商店街。', 2],
  ['ガラス瓶に季節の小物を詰めて並べる。', 2],
  ['物語の小道具：書いた文字が少しずつ消えるノート。', 2],
  ['冬至の日の影を一枚の絵にしたい。', 2],
  ['詩の一行：「ストーブの音が、夜を小さくする」。', 2],
  ['キャラクター案：迷子の手紙を届ける猫。', 2],
  ['年末に一年分の落書きを綴じて一冊にする。', 2],
  ['昔の日記の書き出しだけを集めて詩にする。', 2],
  ['旅行の計画は、目的地より途中の駅を先に決めると面白い。', 0],
  ['問い：「片づけ」と「捨てる」は、記録では別のことでは。', 1],
  ['展示を見た帰り道、いちばん印象に残ったのは作品の横の説明文だった。', 2],
  ['冬の朝、窓の結露に指で字を書いた。', 0],
  ['問い：一年前の今日、自分は何を考えていたか。', 1],
  ['人から聞いた言い回しを書き留めておく帳面を作る。', 2],
  ['ご近所の家の窓辺の置物が季節ごとに変わる。', 0],
  ['問い：書かなかったことは、どこへ行くのか。', 1],
  ['短編のアイデア：最後の一頁だけが残った本の持ち主を探す話。', 2],
  ['毎月一日に、部屋の同じ場所から写真を撮る。', 0],
  ['記録を続けるコツは、完璧に書かないこと。', 1],
  ['物語の舞台：潮が引いたときだけ現れる道。', 2],
  ['冷たい空気の日は遠くの音がよく聞こえる。', 0],
  ['問い：アイデアの「旬」はどのくらい続くのか。', 1],
  ['詩の一行：「白い息が、言いかけた言葉の形をしている」。', 2],
  ['玄関の鍵の置き場所を決めたら、朝の探し物がなくなった。', 0],
  ['問い：メモを消さずに「終わった」と示すにはどうするか。', 1],
  ['キャラクター案：季節ごとに名前が変わる庭師。', 2],
  ['近所の銭湯の富士山の絵が描き替えられていた。', 0],
  ['問い：一人で考えることと、誰かと話すことの境目。', 1],
  ['物語の小道具：開けるたびに違う曲が鳴るオルゴール。', 2],
];

/**
 * The four notes of the demonstration scenario (spec 25), always included and
 * deliberately left unlinked: whether A and B share a structure is for the
 * real AI to propose or not, and C and D are linked by hand during the demo.
 */
const SCENARIO: [string, number][] = [
  ['複数センサから直接観測できない状態を推定したい。', 1],
  ['断片的なメモから自分の思考の背景を取り戻したい。', 1],
  ['毎日の空を集めたい。', 0],
  ['環境音をそのまま記録したい。', 0],
];

const CATEGORIES: [string, string][] = [
  ['暮らし（デモ）', '#7d8f69'],
  ['思考（デモ）', '#6f8592'],
  ['創作（デモ）', '#9a7b6f'],
];

/** Pairs of SAMPLES indices linked by hand in the demo; all of them are among the first notes, which are always used. */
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

const MONTHS = 5;
const PER_MONTH_MIN = 20;
const PER_MONTH_MAX = 30;

function randomInt(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function shuffle<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

/** Random creation times, PER_MONTH_MIN..MAX per month over the last MONTHS months (current one included), never in the future. */
function demoTimes(now: Date): number[] {
  const times: number[] = [];
  for (let m = MONTHS - 1; m >= 0; m--) {
    const start = new Date(now.getFullYear(), now.getMonth() - m, 1).getTime();
    const end = Math.min(new Date(now.getFullYear(), now.getMonth() - m + 1, 1).getTime(), now.getTime());
    for (let i = randomInt(PER_MONTH_MIN, PER_MONTH_MAX); i > 0; i--) {
      // Bias toward waking hours so the times look like real notes.
      const day = new Date(start + Math.random() * (end - start));
      day.setHours(randomInt(7, 23), randomInt(0, 59), randomInt(0, 59));
      times.push(Math.min(day.getTime(), now.getTime() - randomInt(1, 120) * 60_000));
    }
  }
  return times;
}

export async function addDemoData(repo: Repo): Promise<number> {
  const categories = CATEGORIES.map(([name, color]) => draftEntity<Category>({ name, color }));
  await repo.write(categories.map((record) => ({ type: 'category', record })));
  const times = shuffle(demoTimes(new Date()));
  const linked = new Set(LINKS.flatMap(([a, b]) => [a, b]));
  const others = shuffle(SAMPLES.map((_, i) => i).filter((i) => !linked.has(i)));
  const picked = [...linked, ...others].slice(0, Math.min(times.length, SAMPLES.length));
  const notes = new Map<number, Note>();
  // Scenario notes are written two days ago so they sit among the others, not on top of today.
  const scenarioAt = Date.now() - 2 * 86_400_000;
  for (const [k, [body, category]] of SCENARIO.entries()) {
    await repo.createNote({ body, createdAt: new Date(scenarioAt + k * 3_600_000).toISOString(), demo: true, categoryIds: [categories[category].id] });
  }
  for (const [k, index] of picked.entries()) {
    const [body, category] = SAMPLES[index];
    const createdAt = new Date(times[k]).toISOString();
    notes.set(index, await repo.createNote({ body, createdAt, demo: true, categoryIds: [categories[category].id] }));
  }
  const ops: WriteOp[] = LINKS.map(([a, b, reason]) => {
    const source = notes.get(a)!;
    const target = notes.get(b)!;
    return {
      type: 'relation',
      record: draftEntity<Relation>({
        sourceNoteId: source.id,
        targetNoteId: target.id,
        type: 'related',
        origin: 'demo',
        evidence: '',
        reason,
        strength: 1,
        confidence: null,
        rating: 0,
        status: 'active',
        sourceRevisionIds: [source.rev, target.rev],
      }),
    };
  });
  await repo.write(ops);
  await repo.setMeta('demoCategoryIds', categories.map((c) => c.id));
  return notes.size + SCENARIO.length;
}

export async function removeDemoData(repo: Repo): Promise<number> {
  const demo = await repo.db.notes.filter((n) => n.demo).toArray();
  for (const note of demo) await repo.purgeNote(note.id);
  const ids = (await repo.getMeta<string[]>('demoCategoryIds')) ?? [];
  await repo.write(ids.map((id) => ({ type: 'category' as const, id, remove: true as const })));
  return demo.length;
}

const SPACE_KEY = 'shiori:space';
export const DEMO_DB = 'shiori-demo';

/** The demo lives in its own database, so it never mixes with the user's memories. */
export const inDemoSpace = () => localStorage.getItem(SPACE_KEY) === 'demo';

export function switchSpace(demo: boolean) {
  if (demo) localStorage.setItem(SPACE_KEY, 'demo');
  else localStorage.removeItem(SPACE_KEY);
  location.reload();
}
