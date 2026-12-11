import { useSyncExternalStore } from 'react';
import { bigrams, jaccard, selectRecall } from '@shiori/core';
import type { Note, RecallPick } from '@shiori/core';
import type { Repo } from '@shiori/storage';

/**
 * Memory circulation in the space (Rev.2.1 11). Past notes are offered as a few
 * temporary references lying in free spots of the current view. They point at
 * the original and never move it. This module keeps what is on offer and the
 * history of each step, recorded apart (11.7).
 */
export interface Encounter extends RecallPick {
  /** World centre and size of the temporary reference; the original keeps its own place. */
  x: number;
  y: number;
  w: number;
  h: number;
}

let encounters: Encounter[] = [];
const listeners = new Set<() => void>();
const once = new Map<string, Set<string>>();
/** Dismissed in this session: not offered again until the next launch (11.6). */
const dismissed = new Set<string>();
/** Opened from an offer in this session, so a later edit or link counts as a follow-up. */
const followed = new Set<string>();

const emit = () => listeners.forEach((l) => l());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useEncounters = (): Encounter[] => useSyncExternalStore(subscribe, () => encounters);

export function setEncounters(next: Encounter[]) {
  encounters = next;
  emit();
}

/** Records an event at most once per note per session. */
async function recordOnce(repo: Repo, noteId: string, eventType: 'shown' | 'inView' | 'appended' | 'connected') {
  const seen = once.get(eventType) ?? new Set<string>();
  once.set(eventType, seen);
  if (seen.has(noteId)) return;
  seen.add(noteId);
  await repo.recordRecall(noteId, eventType);
}

const RELEVANCE_SCALE = 0.3;
const SAME_TIME_DAYS = 14;
const DAY_MS = 86_400_000;

/**
 * Picks notes to offer now. `context` is the thought the user is with (just
 * written or just closed); closeness to it is measured by shared words and by
 * time, without AI, so this works offline. `skip` holds notes already on screen.
 */
export async function chooseRecall(repo: Repo, options: { context: Note | null; skip: ReadonlySet<string>; count: number }): Promise<RecallPick[]> {
  const [notes, events, bookmarks, settings, counter] = await Promise.all([repo.db.notes.toArray(), repo.db.recallEvents.toArray(), repo.db.bookmarks.toArray(), repo.settings(), repo.getMeta<number>('recallCounter')]);
  const skip = new Set([...options.skip, ...dismissed, ...encounters.map((e) => e.noteId)]);
  let relevance: Map<string, number> | undefined;
  let relatedBy: Map<string, 'text' | 'time'> | undefined;
  const context = options.context;
  if (context) {
    skip.add(context.id);
    relevance = new Map();
    relatedBy = new Map();
    const own = bigrams(context.body.slice(0, 400));
    const at = Date.parse(context.createdAt);
    for (const n of notes) {
      if (n.id === context.id || n.deletedAt) continue;
      const text = Math.min(1, jaccard(own, bigrams(n.body.slice(0, 400))) / RELEVANCE_SCALE);
      const time = Math.abs(Date.parse(n.createdAt) - at) < SAME_TIME_DAYS * DAY_MS ? 0.6 : 0;
      relevance.set(n.id, Math.max(text, time));
      relatedBy.set(n.id, text >= time ? 'text' : 'time');
    }
  }
  const result = selectRecall(notes, events, bookmarks, { ...settings, recallCount: Math.min(options.count, settings.recallCount) }, { now: new Date(), counter: counter ?? 0, skip, relevance, relatedBy });
  await repo.setMeta('recallCounter', result.counter);
  for (const p of result.picks) await repo.recordRecall(p.noteId, 'selected');
  return result.picks;
}

/** The offer really was on screen for a moment. */
export const markShown = (repo: Repo, noteId: string) => recordOnce(repo, noteId, 'shown');

/** The user came to where the original lies while it was on offer. */
export const markInView = (repo: Repo, noteId: string) => recordOnce(repo, noteId, 'inView');

/** Opened from the offer; the opening itself is recorded by the note when it opens. */
export function takeEncounter(noteId: string) {
  followed.add(noteId);
  setEncounters(encounters.filter((e) => e.noteId !== noteId));
}

/** Wrote in, or linked, a note met again in this session. */
export async function noteFollowUp(repo: Repo, noteId: string, kind: 'appended' | 'connected') {
  if (followed.has(noteId)) await recordOnce(repo, noteId, kind);
}

export async function dismissEncounter(repo: Repo, noteId: string) {
  dismissed.add(noteId);
  setEncounters(encounters.filter((e) => e.noteId !== noteId));
  await repo.recordRecall(noteId, 'dismissed');
}

/** Kept in settings so it can be undone there (RECALL-04). */
export async function excludeFromRecall(repo: Repo, noteId: string): Promise<void> {
  const settings = await repo.settings();
  await repo.updateSettings({ excludedNoteIds: [...new Set([...settings.excludedNoteIds, noteId])] });
  dismissed.add(noteId);
  setEncounters(encounters.filter((e) => e.noteId !== noteId));
}
