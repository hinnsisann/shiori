import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { SearchIndex, formatDate, noteTitle } from '@shiori/core';
import { DemoBadge, Snippet } from '../app/components';
import { useAttachments, useBookmarks, useCategories, useNotes } from '../app/context';

const index = new SearchIndex();

export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const query = params.get('q') ?? '';
  const notes = useNotes();
  const { byNote } = useAttachments();
  const categories = useCategories();
  const bookmarks = useBookmarks();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [bookmarkedOnly, setBookmarkedOnly] = useState(params.get('bookmarked') === '1');

  const { hits, ms } = useMemo(() => {
    const start = performance.now();
    const hits = notes ? index.search(notes, { attachmentsByNote: byNote, categories, bookmarked: new Set(bookmarks.keys()) }, query, { from, to, categoryId, bookmarkedOnly }) : [];
    return { hits, ms: performance.now() - start };
  }, [notes, byNote, categories, bookmarks, query, from, to, categoryId, bookmarkedOnly]);

  return (
    <div className="page search-page">
      <h1>検索</h1>
      <form className="search-form" role="search" onSubmit={(e) => e.preventDefault()}>
        <input type="search" value={query} onChange={(e) => setParams({ q: e.target.value }, { replace: true })} placeholder="語をスペースで区切るとすべてを含むメモ" aria-label="検索語" autoFocus />
        <div className="row filters">
          <label>
            作成日 <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="開始日" />
          </label>
          〜
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="終了日" />
          <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} aria-label="カテゴリ">
            <option value="">すべてのカテゴリ</option>
            {[...categories.values()].map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <label className="check">
            <input type="checkbox" checked={bookmarkedOnly} onChange={(e) => setBookmarkedOnly(e.target.checked)} /> 栞のみ
          </label>
        </div>
      </form>
      <p className="muted small" aria-live="polite">
        {hits.length >= 300 ? '300件以上' : `${hits.length}件`}（{ms.toFixed(0)} ms）
      </p>
      <ol className="results">
        {hits.map(({ note, snippet }) => (
          <li key={note.id}>
            <Link to={`/note/${note.id}`}>
              <strong>{noteTitle(note, byNote.get(note.id))}</strong> <DemoBadge note={note} />
            </Link>
            <span className="muted small"> {formatDate(note.createdAt)}</span>
            {snippet && (
              <p className="small">
                <Snippet {...snippet} />
              </p>
            )}
          </li>
        ))}
      </ol>
      {notes && !hits.length && <p className="muted">該当するメモはありません。語を減らすか、絞り込みを外してください。</p>}
    </div>
  );
}
