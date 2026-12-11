import type { Bookmark, Note, RecallEvent, Settings } from './types';

/**
 * Memory circulation (spec 10). Chooses notes to meet again without the user
 * having to remember a search word. It never notifies, moves the camera or
 * moves a note; it only decides what may be offered quietly.
 */
export interface RecallPick {
  noteId: string;
  reason: string;
}

export interface RecallResult {
  picks: RecallPick[];
  /** Persisted between launches so every fifth offer stays a fairness slot (Rev.2.1 11.4). */
  counter: number;
}

export interface RecallOptions {
  now: Date;
  /** Eligible presentations made so far, across launches. */
  counter: number;
  /** Notes that must not be offered now: open, being edited, already on screen. */
  skip?: ReadonlySet<string>;
  /** 0..1 closeness to what the user is thinking about now; absent when there is no current thought. */
  relevance?: ReadonlyMap<string, number>;
  /** Why a note is close to the current thought: by its words, or by having been written around the same time. */
  relatedBy?: ReadonlyMap<string, 'text' | 'time'>;
}

const DAY_MS = 86_400_000;
const RECENT_DAYS = 7;
/** One offer in this many goes to the note left alone longest (11.4). */
export const FAIRNESS_EVERY = 5;

interface Stats {
  lastShown: number;
  lastOpened: number;
  recentShown: number;
}

function collectStats(events: RecallEvent[], nowMs: number): Map<string, Stats> {
  const stats = new Map<string, Stats>();
  for (const e of events) {
    const s = stats.get(e.noteId) ?? { lastShown: 0, lastOpened: 0, recentShown: 0 };
    const at = Date.parse(e.at);
    if (e.eventType === 'shown') {
      s.lastShown = Math.max(s.lastShown, at);
      if (nowMs - at < 30 * DAY_MS) s.recentShown++;
    } else if (e.eventType === 'opened' || e.eventType === 'appended' || e.eventType === 'connected') s.lastOpened = Math.max(s.lastOpened, at);
    stats.set(e.noteId, s);
  }
  return stats;
}

/**
 * score = 0.35 age + 0.35 relevance + 0.20 diversity + 0.10 bookmark − 0.15 fatigue,
 * with relevance's weight shared out among the others when there is no current thought.
 */
export function recallScore(parts: { age: number; relevance?: number; diversity: number; bookmark: number; fatigue: number }): number {
  const weights = parts.relevance === undefined ? { age: 0.35 / 0.65, relevance: 0, diversity: 0.2 / 0.65, bookmark: 0.1 / 0.65 } : { age: 0.35, relevance: 0.35, diversity: 0.2, bookmark: 0.1 };
  return weights.age * parts.age + weights.relevance * (parts.relevance ?? 0) + weights.diversity * parts.diversity + weights.bookmark * parts.bookmark - 0.15 * parts.fatigue;
}

export function selectRecall(notes: Note[], events: RecallEvent[], bookmarks: Bookmark[], settings: Pick<Settings, 'recallCount' | 'recallIntervalDays' | 'excludedNoteIds'>, options: RecallOptions): RecallResult {
  const nowMs = options.now.getTime();
  const stats = collectStats(events, nowMs);
  const excluded = new Set(settings.excludedNoteIds);
  for (const e of events) if (e.eventType === 'excluded') excluded.add(e.noteId);
  const marks = new Map(bookmarks.filter((b) => b.targetType === 'note').map((b) => [b.targetId, b]));
  const interval = settings.recallIntervalDays * DAY_MS;
  const isDue = (id: string) => {
    const at = marks.get(id)?.revisitAt;
    return !!at && Date.parse(at) <= nowMs && (stats.get(id)?.lastShown ?? 0) < Date.parse(at);
  };
  const eligible = notes.filter((n) => {
    if (n.deletedAt || excluded.has(n.id) || options.skip?.has(n.id)) return false;
    if (nowMs - Date.parse(n.createdAt) < DAY_MS) return false;
    return isDue(n.id) || nowMs - (stats.get(n.id)?.lastShown ?? 0) >= interval;
  });

  const recentlyShown = notes.filter((n) => nowMs - (stats.get(n.id)?.lastShown ?? 0) < RECENT_DAYS * DAY_MS);
  const created = (n: Note) => Date.parse(n.createdAt);
  // Without embeddings, closeness to recent offers is approximated by time and shared categories (10.1).
  const similarity = (a: Note, b: Note) => (a.categoryIds.some((c) => b.categoryIds.includes(c)) ? 1 : Math.exp(-Math.abs(created(a) - created(b)) / (30 * DAY_MS)));
  const tieBreak = (a: Note, b: Note) => (stats.get(a.id)?.lastShown ?? 0) - (stats.get(b.id)?.lastShown ?? 0) || created(a) - created(b) || (a.id < b.id ? -1 : 1);

  const picks: RecallPick[] = [];
  const taken = new Set<string>();
  let counter = options.counter;
  const take = (note: Note | undefined, reason: string) => {
    if (!note || taken.has(note.id) || picks.length >= settings.recallCount) return false;
    taken.add(note.id);
    picks.push({ noteId: note.id, reason });
    counter++;
    return true;
  };

  for (const n of eligible.filter((x) => isDue(x.id)).sort((a, b) => (marks.get(a.id)!.revisitAt! < marks.get(b.id)!.revisitAt! ? -1 : 1))) take(n, '栞の再会日になった記憶');

  while (picks.length < settings.recallCount) {
    const pool = eligible.filter((n) => !taken.has(n.id));
    if (!pool.length) break;
    if (counter % FAIRNESS_EVERY === FAIRNESS_EVERY - 1) {
      // Fairness slot: never offered first, then the one offered longest ago.
      const next = [...pool].sort((a, b) => Number(!!stats.get(a.id)?.lastShown) - Number(!!stats.get(b.id)?.lastShown) || tieBreak(a, b))[0];
      take(next, stats.get(next.id)?.lastShown ? '長く再会していない記憶' : 'まだ再会していない記憶');
      continue;
    }
    const shown = [...recentlyShown, ...picks.map((p) => notes.find((n) => n.id === p.noteId)!)];
    let best: { note: Note; score: number; relevance: number } | null = null;
    for (const note of pool) {
      const s = stats.get(note.id);
      const relevance = options.relevance?.get(note.id);
      const score = recallScore({
        age: Math.min(1, (nowMs - Math.max(s?.lastOpened ?? 0, created(note))) / DAY_MS / 90),
        relevance: options.relevance ? (relevance ?? 0) : undefined,
        diversity: 1 - shown.reduce((m, other) => Math.max(m, other.id === note.id ? 0 : similarity(note, other)), 0),
        bookmark: marks.has(note.id) ? 1 : 0,
        fatigue: Math.min(1, (s?.recentShown ?? 0) / 3),
      });
      if (!best || score > best.score || (score === best.score && tieBreak(note, best.note) < 0)) best = { note, score, relevance: relevance ?? 0 };
    }
    const close = best!.relevance >= 0.5;
    take(best!.note, close && options.relatedBy?.get(best!.note.id) === 'time' ? '今の思考と同じ頃の記憶' : close ? '今の思考に近い記憶' : stats.get(best!.note.id)?.lastOpened ? 'しばらく開いていない記憶' : '久しぶりの記憶');
  }
  return { picks, counter };
}
