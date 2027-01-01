import { useEffect, useRef } from 'react';
import type { Repo } from '@shiori/storage';
import { FileChips } from './components';
import { NoticeProvider, RepoProvider } from './context';
import { closeWrite, showWrite } from './desktop';
import { useDraft } from './useDraft';

/** The small window of the PC app: write, Ctrl+Enter, and back to what was being done. */
export function WriteWindow({ repo }: { repo: Repo }) {
  return (
    <RepoProvider repo={repo}>
      <NoticeProvider>
        <Field />
      </NoticeProvider>
    </RepoProvider>
  );
}

function Field() {
  const draft = useDraft('write');
  const field = useRef<HTMLTextAreaElement>(null);

  // The page stays while the window is hidden, so it is focused each time the window comes back.
  useEffect(() => {
    const focus = () => field.current?.focus();
    window.addEventListener('focus', focus);
    if (draft.loaded) {
      focus();
      void showWrite();
    }
    return () => window.removeEventListener('focus', focus);
  }, [draft.loaded]);

  const save = async () => {
    if (await draft.save()) await closeWrite();
  };

  return (
    <div className="write-window">
      <textarea
        ref={field}
        className="composer-field"
        value={draft.content}
        placeholder="今、考えていること。"
        aria-label="新しい記憶"
        onChange={(e) => draft.setContent(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void save();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            void closeWrite();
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
        <span className="muted small">Escで閉じても、書きかけは残ります</span>
        <button type="button" className="primary" disabled={draft.saving || (!draft.content.trim() && !draft.files.length)} onClick={() => void save()} title="Ctrl+Enter">
          残す（Ctrl+Enter）
        </button>
      </div>
    </div>
  );
}
