import { useState } from 'react';
import { Bookmark as BookmarkIcon, BookmarkCheck } from 'lucide-react';
import { BOOKMARK_COLORS, bookmarkColor, formatDate, noteSummary, noteTitle } from '@shiori/core';
import type { BookmarkColor, Note } from '@shiori/core';
import { describeStorageError } from '@shiori/storage';
import { useNotify, useRepo } from '../app/context';
import { useOcean } from './actions';
import { Sheet } from './Overlays';

/** One press puts a 栞 in; the colours then appear beside it, and it is taken out from there. */
export function MarkButton({ note, onRevisit }: { note: Note; onRevisit(): void }) {
  const repo = useRepo();
  const notify = useNotify();
  const { world } = useOcean();
  const [open, setOpen] = useState(false);
  const bookmark = world.bookmarks.get(note.id);
  const color = bookmark && bookmarkColor(bookmark);
  const run = (change: Promise<void>) => void change.catch((e) => notify(describeStorageError(e), 'error'));
  return (
    <span className="menu-anchor">
      <button
        type="button"
        className="icon-button"
        style={color && { color: color[2] }}
        onClick={() => {
          if (!bookmark) run(repo.toggleBookmark('note', note.id));
          setOpen(!bookmark || !open);
        }}
        aria-pressed={!!bookmark}
        aria-expanded={open}
        aria-label={color ? `栞（${color[1]}）の色を選ぶ・外す` : '栞を挟む'}
        title={color ? `栞（${color[1]}）の色を選ぶ・外す` : '栞を挟む'}
      >
        {bookmark ? <BookmarkCheck size={18} /> : <BookmarkIcon size={18} />}
      </button>
      {open && bookmark && (
        <div className="menu mark-menu" onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setOpen(false))}>
          <span className="menu-row" role="group" aria-label="栞の色">
            {BOOKMARK_COLORS.map(([key, name, css]) => (
              <button key={key} type="button" className={`mark-color${color![0] === key ? ' chosen' : ''}`} aria-pressed={color![0] === key} onClick={() => run(repo.setBookmarkColor(note.id, key))}>
                <i style={{ background: css }} aria-hidden="true" />
                {name}
              </button>
            ))}
          </span>
          <button type="button" onClick={() => (setOpen(false), onRevisit())}>
            再会日を決める
          </button>
          <button type="button" onClick={() => (setOpen(false), run(repo.toggleBookmark('note', note.id)))}>
            栞を外す
          </button>
        </div>
      )}
    </span>
  );
}

/** Every note with a 栞, the latest first, to go back to where it lies. */
export function BookmarksPanel({ onClose }: { onClose(): void }) {
  const { world, jumpTo } = useOcean();
  const [only, setOnly] = useState<BookmarkColor | null>(null);
  const all = [...world.bookmarks.values()]
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .flatMap((b) => {
      const note = world.notes.get(b.targetId);
      return note ? [{ note, color: bookmarkColor(b), revisitAt: b.revisitAt }] : [];
    });
  const used = BOOKMARK_COLORS.filter(([key]) => all.some((m) => m.color[0] === key));
  // The colour being looked at may lose its last 栞 while the list is open.
  const shown = only && used.some(([key]) => key === only) ? all.filter((m) => m.color[0] === only) : all;
  return (
    <Sheet title={`栞（${all.length}）`} onClose={onClose}>
      {!all.length && <p className="muted">まだ栞はありません。記憶を開いて、上の栞のしるしを押すと挟めます。</p>}
      {used.length > 1 && (
        <div className="row" role="group" aria-label="色で絞る">
          <button type="button" className={`mark-color${shown === all ? ' chosen' : ''}`} aria-pressed={shown === all} onClick={() => setOnly(null)}>
            すべて
          </button>
          {used.map(([key, name, css]) => (
            <button key={key} type="button" className={`mark-color${shown !== all && only === key ? ' chosen' : ''}`} aria-pressed={shown !== all && only === key} onClick={() => setOnly(key)}>
              <i style={{ background: css }} aria-hidden="true" />
              {name}（{all.filter((m) => m.color[0] === key).length}）
            </button>
          ))}
        </div>
      )}
      <ul className="plain results mark-list">
        {shown.map(({ note, color, revisitAt }) => (
          <li key={note.id} style={{ borderLeftColor: color[2] }}>
            <button
              type="button"
              onClick={() => {
                jumpTo(`memory:${note.id}`);
                onClose();
              }}
            >
              <span className="result-title">{noteTitle(note, world.attachments.get(note.id))}</span>
              <span className="result-snippet">{noteSummary(note, world.attachments.get(note.id))}</span>
              <span className="muted small">
                {color[1]}・{formatDate(note.createdAt, false)}
                {revisitAt ? `・再会日 ${formatDate(revisitAt, false)}` : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
