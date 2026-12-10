import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { X } from 'lucide-react';
import { SearchIndex, compareNotes, formatDate, noteSummary, noteTitle } from '@shiori/core';
import type { Camera, SearchFilters } from '@shiori/core';
import { Snippet } from '../app/components';
import { useCategories, useNotify, useRepo, useSettings } from '../app/context';
import { SettingsPage } from '../app/SettingsPage';
import { semanticSearch } from '../ai/engine';
import { useOcean } from './actions';

export type Panel = 'search' | 'catalog' | 'menu' | 'settings' | 'workspaces' | 'views' | null;

/** A temporary layer over the world; closing it returns focus to where it was (FIND-01). */
function Sheet({ title, onClose, children, wide = false }: { title: string; onClose(): void; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={`sheet${wide ? ' wide' : ''}`} role="dialog" aria-label={title} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onClose())}>
      <header>
        <h2>{title}</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="閉じる（Esc）" title="閉じる（Esc）">
          <X size={18} />
        </button>
      </header>
      <div className="sheet-body">{children}</div>
    </div>
  );
}

export function SearchPanel({ onClose }: { onClose(): void }) {
  const { world, jumpTo } = useOcean();
  const settings = useSettings();
  const categories = useCategories();
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<SearchFilters>({});
  const [active, setActive] = useState(0);
  const [semantic, setSemantic] = useState<{ noteId: string; score: number }[] | null>(null);
  const [semanticState, setSemanticState] = useState<'off' | 'busy' | 'unavailable'>('off');
  const repo = useRepo();
  const index = useMemo(() => new SearchIndex(), []);
  const input = useRef<HTMLInputElement>(null);
  const notes = useMemo(() => [...world.notes.values()], [world.notes]);
  const connected = useMemo(() => new Set(world.relations.flatMap((r) => [r.sourceNoteId, r.targetNoteId])), [world.relations]);
  const hits = useMemo(() => {
    if (!query.trim() && !Object.values(filters).some(Boolean)) return [];
    return index.search(notes, { attachmentsByNote: world.attachments, categories, bookmarked: new Set(world.bookmarks.keys()), connected }, query, filters, 50);
  }, [index, notes, world.attachments, world.bookmarks, categories, connected, query, filters]);

  useEffect(() => input.current?.focus(), []);

  // Meaning-based results are a separate list, never mixed silently with word matches (FIND-03).
  const runSemantic = async () => {
    setSemanticState('busy');
    try {
      const found = await semanticSearch(repo, settings.ai, query, 10);
      setSemantic(found);
      setSemanticState('off');
    } catch {
      setSemantic(null);
      setSemanticState('unavailable');
    }
  };

  const go = (noteId: string) => {
    jumpTo(`memory:${noteId}`);
    onClose();
  };

  return (
    <Sheet title="記憶を探す" onClose={onClose}>
      <input
        ref={input}
        type="search"
        className="search-input"
        value={query}
        placeholder="言葉で探す（空白でAND）"
        aria-label="検索語"
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setSemantic(null);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.min(hits.length - 1, a + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === 'Enter' && hits[active]) go(hits[active].note.id);
        }}
      />
      <details className="search-filters">
        <summary className="small">絞り込み</summary>
        <div className="row small">
          <label>
            から <input type="date" value={filters.from ?? ''} onChange={(e) => setFilters({ ...filters, from: e.target.value || undefined })} />
          </label>
          <label>
            まで <input type="date" value={filters.to ?? ''} onChange={(e) => setFilters({ ...filters, to: e.target.value || undefined })} />
          </label>
          <label>
            添付{' '}
            <select value={filters.attachmentPrefix ?? ''} onChange={(e) => setFilters({ ...filters, attachmentPrefix: e.target.value || undefined })}>
              <option value="">指定なし</option>
              <option value="image/">画像</option>
              <option value="audio/">音声</option>
              <option value="video/">動画</option>
              <option value="application/pdf">PDF</option>
            </select>
          </label>
          <label className="check">
            <input type="checkbox" checked={!!filters.bookmarkedOnly} onChange={(e) => setFilters({ ...filters, bookmarkedOnly: e.target.checked || undefined })} /> 栞
          </label>
          <label className="check">
            <input type="checkbox" checked={!!filters.connectedOnly} onChange={(e) => setFilters({ ...filters, connectedOnly: e.target.checked || undefined })} /> つながりあり
          </label>
        </div>
      </details>
      {(query.trim() || Object.values(filters).some(Boolean)) && !hits.length && <p className="muted small">一致する記憶はありません。言葉を短くするか、目録から探せます。</p>}
      <ul className="plain results" role="listbox" aria-label="検索結果">
        {hits.map((h, i) => (
          <li key={h.note.id} role="option" aria-selected={i === active}>
            <button type="button" className={i === active ? 'active' : ''} onClick={() => go(h.note.id)} onMouseEnter={() => setActive(i)}>
              <span className="result-title">{noteTitle(h.note, world.attachments.get(h.note.id))}</span>
              <span className="result-snippet">{h.snippet ? <Snippet {...h.snippet} /> : noteSummary(h.note, world.attachments.get(h.note.id))}</span>
              <span className="muted small">{formatDate(h.note.createdAt, false)}</span>
            </button>
          </li>
        ))}
      </ul>
      {settings.ai.enabled && settings.ai.embedModel && query.trim() && (
        <section className="semantic">
          <button type="button" className="link small" onClick={() => void runSemantic()} disabled={semanticState === 'busy'}>
            {semanticState === 'busy' ? '意味で探しています…' : '意味の近い記憶も探す'}
          </button>
          {semanticState === 'unavailable' && <p className="muted small">意味検索のモデルに接続できません。言葉での検索結果だけを表示しています。</p>}
          {semantic && (
            <>
              <h3 className="small">意味の近い記憶（語句の一致とは別）</h3>
              {!semantic.length && <p className="muted small">まだ分析済みの記憶がありません。</p>}
              <ul className="plain results">
                {semantic.map(({ noteId }) => {
                  const n = world.notes.get(noteId);
                  if (!n) return null;
                  return (
                    <li key={noteId}>
                      <button type="button" onClick={() => go(noteId)}>
                        <span className="result-title">{noteTitle(n, world.attachments.get(noteId))}</span>
                        <span className="result-snippet">{noteSummary(n, world.attachments.get(noteId))}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </section>
      )}
      <p className="muted small">↑↓で選び、Enterでその場所へ。Escで閉じると元の場所に戻れます。</p>
    </Sheet>
  );
}

const PAGE = 50;

/** FIND-04: every memory in creation order, no search word needed — a way back, not a home page. */
export function CatalogPanel({ onClose }: { onClose(): void }) {
  const { world, jumpTo } = useOcean();
  const [page, setPage] = useState(0);
  const sorted = useMemo(() => [...world.notes.values()].sort(compareNotes).reverse(), [world.notes]);
  const pages = Math.max(1, Math.ceil(sorted.length / PAGE));
  return (
    <Sheet title={`目録（${sorted.length}件）`} onClose={onClose}>
      <ol className="plain catalog" start={page * PAGE + 1}>
        {sorted.slice(page * PAGE, page * PAGE + PAGE).map((n) => (
          <li key={n.id}>
            <button
              type="button"
              onClick={() => {
                jumpTo(`memory:${n.id}`);
                onClose();
              }}
            >
              <span className="muted small">{formatDate(n.createdAt, false)}</span> {noteTitle(n, world.attachments.get(n.id))}
            </button>
          </li>
        ))}
      </ol>
      {pages > 1 && (
        <div className="row small">
          <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>
            新しい方へ
          </button>
          <span>
            {page + 1} / {pages}
          </span>
          <button type="button" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
            古い方へ
          </button>
        </div>
      )}
    </Sheet>
  );
}

export function WorkspacesPanel({ onClose, onCreate }: { onClose(): void; onCreate(): void }) {
  const repo = useRepo();
  const notify = useNotify();
  const { world, jumpTo } = useOcean();
  const settings = useSettings();
  const removed = useLiveQuery(() => repo.db.workspaces.filter((w) => !!w.deletedAt).toArray(), [repo]);
  const list = [...world.workspaces.values()].sort((a, b) => ((a.lastOpenedAt ?? '') < (b.lastOpenedAt ?? '') ? 1 : -1));
  const go = (id: string) => {
    jumpTo(`workspace:${id}`);
    onClose();
  };
  return (
    <Sheet title="作業場" onClose={onClose}>
      <p className="muted small">作業場はこの空間の中の場所です。選ぶとそこへ移動します。</p>
      {settings.lastWorkspaceId && world.workspaces.has(settings.lastWorkspaceId) && (
        <button type="button" onClick={() => go(settings.lastWorkspaceId!)}>
          前回の作業場へ：{world.workspaces.get(settings.lastWorkspaceId)!.name}
        </button>
      )}
      <ul className="plain">
        {list.map((w) => (
          <li key={w.id} className="row">
            <button type="button" className="link" onClick={() => go(w.id)}>
              {w.name}
            </button>
            <span className="muted small">{[...world.cards.values()].filter((c) => c.workspaceId === w.id).length}枚</span>
            <button
              type="button"
              className="link small"
              onClick={() =>
                window.confirm(`作業場「${w.name}」を閉じますか？置いた参照は消えますが、元の記憶はそのまま残ります。あとで戻せます。`) &&
                void repo.put('workspace', { ...w, deletedAt: new Date().toISOString() }).then(() => notify('作業場を閉じました（下の一覧から戻せます）'))
              }
            >
              閉じる
            </button>
          </li>
        ))}
      </ul>
      <button type="button" onClick={onCreate}>
        今の場所に作業場を作る
      </button>
      {!!removed?.length && (
        <details>
          <summary className="small">閉じた作業場（{removed.length}）</summary>
          <ul className="plain">
            {removed.map((w) => (
              <li key={w.id} className="row small">
                {w.name}
                <button type="button" className="link" onClick={() => void repo.put('workspace', { ...w, deletedAt: null })}>
                  戻す
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Sheet>
  );
}

export interface SavedView {
  name: string;
  cam: Camera;
}

/** Named viewpoints the user can jump back to (FIND-04). */
export function ViewsPanel({ onClose, current, onGo }: { onClose(): void; current(): Camera; onGo(cam: Camera): void }) {
  const repo = useRepo();
  const views = useLiveQuery(() => repo.getMeta<SavedView[]>('savedViews'), [repo]) ?? [];
  const [name, setName] = useState('');
  const save = async () => {
    if (!name.trim()) return;
    await repo.setMeta('savedViews', [...views, { name: name.trim(), cam: current() }]);
    setName('');
  };
  return (
    <Sheet title="保存した視点" onClose={onClose}>
      <ul className="plain">
        {views.map((v, i) => (
          <li key={i} className="row">
            <button
              type="button"
              className="link"
              onClick={() => {
                onGo(v.cam);
                onClose();
              }}
            >
              {v.name}
            </button>
            <button type="button" className="link small" onClick={() => void repo.setMeta('savedViews', views.filter((_, j) => j !== i))}>
              削除
            </button>
          </li>
        ))}
        {!views.length && <li className="muted small">まだありません。</li>}
      </ul>
      <div className="row">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="今の視点に名前を付ける" onKeyDown={(e) => !e.nativeEvent.isComposing && e.key === 'Enter' && void save()} />
        <button type="button" onClick={() => void save()}>
          保存
        </button>
      </div>
    </Sheet>
  );
}

export function SettingsPanel({ onClose }: { onClose(): void }) {
  return (
    <Sheet title="設定" onClose={onClose} wide>
      <SettingsPage />
    </Sheet>
  );
}
