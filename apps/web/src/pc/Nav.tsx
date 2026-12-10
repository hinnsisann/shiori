import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router';
import { Lightbulb, Network, Search, Settings, SquareDashedMousePointer, X } from 'lucide-react';
import { SearchIndex, noteSummary, noteTitle } from '@shiori/core';
import { STATUS_LABEL } from '@shiori/sync';
import { Logo, Snippet } from '../app/components';
import { useAttachments, useBookmarks, useCategories, useNotes, useSettings } from '../app/context';
import { useSyncView } from '../app/syncManager';

function NavItem({ to, label, children, onClick }: { to: string; label: string; children: ReactNode; onClick?: (e: React.MouseEvent) => void }) {
  return (
    <NavLink to={to} className="nav-item" aria-label={label} data-tip={label} onClick={onClick} end={to === '/'}>
      {children}
    </NavLink>
  );
}

/**
 * The magnifier slides open into a field on hover, click or Tab. It stays open
 * while it has focus or text, and Esc closes it and returns focus.
 */
function NavSearch() {
  const navigate = useNavigate();
  const notes = useNotes();
  const { byNote } = useAttachments();
  const categories = useCategories();
  const bookmarks = useBookmarks();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const index = useMemo(() => new SearchIndex(), []);
  const hits = useMemo(() => {
    if (!notes || !query.trim()) return [];
    return index.search(notes, { attachmentsByNote: byNote, categories, bookmarked: new Set(bookmarks.keys()) }, query, {}, 8);
  }, [notes, byNote, categories, bookmarks, query, index]);

  const show = () => {
    if (!open) returnFocus.current = document.activeElement as HTMLElement | null;
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    setQuery('');
    returnFocus.current?.focus?.();
  };
  useEffect(() => {
    const focus = () => {
      show();
      input.current?.focus();
    };
    window.addEventListener('shiori:search', focus);
    return () => window.removeEventListener('shiori:search', focus);
  });
  const go = (path: string) => {
    setOpen(false);
    setQuery('');
    navigate(path);
  };

  return (
    <div
      className={`nav-search ${open ? 'open' : ''}`}
      onMouseEnter={show}
      onMouseLeave={() => document.activeElement !== input.current && !query && setOpen(false)}
    >
      <button
        type="button"
        className="nav-item"
        aria-label="検索（Ctrl+K）"
        data-tip="検索（Ctrl+K）"
        onClick={() => {
          show();
          input.current?.focus();
        }}
        onFocus={show}
      >
        <Search size={20} strokeWidth={1.7} />
      </button>
      <div className="nav-search-box" role="search">
        <input
          ref={input}
          type="search"
          value={query}
          placeholder="記憶を探す"
          aria-label="メモを検索"
          tabIndex={open ? 0 : -1}
          onFocus={show}
          onBlur={() => !query && setOpen(false)}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(-1);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              close();
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, hits.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, -1));
            } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (hits[active]) go(`/?note=${hits[active].note.id}`);
              else go(`/search?q=${encodeURIComponent(query)}`);
            }
          }}
        />
        {open && (
          <button type="button" className="icon-button nav-search-close" onMouseDown={(e) => e.preventDefault()} onClick={close} aria-label="検索を閉じる（Esc）" title="閉じる（Esc）">
            <X size={16} />
          </button>
        )}
        {open && !hits.length && (
          <p className="nav-search-results nav-search-note muted small" role="status">
            {query.trim() ? '一致するメモはありません。語を減らすか、Enterで一覧を開いて期間の絞り込みを外してください。' : '本文・添付名から探します。空白区切りで複数語、Enterで一覧。'}
          </p>
        )}
        {!!hits.length && (
          <ul className="nav-search-results" role="listbox" aria-label="検索候補">
            {hits.map(({ note, snippet }, i) => (
              <li key={note.id} role="option" aria-selected={i === active}>
                <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => go(`/?note=${note.id}`)} className={i === active ? 'active' : ''}>
                  <strong>{noteTitle(note, byNote.get(note.id))}</strong>
                  {snippet ? <Snippet {...snippet} /> : <span className="small muted">{noteSummary(note, byNote.get(note.id))}</span>}
                </button>
              </li>
            ))}
            <li className="muted small hint">↑↓で選択・Enterで本棚の位置へ／選択なしのEnterで一覧／Esc</li>
          </ul>
        )}
      </div>
    </div>
  );
}

export function Nav() {
  const settings = useSettings();
  const navigate = useNavigate();
  const sync = useSyncView();
  const syncLabel = sync.status === 'preparing' ? '準備中' : STATUS_LABEL[sync.status];
  return (
    <nav className="nav" aria-label="メイン">
      <NavItem to="/" label="本棚（全期間の俯瞰）">
        <Logo />
      </NavItem>
      <span className="nav-sep" aria-hidden="true" />
      <NavSearch />
      <NavItem
        to="/workspaces"
        label="作業場"
        onClick={(e) => {
          // Entering the tab returns to the last board (WORK-01); the board falls back to the list if it is gone.
          if (settings.lastWorkspaceId) {
            e.preventDefault();
            navigate(`/workspaces/${settings.lastWorkspaceId}`);
          }
        }}
      >
        <SquareDashedMousePointer size={20} strokeWidth={1.7} />
      </NavItem>
      <NavItem to="/synapse" label="シナプス">
        <Network size={20} strokeWidth={1.7} />
      </NavItem>
      <NavItem to="/concepts" label="構想">
        <Lightbulb size={20} strokeWidth={1.7} />
      </NavItem>
      <div className="nav-bottom">
        <NavItem to="/settings" label={`設定・同期（${syncLabel}）`}>
          <span className="nav-settings">
            <Settings size={20} strokeWidth={1.7} />
            <span className={`sync-dot sync-${sync.status}`} aria-hidden="true" />
          </span>
        </NavItem>
      </div>
    </nav>
  );
}
