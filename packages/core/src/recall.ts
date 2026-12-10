import type { Bookmark, Note, RecallEvent, Settings } from './types';

export interface RecallPick {
  noteId: string;
  reason: string;
}

const DAY_MS = 86_400_000;

interface Stats {
  lastShown: number;
  lastOpened: number;
  shownCount: number;
}

function collectStats(events: RecallEvent[]): Map<string, Stats> {
  const stats = new Map<string, Stats>();
  for (const e of events) {
    const s = stats.get(e.noteId) ?? { lastShown: 0, lastOpened: 0, shownCount: 0 };
    const at = Date.parse(e.at);
    if (e.eventType === 'shown') {
      s.shownCount++;
      s.lastShown = Math.max(s.lastShown, at);
    } else if (e.eventType === 'opened') {
      s.lastOpened = Math.max(s.lastOpened, at);
    }
    stats.set(e.noteId, s);
  }
  return stats;
}

/**
 * RECALL-03 selection without AI. Up to `recallCount` notes:
 * 1. a bookmark whose revisit date has come,
 * 2. the oldest note never shown,
 * 3. a rotation slot: the note shown least recently (or longest unopened),
 * so every candidate is eventually reached and highly rated notes do not dominate.
 * Notes shown within `recallIntervalDays` and excluded notes are skipped.
 */
export function selectRecall(
  notes: Note[],
  events: RecallEvent[],
  bookmarks: Bookmark[],
  settings: Pick<Settings, 'recallCount' | 'recallIntervalDays' | 'excludedNoteIds'>,
  now: Date,
): RecallPick[] {
  const nowMs = now.getTime();
  const stats = collectStats(events);
  const excluded = new Set(settings.excludedNoteIds);
  const interval = settings.recallIntervalDays * DAY_MS;
  const eligible = notes.filter((n) => {
    if (n.deletedAt || excluded.has(n.id)) return false;
    if (nowMs - Date.parse(n.createdAt) < DAY_MS) return false;
    const s = stats.get(n.id);
    return !s || nowMs - s.lastShown >= interval;
  });
  const byOldest = (a: Note, b: Note) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1);

  const picks: RecallPick[] = [];
  const taken = new Set<string>();
  const take = (note: Note | undefined, reason: string) => {
    if (!note || taken.has(note.id) || picks.length >= settings.recallCount) return;
    taken.add(note.id);
    picks.push({ noteId: note.id, reason });
  };

  const eligibleById = new Map(eligible.map((n) => [n.id, n]));
  const due = bookmarks
    .filter((b) => b.targetType === 'note' && b.revisitAt && Date.parse(b.revisitAt) <= nowMs && eligibleById.has(b.targetId))
    .sort((a, b) => (a.revisitAt! < b.revisitAt! ? -1 : 1));
  if (due[0]) take(eligibleById.get(due[0].targetId), `栞の再会日（${due[0].revisitAt!.slice(0, 10)}）を過ぎたメモ`);

  const neverShown = eligible.filter((n) => !stats.get(n.id)?.shownCount).sort(byOldest);
  take(neverShown[0], 'まだ一度も再提示していない古いメモ');

  const lastTouch = (n: Note) => {
    const s = stats.get(n.id);
    return Math.max(s?.lastShown ?? 0, s?.lastOpened ?? 0, Date.parse(n.createdAt));
  };
  const rotation = eligible.filter((n) => !taken.has(n.id)).sort((a, b) => lastTouch(a) - lastTouch(b) || byOldest(a, b));
  for (const note of rotation) {
    if (picks.length >= settings.recallCount) break;
    const s = stats.get(note.id);
    take(note, s?.shownCount ? '長く再会していないメモ' : 'しばらく開いていないメモ');
  }
  return picks;
}
