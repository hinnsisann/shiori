import { useEffect, useSyncExternalStore } from 'react';
import { selectRecall } from '@shiori/core';
import type { RecallPick } from '@shiori/core';
import type { Repo } from '@shiori/storage';

/**
 * Notes resurfaced in this app session (RECALL-01..04). Chosen once per launch,
 * recorded as "shown" (separately from "opened"), never forced on the user.
 */
let picks: RecallPick[] | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const EMPTY: RecallPick[] = [];

export function useRecallPicks(): RecallPick[] {
  return useSyncExternalStore(subscribe, () => picks ?? EMPTY);
}

export function useRecallSession(repo: Repo) {
  useEffect(() => {
    if (picks) return;
    let cancelled = false;
    void (async () => {
      const [notes, events, bookmarks, settings] = await Promise.all([
        repo.db.notes.toArray(),
        repo.db.recallEvents.toArray(),
        repo.db.bookmarks.toArray(),
        repo.settings(),
      ]);
      if (cancelled || picks) return;
      picks = selectRecall(notes, events, bookmarks, settings, new Date());
      emit();
      for (const p of picks) await repo.recordRecall(p.noteId, 'shown');
    })();
    return () => {
      cancelled = true;
    };
  }, [repo]);
}

export async function dismissRecall(repo: Repo, noteId: string): Promise<void> {
  picks = (picks ?? []).filter((p) => p.noteId !== noteId);
  emit();
  await repo.recordRecall(noteId, 'dismissed');
}

export async function excludeFromRecall(repo: Repo, noteId: string): Promise<void> {
  const settings = await repo.settings();
  await repo.updateSettings({ excludedNoteIds: [...new Set([...settings.excludedNoteIds, noteId])] });
  picks = (picks ?? []).filter((p) => p.noteId !== noteId);
  emit();
}
