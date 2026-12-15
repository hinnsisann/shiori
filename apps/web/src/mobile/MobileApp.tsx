import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { ArrowLeft, CalendarDays, Lightbulb, Mic, MonitorSmartphone, PenLine, Plus, Search, Settings, Square, Trash2, Waypoints } from 'lucide-react';
import type { View } from '../ocean/actions';
import { SearchIndex, formatDate, isSafeUrl, noteTitle } from '@shiori/core';
import type { Note } from '@shiori/core';
import { STATUS_LABEL } from '@shiori/sync';
import { describeStorageError } from '@shiori/storage';
import { AttachmentView, DemoBadge, FileChips, Logo, RichText, Snippet } from '../app/components';
import { useAttachments, useBookmarks, useCategories, useNotes, useNotify, useRepo } from '../app/context';
import { TrashSection } from '../app/Trash';

// The world is loaded only when the phone first opens the space, the calendar or the studio.
const Ocean = lazy(() => import('../ocean/Ocean').then((m) => ({ default: m.Ocean })));
const SettingsPage = lazy(() => import('../app/SettingsPage').then((m) => ({ default: m.SettingsPage })));
import { ConnectPanel } from '../app/ConnectPanel';
import { PHONE_STEPS, Tutorial } from '../app/Tutorial';
import { useSyncView } from '../app/syncManager';
import { useDraft } from '../app/useDraft';
import { SimilarNotes } from '../app/SimilarNotes';
import { textClass } from '../ocean/sticky';

/**
 * Keeps the layout inside the visual viewport so the save button stays above
 * the iOS keyboard (MOB-02).
 */
function useVisualViewport() {
  const [box, setBox] = useState<{ height: number; top: number } | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setBox({ height: vv.height, top: vv.offsetTop });
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);
  return box;
}

function AudioRecorder({ onDone, onClose }: { onDone(file: File): void; onClose(): void }) {
  const notify = useNotify();
  const [recorder, setRecorder] = useState<MediaRecorder | null>(null);
  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const type = rec.mimeType || 'audio/mp4';
        const ext = type.includes('webm') ? 'webm' : type.includes('ogg') ? 'ogg' : 'm4a';
        onDone(new File(chunks, `録音-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}.${ext}`, { type }));
        onClose();
      };
      rec.start();
      setRecorder(rec);
    } catch {
      notify('マイクを使えません（権限の拒否または非対応）。「ファイル」から音声ファイルを選んでください。', 'error');
      onClose();
    }
  };
  return recorder ? (
    <button type="button" className="danger" onClick={() => recorder.stop()}>
      <Square size={14} /> 録音を止めて添付
    </button>
  ) : (
    <button type="button" onClick={() => void start()}>
      <Mic size={14} /> 録音を開始
    </button>
  );
}

function Compose() {
  const draft = useDraft();
  const notify = useNotify();
  const repo = useRepo();
  const navigate = useNavigate();
  const [saved, setSaved] = useState<Note | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const [menu, setMenu] = useState(false);
  const [recording, setRecording] = useState(false);
  const recorderSupported = typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

  // Safari may refuse to show the keyboard without a user gesture; the whole
  // area is the textarea, so one tap is always enough (MOB-02).
  useEffect(() => {
    if (draft.loaded) area.current?.focus({ preventScroll: true });
  }, [draft.loaded]);

  const pick = (files: FileList | null) => {
    setMenu(false);
    if (files?.length) void draft.addFiles(Array.from(files));
  };

  const addLink = () => {
    setMenu(false);
    const url = window.prompt('リンクのURL')?.trim();
    if (!url) return;
    if (!isSafeUrl(url)) return notify('http:// または https:// で始まるURLを入力してください', 'error');
    draft.setContent(draft.content ? `${draft.content.replace(/\s+$/, '')}\n${url}` : url);
    area.current?.focus();
  };

  return (
    <div className="m-compose">
      {/* UI_UX 11: small logo and search on top, the borderless text in the middle, + and save at the bottom. */}
      <header className="m-head">
        <span className="m-logo" aria-hidden="true">
          <Logo size={22} />
        </span>
        <span className="m-head-tools">
          <ConnectIcon />
          <Link to="/settings" className="icon-button" aria-label="設定">
            <Settings size={22} />
          </Link>
        </span>
      </header>
      <textarea ref={area} className="m-text" value={draft.content} onChange={(e) => draft.setContent(e.target.value)} placeholder="思いついたことを" aria-label="メモの本文" />
      <FileChips files={draft.files} onRemove={draft.removeFile} />
      {saved && (
        <SimilarNotes
          key={saved.id}
          note={saved}
          onConnect={(id) => void repo.connect(saved.id, id, '').then(() => notify('つなげました'), (e) => notify(describeStorageError(e), 'error'))}
          onOpen={(id) => navigate(`/note/${id}`)}
          onClose={() => setSaved(null)}
        />
      )}
      {menu && (
        <div className="m-attach">
          <label className="button">
            写真・動画を撮る
            <input type="file" accept="image/*,video/*" capture="environment" hidden onChange={(e) => pick(e.target.files)} />
          </label>
          <label className="button">
            写真・動画を選ぶ
            <input type="file" accept="image/*,video/*" multiple hidden onChange={(e) => pick(e.target.files)} />
          </label>
          <label className="button">
            ファイル
            <input type="file" multiple hidden onChange={(e) => pick(e.target.files)} />
          </label>
          {recorderSupported && !recording && (
            <button type="button" onClick={() => setRecording(true)}>
              録音
            </button>
          )}
          {recording && <AudioRecorder onDone={(f) => void draft.addFiles([f])} onClose={() => setRecording(false)} />}
          <button type="button" onClick={addLink}>
            リンク
          </button>
        </div>
      )}
      <footer className="m-foot">
        <button type="button" className="icon-button" onClick={() => setMenu((m) => !m)} aria-label="添付・リンク" aria-expanded={menu}>
          <Plus size={24} />
        </button>
        <button type="button" className="primary m-save" disabled={draft.saving || (!draft.content.trim() && !draft.files.length)} onClick={() => void draft.save().then((note) => (note && setSaved(note), area.current?.focus()))}>
          {draft.saving ? '保存中' : '保存'}
        </button>
      </footer>
    </div>
  );
}

