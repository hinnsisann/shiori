import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ALargeSmall, Ellipsis, Link2, Plus, Trash2, X } from 'lucide-react';
import { RELATION_LABELS, RELATION_TYPES, formatDate, noteTitle, relationKind, neighbours } from '@shiori/core';
import type { AiCandidate, Change, Note, RelationKind, TextSize } from '@shiori/core';
import { describeStorageError } from '@shiori/storage';
import { AttachmentView, NotePicker, RichText } from '../app/components';
import { useNotify, useRepo, useSettings } from '../app/context';
import { requestPersistence } from '../app/useDraft';
import { noteFollowUp } from '../app/recall';
import { useOcean } from './actions';
import { MarkButton } from './Bookmarks';
import { NoteGroups } from './Groups';
import { textClass } from './sticky';

type SaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

const COMMIT_IDLE_MS = 1500;
const DRAFT_MS = 300;
const DAY_MS = 86_400_000;

/**
 * NOTE-02..06: the note opens where it lies in the world, and its text is
 * edited directly — no edit mode. Typing goes to a durable draft within
 * 300 ms; a revision is committed after a pause, on blur and on close, so
 * history keeps the version before editing and the final one.
 */
function useNoteEditor(note: Note) {
  const repo = useRepo();
  const [body, setBody] = useState(note.body);
  const [state, setState] = useState<SaveState>('idle');
  const latest = useRef(note.body);
  const committed = useRef(note.body);
  const composing = useRef(false);
  const draftTimer = useRef(0);
  const commitTimer = useRef(0);
  const draftKey = `edit:${note.id}`;

  const commit = useCallback(async () => {
    clearTimeout(commitTimer.current);
    const text = latest.current;
    if (text === committed.current) return;
    setState('saving');
    try {
      await repo.updateNote(note.id, { body: text });
      committed.current = text;
      void noteFollowUp(repo, note.id, 'appended');
      await repo.db.drafts.delete(draftKey);
      setState(latest.current === text ? 'saved' : 'pending');
      void requestPersistence();
    } catch (error) {
      setState('error');
      throw error;
    }
  }, [repo, note.id, draftKey]);

  const schedule = useCallback(() => {
    if (composing.current) return;
    setState('pending');
    clearTimeout(draftTimer.current);
    clearTimeout(commitTimer.current);
    draftTimer.current = window.setTimeout(() => {
      void repo.db.drafts.put({ id: draftKey, content: latest.current, files: [], updatedAt: new Date().toISOString() });
    }, DRAFT_MS);
    commitTimer.current = window.setTimeout(() => void commit().catch(() => {}), COMMIT_IDLE_MS);
  }, [repo, draftKey, commit]);

  const change = (text: string) => {
    latest.current = text;
    setBody(text);
    schedule();
  };

  // Flush before leaving: closing the panel, switching notes, hiding the tab.
  useEffect(() => {
    const flush = () => document.visibilityState === 'hidden' && void commit().catch(() => {});
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', flush);
      window.removeEventListener('pagehide', flush);
      clearTimeout(draftTimer.current);
      void commit().catch(() => {});
    };
  }, [commit]);

  // A remote revision arriving while the field is untouched replaces what is shown.
  useEffect(() => {
    if (latest.current === committed.current && note.body !== committed.current) {
      latest.current = committed.current = note.body;
      setBody(note.body);
    }
  }, [note.body]);

  return {
    body,
    state,
    change,
    commit,
    compositionStart: () => (composing.current = true),
    compositionEnd: (text: string) => {
      composing.current = false;
      change(text);
    },
    draftKey,
  };
}

function SaveStatus({ state, onRetry, text }: { state: SaveState; onRetry(): void; text: string }) {
  if (state === 'error')
    return (
      <span className="focus-status error" role="alert">
        保存できませんでした。入力は残っています。
        <button type="button" className="link" onClick={onRetry}>
          再試行
        </button>
        <button type="button" className="link" onClick={() => void navigator.clipboard.writeText(text)}>
          本文をコピー
        </button>
      </span>
    );
  const label = state === 'pending' ? '入力中' : state === 'saving' ? '保存中…' : state === 'saved' ? '保存済み' : '';
  return (
    <span className="focus-status" aria-live="polite">
      {label}
    </span>
  );
}

