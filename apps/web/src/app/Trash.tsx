import { useLiveQuery } from 'dexie-react-hooks';
import { formatDate, noteTitle } from '@shiori/core';
import { useAllNotes, useAttachments, useNotify, useRepo } from './context';

/** Deleted workspaces: restore, or remove for good. The notes they referred to are never touched. */
export function TrashedWorkspaces() {
  const repo = useRepo();
  const notify = useNotify();
  const trashed = useLiveQuery(() => repo.db.workspaces.filter((w) => !!w.deletedAt).toArray(), [repo]);
  if (!trashed?.length) return null;
  const purge = async (id: string, name: string) => {
    if (!window.confirm(`作業場「${name}」を完全に削除します。置いてあった参照と作業場内の線も消え、元に戻せません。元の記憶は残ります。よろしいですか？`)) return;
    await repo.purgeWorkspace(id);
    notify('作業場を完全に削除しました（元の記憶は残っています）');
  };
  return (
    <ul className="plain">
      {trashed.map((w) => (
        <li key={w.id} className="trash-item">
          <span>作業場：{w.name}</span>
          <span className="muted small">削除: {formatDate(w.deletedAt!)}</span>
          <button type="button" onClick={() => void repo.restoreWorkspace(w.id).then(() => notify('作業場を元に戻しました'))}>
            元に戻す
          </button>
          <button type="button" className="danger" onClick={() => void purge(w.id, w.name)}>
            完全に削除
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Deleted notes and workspaces: restore, or remove for good. Also opened on its own as the trash. */
export function TrashSection({ heading = true }: { heading?: boolean }) {
  const repo = useRepo();
  const notify = useNotify();
  const notes = useAllNotes();
  const { byNote } = useAttachments();
  const trashed = (notes ?? []).filter((n) => n.deletedAt).sort((a, b) => (a.deletedAt! < b.deletedAt! ? 1 : -1));
  const purge = async (id: string, title: string) => {
    if (!window.confirm(`「${title}」を完全に削除します。添付と履歴を含め、元に戻せません。よろしいですか？`)) return;
    await repo.purgeNote(id);
    notify('完全に削除しました');
  };
  return (
    <section className="panel" id="trash">
      {heading && <h2>ゴミ箱</h2>}
      {!trashed.length && <p className="muted small">削除した記憶はありません。</p>}
      <ul className="plain">
        {trashed.map((n) => (
          <li key={n.id} className="trash-item">
            <span>{noteTitle(n, byNote.get(n.id))}</span>
            <span className="muted small">削除: {formatDate(n.deletedAt!)}</span>
            <button type="button" onClick={() => void repo.restoreNote(n.id)}>
              元に戻す
            </button>
            <button type="button" className="danger" onClick={() => void purge(n.id, noteTitle(n, byNote.get(n.id)))}>
              完全に削除
            </button>
          </li>
        ))}
      </ul>
      <TrashedWorkspaces />
    </section>
  );
}