const index = new SearchIndex();
const PAGE = 50;
/** Query and scroll survive opening a note and coming back (UI_UX 12); kept in memory, never in the URL. */
const listState = { query: '', limit: PAGE, scroll: 0 };

/** Settings and the trash open from more than one screen; back returns to the one they came from. */
function BackButton() {
  const navigate = useNavigate();
  return (
    <button type="button" className="icon-button" aria-label="戻る" onClick={() => (history.length > 1 ? navigate(-1) : navigate('/'))}>
      <ArrowLeft size={22} />
    </button>
  );
}

function NoteList() {
  const notes = useNotes();
  const { byNote } = useAttachments();
  const categories = useCategories();
  const bookmarks = useBookmarks();
  const sync = useSyncView();
  const [params] = useSearchParams();
  const [query, setQuery] = useState(listState.query);
  const [limit, setLimit] = useState(listState.limit);
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listState.query = query;
    listState.limit = limit;
  }, [query, limit]);
  useLayoutEffect(() => {
    const el = page.current;
    if (!el || !notes) return;
    el.scrollTop = listState.scroll;
    const save = () => (listState.scroll = el.scrollTop);
    el.addEventListener('scroll', save, { passive: true });
    return () => el.removeEventListener('scroll', save);
  }, [notes]);
  const hits = useMemo(
    () => (notes ? index.search(notes, { attachmentsByNote: byNote, categories, bookmarked: new Set(bookmarks.keys()) }, query, {}, 5000) : []),
    [notes, byNote, categories, bookmarks, query],
  );
  return (
    <div className="m-page" ref={page}>
      <header className="m-head">
        <Link to="/" className="icon-button" aria-label="記録に戻る">
          <ArrowLeft size={22} />
        </Link>
        <input type="search" className="m-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="過去のメモを検索" aria-label="過去のメモを検索" autoFocus={params.has('focus')} />
        <Link to="/trash" className="icon-button" aria-label="ゴミ箱">
          <Trash2 size={22} />
        </Link>
        <Link to="/settings" className="icon-button" aria-label={`設定・同期（${STATUS_LABEL[sync.status === 'preparing' ? 'connecting' : sync.status]}）`}>
          <Settings size={22} />
          <span className={`sync-dot sync-${sync.status}`} aria-hidden="true" />
        </Link>
      </header>
      {sync.status !== 'synced' && <p className="muted small m-scope">この端末に保存されたメモから探します。まだ同期していない他の端末のメモは含まれません。</p>}
      <ol className="m-list">
        {hits.slice(0, limit).map(({ note, snippet }) => (
          <li key={note.id} className="m-row">
            <Link to={`/note/${note.id}`}>
              <span>
                <strong>{noteTitle(note, byNote.get(note.id))}</strong>
                <DemoBadge note={note} />
              </span>
              <span className="muted small">{formatDate(note.createdAt)}</span>
              {snippet && <Snippet {...snippet} />}
            </Link>
            <DeleteButton id={note.id} />
          </li>
        ))}
      </ol>
      {hits.length > limit && (
        <button type="button" className="m-more" onClick={() => setLimit((l) => l + PAGE)}>
          さらに表示（残り{hits.length - limit}件）
        </button>
      )}
      {notes && !hits.length && <p className="muted m-empty">{query ? '該当するメモはありません。' : 'まだメモがありません。'}</p>}
    </div>
  );
}

