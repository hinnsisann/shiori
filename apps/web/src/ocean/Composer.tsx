import { useEffect, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { Note } from '@shiori/core';
import { FileChips } from '../app/components';
import { useDraft } from '../app/useDraft';
import { SimilarNotes } from '../app/SimilarNotes';
import { useOcean } from './actions';

/**
 * NOTE-01 / Rev.2.1 05.1, 06: a borderless field lying in the space. No title,
 * category, format or place is asked for. Ctrl+Enter or 「残す」 stores it; the
 * text is only cleared after the save succeeded, the draft survives a reload
 * meanwhile, and the field stays for the next thought.
 */
export function Composer({ onSaved, onClose, onLoaded, autoFocus = true }: { onSaved(note: Note): void; onClose(): void; onLoaded?(): void; autoFocus?: boolean }) {
  const draft = useDraft();
  const field = useRef<HTMLTextAreaElement>(null);
  const { connect, jumpTo } = useOcean();
  const [saved, setSaved] = useState<Note | null>(null);

  useEffect(() => {
    if (autoFocus && draft.loaded) field.current?.focus({ preventScroll: true });
  }, [autoFocus, draft.loaded]);
  useEffect(() => {
    if (draft.loaded) onLoaded?.();
  }, [draft.loaded, onLoaded]);

  const save = async () => {
    const note = await draft.save();
    if (!note) return;
    onSaved(note);
    setSaved(note);
  };

  return (
    <div
      className="composer"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        void draft.addFiles(e.dataTransfer.files);
      }}
    >
      <textarea
        ref={field}
        className="composer-field"
        value={draft.content}
        placeholder="今、考えていること。"
        aria-label="新しい記憶"
        rows={3}
        onChange={(e) => draft.setContent(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void save();
          } else if (e.key === 'Escape') {
            // The draft is kept; closing only hides the field.
            e.preventDefault();
            onClose();
          }
        }}
        onPaste={(e) => {
          if (e.clipboardData.files.length) {
            e.preventDefault();
            void draft.addFiles(e.clipboardData.files);
          }
        }}
      />
      <FileChips files={draft.files} onRemove={draft.removeFile} />
      <div className="composer-bar">
        <label className="icon-button" title="添付（画像・音声・PDFなど）" aria-label="添付">
          <Plus size={18} />
          <input type="file" multiple hidden onChange={(e) => void draft.addFiles(Array.from(e.target.files ?? [])).finally(() => (e.target.value = ''))} />
        </label>
        <span className="muted small">{draft.content || draft.files.length ? '下書きは自動で残ります' : ''}</span>
        <button type="button" className="primary" disabled={draft.saving || (!draft.content.trim() && !draft.files.length)} onClick={() => void save()} title="Ctrl+Enter">
          残す
        </button>
        <button type="button" className="icon-button" onClick={onClose} aria-label="閉じる（下書きは残ります）" title="閉じる（下書きは残ります）">
          <X size={16} />
        </button>
      </div>
      {saved && <SimilarNotes key={saved.id} note={saved} onConnect={(id) => void connect(saved.id, id)} onOpen={(id) => jumpTo(`memory:${id}`)} onClose={() => setSaved(null)} />}
    </div>
  );
}
