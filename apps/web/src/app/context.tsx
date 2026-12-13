import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { DEFAULT_SETTINGS } from '@shiori/core';
import type { Attachment, Bookmark, Category, Note, Settings } from '@shiori/core';
import type { Repo } from '@shiori/storage';

const RepoContext = createContext<Repo | null>(null);

export function RepoProvider({ repo, children }: { repo: Repo; children: ReactNode }) {
  return <RepoContext.Provider value={repo}>{children}</RepoContext.Provider>;
}

export function useRepo(): Repo {
  const repo = useContext(RepoContext);
  if (!repo) throw new Error('RepoProvider is missing');
  return repo;
}

export function useSettings(): Settings {
  const repo = useRepo();
  return useLiveQuery(() => repo.settings(), [repo], DEFAULT_SETTINGS);
}

/** All notes, including trashed ones; callers filter as needed. */
export function useAllNotes(): Note[] | undefined {
  const repo = useRepo();
  return useLiveQuery(() => repo.db.notes.toArray(), [repo]);
}

export function useNotes(): Note[] | undefined {
  const all = useAllNotes();
  return useMemo(() => all?.filter((n) => !n.deletedAt), [all]);
}

export function useAttachments(): { byNote: Map<string, Attachment[]>; byId: Map<string, Attachment> } {
  const repo = useRepo();
  const list = useLiveQuery(() => repo.db.attachments.toArray(), [repo]);
  return useMemo(() => {
    const byNote = new Map<string, Attachment[]>();
    const byId = new Map<string, Attachment>();
    for (const a of list ?? []) {
      byId.set(a.id, a);
      if (!a.noteId) continue;
      const items = byNote.get(a.noteId) ?? [];
      items.push(a);
      byNote.set(a.noteId, items);
    }
    return { byNote, byId };
  }, [list]);
}

export function useCategories(): Map<string, Category> {
  const repo = useRepo();
  const list = useLiveQuery(() => repo.db.categories.toArray(), [repo]);
  return useMemo(() => new Map((list ?? []).map((c) => [c.id, c])), [list]);
}

export function useBookmarks(): Map<string, Bookmark> {
  const repo = useRepo();
  const list = useLiveQuery(() => repo.db.bookmarks.toArray(), [repo]);
  return useMemo(() => new Map((list ?? []).map((b) => [b.targetId, b])), [list]);
}

// ---- notices ---------------------------------------------------------------

/** A single step offered with a notice, such as undoing what was just done. */
export interface NoticeAction {
  label: string;
  run(): void | Promise<void>;
}

interface Notice {
  id: number;
  text: string;
  kind: 'info' | 'error';
  action?: NoticeAction;
}

const NoticeContext = createContext<(text: string, kind?: Notice['kind'], action?: NoticeAction) => void>(() => {});
/** How long an undo stays offered: long enough to notice a slip, short enough not to linger. */
const ACTION_MS = 8000;

export function NoticeProvider({ children }: { children: ReactNode }) {
  const [notices, setNotices] = useState<Notice[]>([]);
  const notify = useCallback((text: string, kind: Notice['kind'] = 'info', action?: NoticeAction) => {
    const id = Date.now() + Math.random();
    setNotices((list) => [...list.slice(-2), { id, text, kind, action }]);
    if (kind === 'info') setTimeout(() => setNotices((list) => list.filter((n) => n.id !== id)), action ? ACTION_MS : 4000);
  }, []);
  return (
    <NoticeContext.Provider value={notify}>
      {children}
      <div className="notices" role="status" aria-live="polite">
        {notices.map((n) => (
          <div key={n.id} className={`notice notice-${n.kind}`}>
            <span>{n.text}</span>
            {n.action && (
              <button
                type="button"
                className="notice-action"
                onClick={() => {
                  setNotices((list) => list.filter((x) => x.id !== n.id));
                  void n.action!.run();
                }}
              >
                {n.action.label}
              </button>
            )}
            <button type="button" className="link" onClick={() => setNotices((list) => list.filter((x) => x.id !== n.id))}>
              閉じる
            </button>
          </div>
        ))}
      </div>
    </NoticeContext.Provider>
  );
}

export const useNotify = () => useContext(NoticeContext);

// ---- blobs -----------------------------------------------------------------

export function useBlobUrl(hash: string | undefined): string | null {
  const repo = useRepo();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!hash) return;
    let objectUrl: string | null = null;
    let cancelled = false;
    void repo.getBlob(hash).then((blob) => {
      if (cancelled || !blob) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setUrl(null);
    };
  }, [repo, hash]);
  return url;
}

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return matches;
}

/** Opens the PC composer; the shelf toolbar is its single entry point (UI_UX 03). */