function NoteView() {
  const { id = '' } = useParams();
  const repo = useRepo();
  const navigate = useNavigate();
  const notes = useNotes();
  const { byNote } = useAttachments();
  const note = notes?.find((n) => n.id === id);
  useEffect(() => {
    if (id) void repo.recordRecall(id, 'opened');
  }, [repo, id]);
  if (!notes) return null;
  if (!note) return <p className="m-page muted">このメモは見つかりません。</p>;
  const files = byNote.get(id) ?? [];
  return (
    <article className="m-page m-note">
      <header className="m-head">
        <button type="button" className="icon-button" onClick={() => navigate(-1)} aria-label="戻る">
          <ArrowLeft size={22} />
        </button>
        <span className="muted small">{formatDate(note.createdAt)}</span>
        <DeleteButton id={note.id} after={() => navigate(-1)} />
      </header>
      <h1>
        {noteTitle(note, files)} <DemoBadge note={note} />
      </h1>
      <div className={`m-note-body${textClass(note)}`}>
        <RichText text={note.body} />
      </div>
      <div className="attachments">
        {files.map((a) => (
          <AttachmentView key={a.id} attachment={a} />
        ))}
      </div>
    </article>
  );
}

const VIEW_PATH: Record<View, string> = { space: '/space', calendar: '/calendar', studio: '/studio' };
const PATH_VIEW = new Map(Object.entries(VIEW_PATH).map(([v, p]) => [p, v as View]));

/** The bottom bar (SPEC_REDESIGN 3.1): writing comes first, then the three places, then search. */
const TABS = [
  ['/', '書く', PenLine],
  ['/space', '空間', Waypoints],
  ['/calendar', '時間', CalendarDays],
  ['/studio', '構想', Lightbulb],
  ['/list', '探す', Search],
] as const;

function TabBar() {
  return (
    <nav className="m-tabs" aria-label="場所">
      {TABS.map(([to, label, Icon]) => (
        <NavLink key={to} to={to} end className={({ isActive }) => (isActive ? 'chosen' : '')}>
          <Icon size={22} aria-hidden="true" />
          <span>{label}</span>
        </NavLink>
      ))}
    </nav>
  );
}

/** The same world as on the PC; the route chooses which of its views is shown. */
function PhoneWorld({ view }: { view: View }) {
  const navigate = useNavigate();
  const current = useRef(view);
  current.current = view;
  const onView = useCallback(
    (v: View) => {
      if (v !== current.current) navigate(VIEW_PATH[v]);
    },
    [navigate],
  );
  const phone = useMemo(() => ({ view, onView }), [view, onView]);
  return (
    <div className="m-world">
      <Suspense fallback={<p className="muted m-loading">読み込み中…</p>}>
        <Ocean phone={phone} />
      </Suspense>
    </div>
  );
}

/** Writing, the space, the calendar, the studio and search, all on the phone (SPEC_REDESIGN 3.4). */
export function MobileApp() {
  const box = useVisualViewport();
  const { pathname } = useLocation();
  const worldView = PATH_VIEW.get(pathname);
  // With the keyboard up the bar would only take room from the text.
  const keyboard = !!box && box.height < window.innerHeight * 0.75;
  const tabs = !keyboard && (worldView || pathname === '/' || pathname === '/list');
  return (
    <div className="mobile" style={box ? { height: box.height, transform: `translateY(${box.top}px)` } : undefined}>
      <Tutorial steps={PHONE_STEPS} />
      {worldView && <PhoneWorld view={worldView} />}
      <Routes>
        <Route path="/space" element={null} />
        <Route path="/calendar" element={null} />
        <Route path="/studio" element={null} />
        <Route path="/" element={<Compose />} />
        <Route path="/list" element={<NoteList />} />
        <Route path="/note/:id" element={<NoteView />} />
        <Route path="/settings" element={<div className="m-page"><BackButton /><Suspense fallback={null}><SettingsPage compact /></Suspense></div>} />
        <Route
          path="/trash"
          element={
            <div className="m-page">
              <BackButton />
              <TrashSection />
            </div>
          }
        />
        <Route
          path="/connect"
          element={
            <div className="m-page">
              <Link to="/" className="icon-button" aria-label="戻る">
                <ArrowLeft size={22} />
              </Link>
              <ConnectPanel phone />
            </div>
          }
        />
        <Route path="/pair" element={<div className="m-page"><Suspense fallback={null}><SettingsPage compact /></Suspense></div>} />
        <Route path="*" element={<Compose />} />
      </Routes>
      {tabs && <TabBar />}
    </div>
  );
}

/** SPEC_EASE 03: one tap, no confirmation; the notice offers 元に戻す, and the trash keeps it. */
function DeleteButton({ id, after }: { id: string; after?(): void }) {
  const repo = useRepo();
  const notify = useNotify();
  return (
    <button
      type="button"
      className="icon-button m-delete"
      aria-label="削除"
      onClick={() =>
        void repo
          .trashNote(id)
          .then(() => {
            notify('メモを削除しました', 'info', { label: '元に戻す', run: () => repo.restoreNote(id) });
            after?.();
          })
          .catch((e: unknown) => notify(e instanceof Error ? e.message : String(e), 'error'))
      }
    >
      <Trash2 size={20} />
    </button>
  );
}

function ConnectIcon() {
  const sync = useSyncView();
  return (
    <Link to="/connect" className="icon-button" aria-label={`PCと接続（${STATUS_LABEL[sync.status === 'preparing' ? 'connecting' : sync.status]}）`}>
      <MonitorSmartphone size={22} />
      <span className={`sync-dot sync-${sync.status}`} aria-hidden="true" />
    </Link>
  );
}
