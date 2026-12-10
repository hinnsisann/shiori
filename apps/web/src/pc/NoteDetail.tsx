import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Bookmark, BookmarkCheck, LibraryBig, Lightbulb, Paperclip, SquareDashedMousePointer, Trash2 } from 'lucide-react';
import { formatDate, isSafeUrl, noteSummary, noteTitle } from '@shiori/core';
import type { Change, Note } from '@shiori/core';
import { describeStorageError } from '@shiori/storage';
import { AttachmentView, DemoBadge, NotePicker, RichText } from '../app/components';
import { useAttachments, useBookmarks, useCategories, useNotes, useNotify, useRepo } from '../app/context';
import { WorkspaceAdder } from '../app/WorkspaceAdder';
import { conceptFromNotes } from '../app/workspaceOps';

const DAY_MS = 86_400_000;

function History({ note }: { note: Note }) {
  const repo = useRepo();
  const notify = useNotify();
  const history = useLiveQuery(() => repo.history(note.id), [repo, note.rev]);
  const [open, setOpen] = useState<Change | null>(null);
  if (!history) return null;
  const restore = async (change: Change) => {
    const old = change.record as Note;
    await repo.updateNote(note.id, { body: old.body, titleOverride: old.titleOverride, summaryOverride: old.summaryOverride });
    notify('この版の内容を新しい版として復元しました（履歴は残ります）');
    setOpen(null);
  };
  const versions = history.filter((c) => c.record);
  return (
    <details className="section">
      <summary>改訂履歴（{versions.length}版）</summary>
      <ol className="history">
        {versions
          .slice()
          .reverse()
          .map((c) => (
            <li key={c.opId} className={c.rev === note.rev ? 'current' : ''}>
              <button type="button" className="link" onClick={() => setOpen(open?.opId === c.opId ? null : c)}>
                {formatDate(c.at)}
              </button>
              <span className="muted small">
                {c.originDeviceId === repo.deviceId ? 'この端末' : '別の端末'}
                {c.rev === note.rev ? '・現在の版' : ''}
              </span>
              {open?.opId === c.opId && (
                <div className="history-body">
                  <RichText text={(c.record as Note).body || '（本文なし）'} />
                  {c.rev !== note.rev && (
                    <button type="button" onClick={() => void restore(c)}>
                      この版に戻す
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
      </ol>
    </details>
  );
}

function Conflicts({ note }: { note: Note }) {
  const repo = useRepo();
  const conflicts = useLiveQuery(() => repo.db.conflicts.where('entityId').equals(note.id).filter((c) => !c.resolved).toArray(), [repo, note.id]);
  if (!conflicts?.length) return null;
  return (
    <div className="conflict">
      <strong>別の端末と同時に編集された版があります。</strong>
      <p className="small">表示中の版が採用されています。もう一方の版も失われずに残っています。</p>
      {conflicts.map((c) => {
        const lost = c.lostRecord as Note | null;
        return (
          <div key={c.id} className="conflict-item">
            {lost ? <RichText text={lost.body || '（本文なし）'} /> : <p className="small">もう一方の端末では完全に削除されていました。</p>}
            <div className="row">
              {lost && (
                <button type="button" onClick={() => void repo.updateNote(note.id, { body: lost.body }).then(() => repo.db.conflicts.update(c.id, { resolved: true }))}>
                  こちらの版を採用
                </button>
              )}
              <button type="button" onClick={() => void repo.db.conflicts.update(c.id, { resolved: true })}>
                確認済みにする
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Relations({ note }: { note: Note }) {
  const repo = useRepo();
  const notify = useNotify();
  const navigate = useNavigate();
  const notes = useNotes();
  const { byNote } = useAttachments();
  const [adding, setAdding] = useState(false);
  const relations = useLiveQuery(
    async () => [...(await repo.db.relations.where('sourceNoteId').equals(note.id).toArray()), ...(await repo.db.relations.where('targetNoteId').equals(note.id).toArray())].filter((r) => r.status === 'active'),
    [repo, note.id],
  );
  const byId = useMemo(() => new Map((notes ?? []).map((n) => [n.id, n])), [notes]);
  return (
    <section className="section">
      <h2>関連メモ</h2>
      <ul className="plain relation-list">
        {(relations ?? []).map((r) => {
          const otherId = r.sourceNoteId === note.id ? r.targetNoteId : r.sourceNoteId;
          const other = byId.get(otherId);
          if (!other) return null;
          return (
            <li key={r.id}>
              <button type="button" className="link" onClick={() => navigate(`/note/${other.id}`)}>
                {noteTitle(other, byNote.get(other.id))}
              </button>
              <span className="muted small">
                {r.reason || '理由未記入'}
                {r.origin === 'demo' ? '（デモ）' : ''}
              </span>
            </li>
          );
        })}
        {!relations?.length && <li className="muted small">まだ接続はありません。AIによる関連候補はV1では未実装です。</li>}
      </ul>
      {adding ? (
        <NotePicker
          exclude={[note.id]}
          label="接続するメモを検索"
          onPick={(other) => {
            const reason = window.prompt('接続の理由（任意）', '') ?? '';
            void repo
              .connect(note.id, other.id, reason)
              .then(() => notify('接続しました'))
              .catch((e) => notify(describeStorageError(e), 'error'));
            setAdding(false);
          }}
        />
      ) : (
        <button type="button" onClick={() => setAdding(true)}>
          メモと接続する
        </button>
      )}
    </section>
  );
}

function SameTime({ note }: { note: Note }) {
  const notes = useNotes();
  const { byNote } = useAttachments();
  const nearby = useMemo(() => {
    const t = Date.parse(note.createdAt);
    return (notes ?? [])
      .filter((n) => n.id !== note.id && Math.abs(Date.parse(n.createdAt) - t) <= 3 * DAY_MS)
      .sort((a, b) => Math.abs(Date.parse(a.createdAt) - t) - Math.abs(Date.parse(b.createdAt) - t))
      .slice(0, 8);
  }, [notes, note]);
  return (
    <section className="section">
      <h2>当時のメモ</h2>
      <p className="muted small">作成日の前後3日間</p>
      <ul className="plain">
        {nearby.map((n) => (
          <li key={n.id}>
            <Link to={`/note/${n.id}`}>{noteTitle(n, byNote.get(n.id))}</Link> <span className="muted small">{formatDate(n.createdAt)}</span>
          </li>
        ))}
        {!nearby.length && <li className="muted small">この時期のほかのメモはありません。</li>}
      </ul>
    </section>
  );
}

/** Sources the user placed on boards and linked to this note. V1 never fetches or invents them. */
function ExternalSources({ note }: { note: Note }) {
  const repo = useRepo();
  const sources = useLiveQuery(async () => {
    const cards = await repo.db.nodes.where('refId').equals(note.id).toArray();
    const found = new Map<string, { text: string; url: string | null; sourceType: string | null }>();
    for (const card of cards) {
      const edges = [...(await repo.db.edges.where('sourceNodeId').equals(card.id).toArray()), ...(await repo.db.edges.where('targetNodeId').equals(card.id).toArray())];
      for (const edge of edges) {
        const otherId = edge.sourceNodeId === card.id ? edge.targetNodeId : edge.sourceNodeId;
        const other = await repo.db.nodes.get(otherId);
        if (other?.kind === 'source') found.set(other.id, other);
      }
    }
    return [...found.values()];
  }, [repo, note.id]);
  return (
    <details className="section">
      <summary>関連外部情報（{sources?.length ?? 0}）</summary>
      <p className="muted small">作業場で手動追加し、このメモと線で結んだ資料のみを表示します。</p>
      <ul className="plain">
        {(sources ?? []).map((s, i) => (
          <li key={i}>
            {s.url && isSafeUrl(s.url) ? (
              <a href={s.url} target="_blank" rel="noopener noreferrer nofollow">
                {s.text || s.url}
              </a>
            ) : (
              s.text
            )}{' '}
            <span className="muted small">{s.sourceType}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function NoteDetail() {
  const { id = '' } = useParams();
  const repo = useRepo();
  const notify = useNotify();
  const navigate = useNavigate();
  const note = useLiveQuery(() => repo.db.notes.get(id), [repo, id]);
  const { byNote } = useAttachments();
  const categories = useCategories();
  const bookmarks = useBookmarks();
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState('');
  const [panel, setPanel] = useState<'workspace' | null>(null);
  const attachments = byNote.get(id) ?? [];
  const bookmark = bookmarks.get(id);

  useEffect(() => {
    if (id) void repo.recordRecall(id, 'opened');
  }, [repo, id]);

  if (note === undefined) return <p className="page muted">読み込み中…</p>;
  if (!note)
    return (
      <div className="page">
        <p>このメモは見つかりません（完全に削除された可能性があります）。</p>
        <Link to="/">本棚へ戻る</Link>
      </div>
    );

  const saveBody = async () => {
    try {
      await repo.updateNote(note.id, { body });
      setEditing(false);
      notify('新しい版として保存しました');
    } catch (error) {
      notify(describeStorageError(error), 'error');
    }
  };

  const addFiles = async (files: File[]) => {
    try {
      const stored = [];
      for (const f of files) stored.push(await repo.storeBlob(f, f.name));
      await repo.addAttachments(note.id, stored);
    } catch (error) {
      notify(describeStorageError(error), 'error');
    }
  };

  const toggleCategory = (categoryId: string) => {
    const has = note.categoryIds.includes(categoryId);
    void repo.updateNote(note.id, { categoryIds: has ? note.categoryIds.filter((c) => c !== categoryId) : [...note.categoryIds, categoryId] });
  };

  return (
    <article className="page note-detail">
      <header className="detail-head">
        <button type="button" className="icon-button" onClick={() => navigate(-1)} aria-label="戻る" title="戻る">
          <ArrowLeft size={18} />
        </button>
        <h1>
          {noteTitle(note, attachments)} <DemoBadge note={note} />
        </h1>
        <div className="row">
          <button type="button" className={`icon-button ${bookmark ? 'active' : ''}`} onClick={() => void repo.toggleBookmark('note', note.id)} aria-pressed={!!bookmark} title={bookmark ? '栞を外す' : '栞を挟む'} aria-label={bookmark ? '栞を外す' : '栞を挟む'}>
            {bookmark ? <BookmarkCheck size={18} /> : <Bookmark size={18} />}
          </button>
          {!note.deletedAt && (
            <button type="button" onClick={() => navigate(`/?note=${note.id}`)} title="本棚でこのメモの時期を表示">
              <LibraryBig size={14} /> 本棚で見る
            </button>
          )}
          <button type="button" onClick={() => setPanel(panel === 'workspace' ? null : 'workspace')} aria-expanded={panel === 'workspace'}>
            <SquareDashedMousePointer size={14} /> 作業場に追加
          </button>
          <button type="button" onClick={() => void conceptFromNotes(repo, [note.id], noteTitle(note, attachments)).then((cid) => navigate(`/concepts/${cid}`))}>
            <Lightbulb size={14} /> 構想を作成
          </button>
          {note.deletedAt ? (
            <button type="button" onClick={() => void repo.restoreNote(note.id)}>
              ゴミ箱から戻す
            </button>
          ) : (
            <button type="button" className="danger" onClick={() => void repo.trashNote(note.id).then(() => notify('ゴミ箱へ移動しました（設定から戻せます）'))}>
              <Trash2 size={14} /> ゴミ箱へ
            </button>
          )}
        </div>
      </header>
      {panel === 'workspace' && <WorkspaceAdder noteIds={[note.id]} onDone={() => setPanel(null)} />}
      {note.deletedAt && <p className="conflict">このメモはゴミ箱にあります。</p>}
      <Conflicts note={note} />

      <div className="detail-grid">
        <div className="detail-main">
          {editing ? (
            <div className="edit-body">
              <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={14} aria-label="本文" autoFocus />
              <div className="row">
                <button type="button" className="primary" onClick={() => void saveBody()} disabled={!body.trim() && !attachments.length}>
                  保存（新しい版）
                </button>
                <button type="button" onClick={() => setEditing(false)}>
                  取消
                </button>
              </div>
            </div>
          ) : (
            <>
              <RichText text={note.body || '（本文なし）'} className="body-text original" />
              <button
                type="button"
                className="link"
                onClick={() => {
                  setBody(note.body);
                  setEditing(true);
                }}
              >
                本文を編集（履歴が残ります）
              </button>
            </>
          )}

          <section className="section">
            <h2>添付</h2>
            <div className="attachments">
              {attachments.map((a) => (
                <AttachmentView key={a.id} attachment={a} />
              ))}
            </div>
            <label className="button">
              <Paperclip size={14} /> ファイルを追加
              <input type="file" multiple hidden onChange={(e) => void addFiles(Array.from(e.target.files ?? [])).finally(() => (e.target.value = ''))} />
            </label>
          </section>
          <Relations note={note} />
          <History note={note} />
        </div>

        <aside className="detail-side">
          <dl className="meta">
            <dt>作成</dt>
            <dd>
              {formatDate(note.createdAt)}
              <span className="muted small">（{note.createdTimeZone}）</span>
            </dd>
            <dt>更新</dt>
            <dd>{formatDate(note.updatedAt)}</dd>
          </dl>
          {bookmark && (
            <label className="field">
              <span className="field-label">再会日（この日以降の起動時に候補にします）</span>
              <input
                type="date"
                value={bookmark.revisitAt?.slice(0, 10) ?? ''}
                onChange={(e) => void repo.setRevisit('note', note.id, e.target.value ? new Date(`${e.target.value}T00:00:00`).toISOString() : null)}
              />
            </label>
          )}
          <details className="section">
            <summary>表示名と概要（原文は変わりません）</summary>
            <label className="field">
              <span className="field-label">タイトル</span>
              <input defaultValue={note.titleOverride ?? ''} placeholder={noteTitle({ ...note, titleOverride: null }, attachments)} onBlur={(e) => e.target.value !== (note.titleOverride ?? '') && void repo.updateNote(note.id, { titleOverride: e.target.value.trim() || null })} />
            </label>
            <label className="field">
              <span className="field-label">概要</span>
              <textarea defaultValue={note.summaryOverride ?? ''} rows={3} placeholder={noteSummary({ ...note, summaryOverride: null }, attachments)} onBlur={(e) => e.target.value !== (note.summaryOverride ?? '') && void repo.updateNote(note.id, { summaryOverride: e.target.value.trim() || null })} />
            </label>
          </details>
          <section className="section">
            <h2>カテゴリ</h2>
            <div className="chips">
              {[...categories.values()].map((c) => (
                <button key={c.id} type="button" className={`chip ${note.categoryIds.includes(c.id) ? 'on' : ''}`} aria-pressed={note.categoryIds.includes(c.id)} onClick={() => toggleCategory(c.id)}>
                  <span className="swatch" style={{ background: c.color }} aria-hidden="true" />
                  {c.name}
                </button>
              ))}
              {!categories.size && (
                <span className="muted small">
                  カテゴリは<Link to="/settings">設定</Link>で作成できます（任意）。
                </span>
              )}
            </div>
          </section>
          <SameTime note={note} />
          <ExternalSources note={note} />
        </aside>
      </div>
    </article>
  );
}
