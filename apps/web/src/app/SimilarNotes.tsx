import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { noteTitle, similarNotes } from '@shiori/core';
import type { Note } from '@shiori/core';
import { useAttachments, useNotes } from './context';

/**
 * Right after writing, the past notes that share its wording, so a link is made while the thought
 * is fresh. Only an overlap of words, labelled as such (not AI); nothing is linked until the person
 * presses 「つなげる」, and 「関係ない」 only hides the suggestion.
 */
export function SimilarNotes({ note, onConnect, onOpen, onClose }: { note: Note; onConnect(id: string): void; onOpen(id: string): void; onClose(): void }) {
  const notes = useNotes();
  const { byNote } = useAttachments();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [linked, setLinked] = useState<ReadonlySet<string>>(new Set());
  // Worked out once from the notes as they were when it was saved, so the list does not shift while it is read.
  const ready = !!notes;
  const found = useMemo(
    () => (notes ? similarNotes(note.body, notes.filter((n) => n.id !== note.id)) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [note.id, ready],
  );
  const shown = found.filter((f) => !hidden.has(f.note.id));
  if (!shown.length) return null;
  return (
    <section className="similar" aria-label="言葉が重なる記憶">
      <header>
        <h3>「{noteTitle(note, byNote.get(note.id)).slice(0, 20)}」と言葉が重なる記憶</h3>
        <button type="button" className="icon-button" onClick={onClose} aria-label="候補を閉じる" title="候補を閉じる">
          <X size={16} />
        </button>
      </header>
      <ul className="plain">
        {shown.map(({ note: n, score }) => (
          <li key={n.id}>
            <button type="button" className="link similar-title" onClick={() => onOpen(n.id)}>
              {noteTitle(n, byNote.get(n.id))}
            </button>
            <span className="muted small">重なり {Math.round(score * 100)}%</span>
            {linked.has(n.id) ? (
              <span className="small">つなげました</span>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onConnect(n.id);
                    setLinked(new Set([...linked, n.id]));
                  }}
                >
                  つなげる
                </button>
                <button type="button" onClick={() => setHidden(new Set([...hidden, n.id]))}>
                  関係ない
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
