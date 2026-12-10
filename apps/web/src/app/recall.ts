import { useEffect, useSyncExternalStore } from 'react';
import { selectRecall } from '@shiori/core';
import type { RecallPick } from '@shiori/core';
import type { Repo } from '@shiori/storage';

/**
 * Notes resurfaced in this app session (spec 10). Chosen once per launch, at
 * most three, offered one at a time. "shown" is recorded only after the note
 * was actually visible (markShown), separately from "opened".
 */
let picks: RecallPick[] | null = null;
const shown = new Set<string>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const EMPTY: RecallPick[] = [];

/** The remaining picks; the first one is the one on offer now. */
export function useRecallPicks(): RecallPick[] {
  return useSyncExternalStore(subscribe, () => picks ?? EMPTY);
}

export function useRecallSession(repo: Repo) {
  useEffect(() => {
    if (picks) return;
    let cancelled = false;
    void (async () => {
      const [notes, events, bookmarks, settings, counter] = await Promise.all([
        repo.db.notes.toArray(),
        repo.db.recallEvents.toArray(),
        repo.db.bookmarks.toArray(),
        repo.settings(),
        repo.getMeta<number>('recallCounter'),
      ]);
      if (cancelled || picks) return;
      const result = selectRecall(notes, events, bookmarks, settings, { now: new Date(), counter: counter ?? 0 });
      picks = result.picks.slice(0, 3);
      emit();
      await repo.setMeta('recallCounter', result.counter);
    })();
    return () => {
      cancelled = true;
    };
  }, [repo]);
}

export async function markShown(repo: Repo, noteId: string): Promise<void> {
  if (shown.has(noteId)) return;
  shown.add(noteId);
  await repo.recordRecall(noteId, 'shown');
}

/** Moves on to the next offer; the current one is recorded as dismissed. */
export async function dismissRecall(repo: Repo, noteId: string): Promise<void> {
  picks = (picks ?? []).filter((p) => p.noteId !== noteId);
  emit();
  await repo.recordRecall(noteId, 'dismissed');
}

/** The note was opened from the offer: it leaves the queue without counting as dismissed. */
export function takeRecall(noteId: string): void {
  if (!picks?.some((p) => p.noteId === noteId)) return;
  picks = picks.filter((p) => p.noteId !== noteId);
  emit();
}

/** Kept in settings so it can be undone there (RECALL-04). */
export async function excludeFromRecall(repo: Repo, noteId: string): Promise<void> {
  const settings = await repo.settings();
  await repo.updateSettings({ excludedNoteIds: [...new Set([...settings.excludedNoteIds, noteId])] });
  picks = (picks ?? []).filter((p) => p.noteId !== noteId);
  emit();
}