function History({ note, onClose }: { note: Note; onClose(): void }) {
  const repo = useRepo();
  const notify = useNotify();
  const history = useLiveQuery(() => repo.history(note.id), [repo, note.rev]);
  const [open, setOpen] = useState<Change | null>(null);
  const versions = (history ?? []).filter((c) => c.record).reverse();
  return (
    <section className="focus-section">
      <header>
        <h3>履歴（{versions.length}版）</h3>
        <button type="button" className="icon-button" onClick={onClose} aria-label="履歴を閉じる">
          <X size={14} />
        </button>
      </header>
      <ol className="plain history">
        {versions.map((c, i) => (
          <li key={c.opId}>
            <button type="button" className="link" onClick={() => setOpen(open?.opId === c.opId ? null : c)}>
              {formatDate(c.at)}
            </button>
            <span className="muted small">
              {i === versions.length - 1 ? ' 初版' : ''}
              {c.rev === note.rev ? ' 現在' : ''}
              {c.originDeviceId === repo.deviceId ? '' : ' 別の端末'}
            </span>
            {open?.opId === c.opId && (
              <div className="history-body">
                <RichText text={(c.record as Note).body || '（本文なし）'} />
                {c.rev !== note.rev && (
                  <button
                    type="button"
                    onClick={() =>
                      void repo
                        .updateNote(note.id, { body: (c.record as Note).body })
                        .then(() => notify('この版を新しい版として復元しました（履歴は残ります）'))
                        .catch((e) => notify(describeStorageError(e), 'error'))
                    }
                  >
                    この版に戻す
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

function Conflicts({ note }: { note: Note }) {
  const repo = useRepo();
  const conflicts = useLiveQuery(() => repo.db.conflicts.where('entityId').equals(note.id).filter((c) => !c.resolved).toArray(), [repo, note.id]);
  if (!conflicts?.length) return null;
  return (
    <div className="focus-conflict" role="alert">
      <strong>別の端末と同時に編集された版があります。どちらも保存されています。</strong>
      {conflicts.map((c) => {
        const lost = c.lostRecord as Note | null;
        return (
          <div key={c.id}>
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

/** 12.2: same topic or wording, as opposed to a shared structure, principle or problem. */
const SURFACE_KINDS: ReadonlySet<string> = new Set(['similarity', 'context', 'unknown']);
/** Candidates put off with 「後で」 in this session; they stay candidates and come back next launch. */
const later = new Set<string>();

function CandidateItem({ c, otherId, onLater }: { c: AiCandidate; otherId: string; onLater(): void }) {
  const repo = useRepo();
  const notify = useNotify();
  const { world, jumpTo, pushUndo } = useOcean();
  const other = world.notes.get(otherId);
  const [why, setWhy] = useState(false);
  if (!other) return null;
  const accept = async () => {
    try {
      await repo.acceptCandidate(c.id);
      pushUndo({ label: '候補の承認', undo: () => repo.reopenCandidate(c.id), redo: () => repo.acceptCandidate(c.id).then(() => {}) });
    } catch (e) {
      notify(describeStorageError(e), 'error');
    }
  };
  const reject = async () => {
    await repo.rejectCandidate(c.id);
    pushUndo({ label: '候補の拒否', undo: () => repo.reopenCandidate(c.id), redo: () => repo.rejectCandidate(c.id) });
  };
  return (
    <li className={`candidate${c.exploratory ? ' exploratory' : ''}`}>
      <button type="button" className="link" onClick={() => jumpTo(`memory:${other.id}`)}>
        {noteTitle(other, world.attachments.get(other.id))}
      </button>
      <span className="muted small">
        {SURFACE_KINDS.has(c.type) ? '内容の近さ' : '構造の近さ'}：{RELATION_LABELS[c.type]}
        {c.exploratory ? '・探索的な仮説' : ''}・AI候補（{c.modelId}）
      </span>
      <p className="small">{c.reason}</p>
      {why && (
        <div className="candidate-why small">
          {c.sharedStructure && <p>共通する構造：{c.sharedStructure}</p>}
          {c.possibleUse && <p>使い道：{c.possibleUse}</p>}
          <ul className="plain">
            {c.evidence.map((e, i) => (
              <li key={i}>
                <button type="button" className="link" onClick={() => jumpTo(`memory:${e.noteId}`)}>
                  「{e.quote}」
                </button>
              </li>
            ))}
          </ul>
          {!!c.limitations.length && <p className="muted">限界：{c.limitations.join('／')}</p>}
        </div>
      )}
      <div className="row small">
        <button type="button" onClick={() => void accept()}>
          つなげる
        </button>
        <button type="button" onClick={() => void reject()}>
          不要
        </button>
        <button type="button" className="link" onClick={() => (later.add(c.id), onLater())} title="今は決めずに、次に開いた時にまた見る">
          後で
        </button>
        <button type="button" className="link" onClick={() => setWhy(!why)} aria-expanded={why}>
          根拠
        </button>
        <span className="rate" role="group" aria-label="役に立つか（任意）">
          <button type="button" className={c.rating === 1 ? 'on' : ''} aria-pressed={c.rating === 1} onClick={() => void repo.rateCandidate(c.id, c.rating === 1 ? 0 : 1)}>
            役立つ
          </button>
          <button type="button" className={c.rating === -1 ? 'on' : ''} aria-pressed={c.rating === -1} onClick={() => void repo.rateCandidate(c.id, c.rating === -1 ? 0 : -1)}>
            的外れ
          </button>
        </span>
      </div>
    </li>
  );
}

/** 12.7: why these two belong together, in the user's words; empty is fine. */
function ReasonField({ relationId, reason }: { relationId: string; reason: string }) {
  const repo = useRepo();
  const notify = useNotify();
  const [editing, setEditing] = useState(false);
  if (!editing)
    return (
      <span className="small">
        {reason && <span className="muted">{reason}</span>}
        <button type="button" className="link small" onClick={() => setEditing(true)}>
          {reason ? '理由を直す' : '理由を書く'}
        </button>
      </span>
    );
  return (
    <input
      className="small"
      defaultValue={reason}
      aria-label="つながりの理由"
      placeholder="なぜつながるか（任意）"
      autoFocus
      onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && e.currentTarget.blur()}
      onBlur={(e) => {
        setEditing(false);
        void repo.setRelationReason(relationId, e.target.value.trim()).catch((err) => notify(describeStorageError(err), 'error'));
      }}
    />
  );
}

function Links({ note }: { note: Note }) {
  const { world, jumpTo, disconnect } = useOcean();
  const repo = useRepo();
  const notify = useNotify();
  const settings = useSettings();
  const [exploring, setExploring] = useState(false);
  const [, setDeferred] = useState(0);
  const deferred = () => setDeferred((n) => n + 1);
  const relations = world.relations.filter((r) => r.sourceNoteId === note.id || r.targetNoteId === note.id);
  const candidates = world.candidates.filter((c) => (c.sourceId === note.id || c.targetId === note.id) && !later.has(c.id));
  const normal = candidates.filter((c) => !c.exploratory);
  const exploratory = candidates.filter((c) => c.exploratory);
  if (!relations.length && !candidates.length) return null;
  return (
    <section className="focus-section">
      {!!relations.length && (
        <>
          <h3>つながり</h3>
          <ul className="plain links">
            {relations.map((r) => {
              const otherId = r.sourceNoteId === note.id ? r.targetNoteId : r.sourceNoteId;
              const other = world.notes.get(otherId);
              if (!other) return null;
              return (
                <li key={r.id}>
                  <button type="button" className="link" onClick={() => jumpTo(`memory:${otherId}`)}>
                    {noteTitle(other, world.attachments.get(otherId))}
                  </button>
                  {/* The kind sets the shape of the line in the space; it was changed in the synapse view before. */}
                  <select className="small" aria-label="つながりの種類" value={relationKind(r.type)} onChange={(e) => void repo.put('relation', { ...r, type: e.target.value as RelationKind }).catch((err) => notify(describeStorageError(err), 'error'))}>
                    {RELATION_TYPES.map((k) => (
                      <option key={k} value={k}>
                        {RELATION_LABELS[k]}
                      </option>
                    ))}
                  </select>
                  <span className="muted small">{r.origin === 'ai' ? `AI候補を承認（${r.modelId ?? '不明なモデル'}）` : r.origin === 'demo' ? 'デモ' : '手動'}</span>
                  <ReasonField relationId={r.id} reason={r.reason} />
                  <button type="button" className="link small" onClick={() => void disconnect(r.id)}>
                    解除
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {!!normal.length && (
        <>
          <h3>AIの接続候補</h3>
          <ul className="plain">
            {normal.slice(0, 3).map((c) => (
              <CandidateItem key={c.id} c={c} otherId={c.sourceId === note.id ? c.targetId : c.sourceId} onLater={deferred} />
            ))}
          </ul>
          {normal.length > 3 && <p className="muted small">ほか{normal.length - 3}件は検索の「AI候補」から見られます。</p>}
        </>
      )}
      {!!exploratory.length && settings.ai.enabled && (
        <>
          <button type="button" className="link small" onClick={() => setExploring(!exploring)} aria-expanded={exploring}>
            探索的な仮説を{exploring ? '隠す' : `見る（${exploratory.length}）`}
          </button>
          {exploring && (
            <ul className="plain">
              {exploratory.map((c) => (
                <CandidateItem key={c.id} c={c} otherId={c.sourceId === note.id ? c.targetId : c.sourceId} onLater={deferred} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function AroundThen({ note }: { note: Note }) {
  const { world, jumpTo } = useOcean();
  const nearby = useMemo(() => {
    const t = Date.parse(note.createdAt);
    return [...world.notes.values()]
      .filter((n) => n.id !== note.id && Math.abs(Date.parse(n.createdAt) - t) <= DAY_MS)
      .sort((a, b) => Math.abs(Date.parse(a.createdAt) - t) - Math.abs(Date.parse(b.createdAt) - t))
      .slice(0, 10);
  }, [world.notes, note]);
  return (
    <section className="focus-section">
      <h3>同じ頃の記憶（前後24時間）</h3>
      {!nearby.length && <p className="muted small">この前後の記憶はありません。</p>}
      <ul className="plain">
        {nearby.map((n) => (
          <li key={n.id}>
            <button type="button" className="link" onClick={() => jumpTo(`memory:${n.id}`)}>
              {noteTitle(n, world.attachments.get(n.id))}
            </button>{' '}
            <span className="muted small">{formatDate(n.createdAt)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

type Extra = 'history' | 'title' | 'revisit' | 'around' | 'connect' | 'questions' | null;

const TEXT_SIZES: [TextSize, string][] = [
  ['normal', '標準'],
  ['large', '大'],
  ['xlarge', '特大'],
];

/** Larger or bolder text for this note, here and on its sticky; the words themselves stay plain. */
function TextStyle({ note }: { note: Note }) {
  const repo = useRepo();
  const notify = useNotify();
  const [open, setOpen] = useState(false);
  const size = note.textSize ?? 'normal';
  const set = (patch: Pick<Partial<Note>, 'textSize' | 'textBold'>) => void repo.updateNote(note.id, patch).catch((e) => notify(describeStorageError(e), 'error'));
  return (
    <span className="menu-anchor">
      <button type="button" className="icon-button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="文字の大きさと太さ" title="文字の大きさと太さ">
        <ALargeSmall size={20} />
      </button>
      {open && (
        <div className="menu" onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setOpen(false))}>
          <span className="menu-row" role="group" aria-label="文字の大きさ">
            {TEXT_SIZES.map(([key, name]) => (
              <button key={key} type="button" className={size === key ? 'chosen' : ''} aria-pressed={size === key} onClick={() => set({ textSize: key })}>
                {name}
              </button>
            ))}
            <button type="button" className={note.textBold ? 'chosen' : ''} aria-pressed={!!note.textBold} onClick={() => set({ textBold: !note.textBold })}>
              <strong>太字</strong>
            </button>
          </span>
        </div>
      )}
    </span>
  );
}

/** `itemId` is what was opened: the memory itself, or a reference card to it in a workshop. */
export function FocusNote({ note, itemId, onClose }: { note: Note; itemId?: string; onClose(): void }) {
  const repo = useRepo();
  const notify = useNotify();
  const settings = useSettings();
  const { world, connect, startLink, thinkHere, addToWorkspace, growConcept, openBench, sendToStudio, showInCalendar } = useOcean();
  // 04.2: the workshop in use is the last one visited; without one, a new workshop is started.
  const current = settings.lastWorkspaceId ? world.workspaces.get(settings.lastWorkspaceId) : undefined;
  const editor = useNoteEditor(note);
  const [menu, setMenu] = useState(false);
  const [extra, setExtra] = useState<Extra>(null);
  const bodyField = useRef<HTMLTextAreaElement>(null);
  const files = world.attachments.get(note.id) ?? [];
  const bookmark = world.bookmarks.get(note.id);
  const pendingEdit = useLiveQuery(() => repo.db.drafts.get(editor.draftKey), [repo, editor.draftKey]);
  const [offerRestore, setOfferRestore] = useState(true);

  useEffect(() => {
    void repo.recordRecall(note.id, 'opened');
  }, [repo, note.id]);

  const addFiles = async (list: File[]) => {
    if (!list.length) return;
    try {
      const stored = [];
      for (const f of list) stored.push(await repo.storeBlob(f, f.name));
      await repo.addAttachments(note.id, stored);
    } catch (error) {
      notify(describeStorageError(error), 'error');
    }
  };

  const run = (fn: () => Promise<unknown>) => {
    setMenu(false);
    void fn().catch((e) => notify(describeStorageError(e), 'error'));
  };
  /**
   * SPEC_EASE 04: one press, no confirmation; the note goes to the trash and can be brought
   * back at once from the notice (or later from the trash in settings). Everywhere that refers
   * to it hides it, and restoring brings it back in place: nothing else is touched.
   */
  const remove = () =>
    run(async () => {
      await editor.commit();
      await repo.trashNote(note.id);
      notify('メモを削除しました（ゴミ箱からも戻せます）', 'info', { label: '元に戻す', run: () => repo.restoreNote(note.id) });
      onClose();
    });

  return (
    <div
      className="focus"
      role="dialog"
      aria-label={noteTitle(note, files)}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        void addFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <header className="focus-head">
        <time className="focus-date" dateTime={note.createdAt}>
          {formatDate(note.createdAt)}
          {note.demo ? '・デモ' : ''}
        </time>
        <SaveStatus state={editor.state} text={editor.body} onRetry={() => void editor.commit().catch((e) => notify(describeStorageError(e), 'error'))} />
        <span className="focus-tools">
          <MarkButton note={note} onRevisit={() => setExtra('revisit')} />
          <TextStyle note={note} />
          <button type="button" className="icon-button" onClick={() => setExtra(extra === 'connect' ? null : 'connect')} aria-expanded={extra === 'connect'} aria-label="ほかの記憶とつなげる" title="つなげる">
            <Link2 size={18} />
          </button>
          <span className="menu-anchor">
            <button type="button" className="icon-button" onClick={() => setMenu(!menu)} aria-expanded={menu} aria-haspopup="menu" aria-label="その他" title="その他">
              <Ellipsis size={18} />
            </button>
            {menu && (
              <div className="menu" role="menu" onKeyDown={(e) => e.key === 'Escape' && setMenu(false)}>
                <button type="button" role="menuitem" onClick={() => (setMenu(false), setExtra('history'))}>
                  履歴
                </button>
                <button type="button" role="menuitem" onClick={() => (setMenu(false), setExtra('title'))}>
                  表示名を変える
                </button>
                <button type="button" role="menuitem" onClick={() => (setMenu(false), setExtra('around'))}>
                  同じ頃の記憶
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() =>
                    run(() =>
                      current
                        ? openBench(current.id, [note.id], false).then(() => notify(`作業場「${current.name}」の作業台に材料として加えました（W で作業場へ移動できます）`))
                        : thinkHere([note.id]),
                    )
                  }
                >
                  この思考を材料にする{current ? `（${current.name}）` : ''}
                </button>
                <button type="button" role="menuitem" onClick={() => run(() => thinkHere([note.id]))}>
                  ここから考える（新しい作業場）
                </button>
                <button type="button" role="menuitem" onClick={() => run(() => sendToStudio({ noteIds: [note.id] }))}>
                  構想スタジオで使う
                </button>
                <button type="button" role="menuitem" onClick={() => (setMenu(false), showInCalendar(note.id))}>
                  カレンダーでこの日を見る
                </button>
                {[...world.workspaces.values()].map((w) => (
                  <button key={w.id} type="button" role="menuitem" onClick={() => run(() => addToWorkspace(w.id, [note.id]).then((n) => notify(n ? `作業場「${w.name}」に参照を置きました` : 'すでに置かれています')))}>
                    作業場「{w.name}」に置く
                  </button>
                ))}
                <button type="button" role="menuitem" onClick={() => run(() => growConcept([note.id], false))}>
                  構想にする（自分で書く）
                </button>
                {settings.ai.enabled && settings.ai.llmModel && (
                  <button type="button" role="menuitem" onClick={() => run(() => growConcept([note.id], true))}>
                    AIと構想を育てる
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  className="danger"
                  onClick={() =>
                    remove()
                  }
                >
                  ゴミ箱へ
                </button>
              </div>
            )}
          </span>
          <button type="button" className="icon-button" onClick={remove} aria-label="削除" data-tip="削除（元に戻せます）">
            <Trash2 size={18} />
          </button>
          <button type="button" className="icon-button" onClick={onClose} aria-label="閉じる（Esc）" title="閉じる（Esc）">
            <X size={18} />
          </button>
        </span>
      </header>

      {pendingEdit && offerRestore && pendingEdit.content !== note.body && editor.state === 'idle' && (
        <div className="focus-conflict" role="alert">
          前回、確定されなかった編集が残っています。
          <button type="button" onClick={() => (editor.change(pendingEdit.content), setOfferRestore(false))}>
            復元する
          </button>
          <button type="button" onClick={() => void repo.db.drafts.delete(editor.draftKey).then(() => setOfferRestore(false))}>
            破棄する
          </button>
        </div>
      )}
      <Conflicts note={note} />

      <textarea
        ref={bodyField}
        className={`focus-body${textClass(note)}`}
        value={editor.body}
        aria-label="本文"
        placeholder="本文"
        onChange={(e) => editor.change(e.target.value)}
        onCompositionStart={editor.compositionStart}
        onCompositionEnd={(e) => editor.compositionEnd(e.currentTarget.value)}
        onBlur={() => void editor.commit().catch(() => {})}
        onPaste={(e) => {
          const pasted = Array.from(e.clipboardData.files);
          if (pasted.length) {
            e.preventDefault();
            void addFiles(pasted);
          }
        }}
      />

      <button
        type="button"
        className="link small continue"
        onClick={() => {
          // 10.5: the earlier text stays as it was; the continuation starts under a dated line.
          const text = `${editor.body.replace(/\s+$/, '')}\n\n── ${formatDate(new Date().toISOString())} ──\n`;
          editor.change(text);
          requestAnimationFrame(() => {
            const field = bodyField.current;
            if (!field) return;
            field.focus({ preventScroll: true });
            field.setSelectionRange(text.length, text.length);
          });
        }}
      >
        続きを書く（日時つき）
      </button>

      <div className="focus-files">
        {files.map((a) => (
          <AttachmentView key={a.id} attachment={a} compact />
        ))}
        <label className="icon-button add-file" title="添付を追加" aria-label="添付を追加">
          <Plus size={18} />
          <input type="file" multiple hidden onChange={(e) => void addFiles(Array.from(e.target.files ?? [])).finally(() => (e.target.value = ''))} />
        </label>
      </div>

      {extra === 'connect' && (
        <section className="focus-section">
          <NotePicker
            exclude={[note.id]}
            label="つなげる記憶を検索"
            onPick={(other) => {
              setExtra(null);
              void connect(note.id, other.id);
            }}
          />
          <button type="button" className="link small" onClick={() => startLink(itemId ?? `memory:${note.id}`)}>
            空間でつなげる（次にクリックした記憶とつながります）
          </button>
        </section>
      )}
      {extra === 'title' && (
        <section className="focus-section">
          <label className="field">
            <span className="field-label">表示名（本文は変わりません）</span>
            <input
              defaultValue={note.titleOverride ?? ''}
              placeholder={noteTitle({ ...note, titleOverride: null }, files)}
              autoFocus
              onBlur={(e) => e.target.value.trim() !== (note.titleOverride ?? '') && void repo.updateNote(note.id, { titleOverride: e.target.value.trim() || null })}
            />
          </label>
        </section>
      )}
      {extra === 'revisit' && bookmark && (
        <section className="focus-section">
          {(
            <label className="field">
              <span className="field-label">再会日（この日以降に静かに候補になります）</span>
              <input type="date" autoFocus value={bookmark.revisitAt?.slice(0, 10) ?? ''} onChange={(e) => void repo.setRevisit('note', note.id, e.target.value ? new Date(`${e.target.value}T00:00:00`).toISOString() : null)} />
            </label>
          )}
        </section>
      )}
      {extra === 'history' && <History note={note} onClose={() => setExtra(null)} />}
      {extra === 'around' && <AroundThen note={note} />}
      <NoteGroups note={note} />
      {extra === 'questions' ? (
        <Questions noteId={note.id} onDone={() => setExtra(null)} />
      ) : (
        <button type="button" className="link note-ask" onClick={() => setExtra('questions')}>
          ＋ ここから問いを書き出す
        </button>
      )}
      <Links note={note} />
      <CreativeUses note={note} />
      <Neighbours note={note} />
    </div>
  );
}

/** Hints start a line; the caret lands where the person goes on writing. */
const QUESTION_HINTS: [label: string, head: string, tail: string][] = [
  ['なぜ〜？', 'なぜ', '？'],
  ['どうすれば〜？', 'どうすれば', '？'],
  ['〜とは？', '', 'とは？'],
];

/**
 * Grows one note into narrower questions, one per line. Each becomes a note of its own below
 * this one, linked from it as a development, so the questions can be thought on separately.
 */
function Questions({ noteId, onDone }: { noteId: string; onDone(): void }) {
  const { writeFrom } = useOcean();
  const [text, setText] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const hint = (head: string, tail: string) => {
    const base = text && !text.endsWith('\n') ? `${text}\n` : text;
    setText(base + head + tail);
    const caret = base.length + head.length;
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(caret, caret);
    });
  };
  return (
    <section className="focus-section questions">
      <h3>ここから問いを書き出す（1行に1つ）</h3>
      <textarea ref={field} rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="より細かく、具体的な問いに" aria-label="書き出す問い（1行に1つ）" autoFocus />
      <div className="row">
        {QUESTION_HINTS.map(([label, head, tail]) => (
          <button key={label} type="button" onClick={() => hint(head, tail)}>
            {label}
          </button>
        ))}
      </div>
      <div className="row">
        <button type="button" className="primary" disabled={!lines.length} onClick={() => void writeFrom(noteId, lines).then(onDone)}>
          {lines.length ? `${lines.length}つの問いを残す` : '問いを残す'}
        </button>
        <button type="button" onClick={onDone}>
          やめる
        </button>
      </div>
    </section>
  );
}

/**
 * Rev.2.3 04.4 / 21.4: what came of this note in creation, shown only when something did, and
 * which kind of use it was — an AI using a note is not the same as the person recalling it.
 */
function CreativeUses({ note }: { note: Note }) {
  const repo = useRepo();
  const { world, jumpTo } = useOcean();
  const events = useLiveQuery(() => repo.db.creativeEvents.where('noteId').equals(note.id).toArray(), [repo, note.id]) ?? [];
  const concepts = [...world.concepts.values()].filter((c) => c.form && c.sourceNoteIds.includes(note.id));
  if (!concepts.length && !events.length) return null;
  const count = (kind: string) => events.filter((e) => e.kind === kind).length;
  return (
    <section className="focus-section">
      <h3>この記憶から生まれた創作</h3>
      <ul className="plain small">
        {concepts.map((c) => (
          <li key={c.id}>
            <button type="button" className="link" onClick={() => jumpTo(`concept:${c.id}`)}>
              {c.name}
            </button>
            <span className="muted">
              {' '}
              {c.status === 'candidate' ? 'AI からの提案（未採用）' : c.status === 'started' ? '開始済み' : '育成中'}
            </span>
          </li>
        ))}
      </ul>
      <p className="muted small">
        材料として使われた {count('used')} 回・AI の探索の起点 {count('explored')} 回。これは創作での使われ方で、あなたが思い出した記録とは別です。
      </p>
    </section>
  );
}

/**
 * SPEC_CALENDAR 4-1: what was written just before and after this note — by time only, which
 * says nothing about whether they are related. A few at first; more on request.
 */
function Neighbours({ note }: { note: Note }) {
  const { world, jumpTo } = useOcean();
  const [count, setCount] = useState(2);
  const { before, after } = neighbours([...world.notes.values()], note.id, count);
  if (!before.length && !after.length) return null;
  const row = (n: Note) => (
    <li key={n.id}>
      <span className="muted">{formatDate(n.createdAt)}</span>{' '}
      <button type="button" className="link" onClick={() => jumpTo(`memory:${n.id}`)}>
        {noteTitle(n, world.attachments.get(n.id)).slice(0, 32)}
      </button>
    </li>
  );
  return (
    <details className="focus-section">
      <summary className="small">前後に書いた記録（時間順）</summary>
      <ul className="plain small">
        {before.map(row)}
        <li className="muted">― この記憶（{formatDate(note.createdAt)}）―</li>
        {after.map(row)}
      </ul>
      <button type="button" className="link small" onClick={() => setCount(count + 3)}>
        前後をもう少し
      </button>
    </details>
  );
}
