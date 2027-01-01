import { useCallback, useEffect, useRef, useState } from 'react';
import { describeStorageError } from '@shiori/storage';
import type { DraftFile, Note } from '@shiori/core';
import { useNotify, useRepo } from './context';
import { useSaveOnLeave } from './leaving';

const EMPTY: { content: string; files: DraftFile[] } = { content: '', files: [] };

export async function requestPersistence(): Promise<boolean> {
  if (!navigator.storage?.persist) return false;
  if (await navigator.storage.persisted()) return true;
  return navigator.storage.persist();
}

/**
 * NOTE-01 / MOB-03: the draft lives in IndexedDB while typing, so closing the
 * tab or a crash does not lose it. Input is only cleared after a successful save.
 * Fields open at the same time need an `id` each.
 */
export function useDraft(id = 'main') {
  const repo = useRepo();
  const notify = useNotify();
  const [content, setContent] = useState('');
  const [files, setFiles] = useState(EMPTY.files);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const latest = useRef({ content, files });
  latest.current = { content, files };
  /** What the database holds, so opening the app does not write the same words again. */
  const stored = useRef(EMPTY);

  useEffect(() => {
    void repo.db.drafts.get(id).then((draft) => {
      if (draft) {
        setContent(draft.content);
        setFiles(draft.files);
        stored.current = { content: draft.content, files: draft.files };
      }
      setLoaded(true);
    });
  }, [repo, id]);

  const persist = useCallback(async () => {
    const { content: text, files: list } = latest.current;
    if (text === stored.current.content && list === stored.current.files) return;
    if (!text && !list.length) await repo.db.drafts.delete(id);
    else await repo.db.drafts.put({ id, content: text, files: list, updatedAt: new Date().toISOString() });
    stored.current = { content: text, files: list };
  }, [repo, id]);

  useEffect(() => {
    if (!loaded) return;
    const timer = setTimeout(() => void persist().catch((e) => notify(describeStorageError(e), 'error')), 250);
    return () => clearTimeout(timer);
  }, [content, files, loaded, persist, notify]);

  useSaveOnLeave(persist);

  const addFiles = useCallback(
    async (list: Iterable<File>) => {
      for (const file of list) {
        try {
          const stored = await repo.storeBlob(file, file.name);
          setFiles((prev) => [...prev, stored]);
        } catch (error) {
          notify(describeStorageError(error), 'error');
        }
      }
    },
    [repo, notify],
  );

  const removeFile = useCallback(
    (fileId: string) => {
      const removed = latest.current.files.find((f) => f.id === fileId);
      setFiles((prev) => prev.filter((f) => f.id !== fileId));
      if (removed) {
        latest.current = { ...latest.current, files: latest.current.files.filter((f) => f.id !== fileId) };
        void persist().then(() => repo.dropUnusedBlobs([removed.sha256]));
      }
    },
    [repo, persist],
  );

  const save = useCallback(async (): Promise<Note | null> => {
    const { content: body, files: list } = latest.current;
    if (!body.trim() && !list.length) {
      notify('本文か添付を入れてください。', 'error');
      return null;
    }
    setSaving(true);
    try {
      const note = await repo.createNote({ body, files: list });
      latest.current = stored.current = EMPTY;
      await repo.db.drafts.delete(id);
      setContent(EMPTY.content);
      setFiles(EMPTY.files);
      notify('保存しました');
      void requestPersistence();
      return note;
    } catch (error) {
      notify(describeStorageError(error), 'error');
      return null;
    } finally {
      setSaving(false);
    }
  }, [repo, notify, id]);

  return { content, setContent, files, addFiles, removeFile, save, saving, loaded };
}
