import { useMemo, useState, type ReactNode } from 'react';
import { Download, FileText, X } from 'lucide-react';
import { SearchIndex, formatBytes, formatDate, noteTitle, splitUrls } from '@shiori/core';
import type { Attachment, DraftFile, Note } from '@shiori/core';
import { useAttachments, useBlobUrl, useBookmarks, useCategories, useNotes, useRepo } from './context';
import { downloadBlob, previewKind } from './files';

export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <path d="M22 10h20v42l-10-8-10 8z" fill="none" stroke="currentColor" strokeWidth="4" strokeLinejoin="round" />
      <path d="M27 22h10" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
    </svg>
  );
}

/** Plain text with http(s) links. Never renders stored text as HTML. */
export function RichText({ text, className = 'body-text' }: { text: string; className?: string }) {
  return (
    <div className={className}>
      {splitUrls(text).map((part, i) =>
        part.kind === 'url' ? (
          <a key={i} href={part.text} target="_blank" rel="noopener noreferrer nofollow">
            {part.text}
          </a>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </div>
  );
}

export function DemoBadge({ note }: { note: Note }) {
  return note.demo ? <span className="badge">デモ</span> : null;
}

export function AttachmentView({ attachment, compact = false }: { attachment: Pick<Attachment, 'name' | 'mime' | 'size' | 'sha256'>; compact?: boolean }) {
  const repo = useRepo();
  const kind = previewKind(attachment.mime);
  const url = useBlobUrl(kind ? attachment.sha256 : undefined);
  const download = async () => {
    const blob = await repo.getBlob(attachment.sha256);
    if (blob) downloadBlob(blob, attachment.name);
  };
  let preview: ReactNode = null;
  if (url && kind === 'image') preview = <img src={url} alt={attachment.name} loading="lazy" />;
  if (url && kind === 'video' && !compact) preview = <video src={url} controls playsInline preload="metadata" />;
  if (url && kind === 'audio') preview = <audio src={url} controls preload="metadata" />;
  if (url && kind === 'pdf' && !compact) preview = <iframe src={url} title={attachment.name} sandbox="" />;
  return (
    <figure className={`attachment ${compact ? 'compact' : ''}`}>
      {preview}
      <figcaption>
        {!preview && <FileText size={16} aria-hidden="true" />}
        <span className="attachment-name">{attachment.name}</span>
        <span className="muted">{formatBytes(attachment.size)}</span>
        <button type="button" className="icon-button" onClick={download} title="元のファイルを保存" aria-label={`${attachment.name}を保存`}>
          <Download size={16} />
        </button>
      </figcaption>
    </figure>
  );
}

export function FileChips({ files, onRemove }: { files: DraftFile[]; onRemove(id: string): void }) {
  if (!files.length) return null;
  return (
    <ul className="file-chips">
      {files.map((f) => (
        <li key={f.id}>
          <span>{f.name}</span>
          <span className="muted">{formatBytes(f.size)}</span>
          <button type="button" className="icon-button" onClick={() => onRemove(f.id)} aria-label={`${f.name}を外す`}>
            <X size={14} />
          </button>
        </li>
      ))}
    </ul>
  );
}

export function Snippet({ before, match, after }: { before: string; match: string; after: string }) {
  return (
    <span className="snippet">
      {before}
      <mark>{match}</mark>
      {after}
    </span>
  );
}

/** Keyboard-friendly note chooser used by connect / add-to-board / concept sources. */
export function NotePicker({ onPick, exclude = [], label = 'メモを検索して選ぶ' }: { onPick(note: Note): void; exclude?: string[]; label?: string }) {
  const notes = useNotes();
  const { byNote } = useAttachments();
  const categories = useCategories();
  const bookmarks = useBookmarks();
  const [query, setQuery] = useState('');
  const index = useMemo(() => new SearchIndex(), []);
  const hits = useMemo(() => {
    if (!notes) return [];
    const skip = new Set(exclude);
    const bookmarked = new Set(bookmarks.keys());
    return index
      .search(notes, { attachmentsByNote: byNote, categories, bookmarked }, query, {}, 30)
      .filter((h) => !skip.has(h.note.id))
      .slice(0, 12);
  }, [notes, byNote, categories, bookmarks, query, exclude, index]);
  return (
    <div className="picker">
      <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={label} aria-label={label} autoFocus />
      <ul>
        {hits.map(({ note, snippet }) => (
          <li key={note.id}>
            <button type="button" onClick={() => onPick(note)}>
              <span className="picker-title">{noteTitle(note, byNote.get(note.id))}</span>
              <span className="muted small">{formatDate(note.createdAt, false)}</span>
              {snippet && <Snippet {...snippet} />}
            </button>
          </li>
        ))}
        {!hits.length && <li className="muted small">該当するメモがありません</li>}
      </ul>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="muted small">{hint}</span>}
    </label>
  );
}
