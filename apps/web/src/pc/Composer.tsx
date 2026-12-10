import { useEffect, useRef, useState } from 'react';
import { Paperclip, X } from 'lucide-react';
import { FileChips } from '../app/components';
import { useDraft } from '../app/useDraft';

/** NOTE-01 on PC: a side drawer, not a modal, so the shelf stays visible. */
export function Composer({ open, onClose }: { open: boolean; onClose(): void }) {
  const draft = useDraft();
  const area = useRef<HTMLTextAreaElement>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (open) area.current?.focus();
  }, [open]);

  if (!open) return null;
  const save = async () => {
    if (await draft.save()) area.current?.focus();
  };

  return (
    <aside
      className={`composer ${dragging ? 'dragging' : ''}`}
      aria-label="新しいメモ"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        void draft.addFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <header className="composer-head">
        <h2>新しいメモ</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="閉じる（下書きは保持されます）" title="閉じる（下書きは保持されます）">
          <X size={18} />
        </button>
      </header>
      <textarea
        ref={area}
        className="composer-text"
        value={draft.content}
        onChange={(e) => draft.setContent(e.target.value)}
        placeholder="思いついたことをそのまま。タイトルや分類は不要です。"
        aria-label="メモの本文"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void save();
          }
          if (e.key === 'Escape') onClose();
        }}
      />
      <FileChips files={draft.files} onRemove={draft.removeFile} />
      <footer className="composer-foot">
        <label className="button" title="ファイルを添付（ドロップも可）">
          <Paperclip size={16} /> 添付
          <input type="file" multiple hidden onChange={(e) => void draft.addFiles(Array.from(e.target.files ?? [])).finally(() => (e.target.value = ''))} />
        </label>
        <span className="muted small">下書きは自動で保持 ・ Ctrl+Enterで保存</span>
        <button type="button" className="primary" disabled={draft.saving || (!draft.content.trim() && !draft.files.length)} onClick={() => void save()}>
          {draft.saving ? '保存中…' : '保存'}
        </button>
      </footer>
    </aside>
  );
}
