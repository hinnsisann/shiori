import { Trash2, X } from 'lucide-react';
import { noteTitle } from '@shiori/core';
import type { Workspace } from '@shiori/core';
import { useRepo } from '../app/context';
import { useOcean } from './actions';

/** The workspace label opened in place: rename it, see what it holds, or delete it. */
export function FocusWorkspace({ workspace, onClose }: { workspace: Workspace; onClose(): void }) {
  const repo = useRepo();
  const { world, jumpTo, deleteWorkspace } = useOcean();
  const cards = [...world.cards.values()].filter((c) => c.workspaceId === workspace.id);
  const refs = cards.filter((c) => c.kind === 'note' && c.refId && world.notes.has(c.refId));

  return (
    <div className="focus" role="dialog" aria-label={`作業場 ${workspace.name}`}>
      <header className="focus-head">
        <span className="focus-date">作業場</span>
        <span className="focus-tools">
          <button type="button" className="icon-button" onClick={onClose} aria-label="閉じる（Esc）" title="閉じる（Esc）">
            <X size={18} />
          </button>
        </span>
      </header>
      <input
        className="focus-title"
        key={workspace.rev}
        defaultValue={workspace.name}
        aria-label="作業場の名前"
        onBlur={(e) => {
          const name = e.target.value.trim();
          if (name && name !== workspace.name) void repo.put('workspace', { ...workspace, name });
        }}
      />
      <section className="focus-section">
        <h3>置いてある参照（{refs.length}）</h3>
        {!refs.length && <p className="muted small">まだ何も置かれていません。記憶を選んで「作業場に置く」から追加できます。</p>}
        <ul className="plain">
          {refs.map((c) => {
            const note = world.notes.get(c.refId!)!;
            return (
              <li key={c.id}>
                <button type="button" className="link" onClick={() => jumpTo(`memory:${note.id}`)}>
                  {noteTitle(note, world.attachments.get(note.id))}
                </button>
              </li>
            );
          })}
        </ul>
        {cards.length > refs.length && <p className="muted small">ほかに自由記述などのカードが{cards.length - refs.length}枚あります。</p>}
      </section>
      <section className="focus-section">
        <button type="button" className="danger" onClick={() => void deleteWorkspace(workspace.id)}>
          <Trash2 size={14} /> 作業場を削除
        </button>
        <p className="muted small">ゴミ箱へ移します（Ctrl+Z、または設定のゴミ箱から戻せます）。元の記憶は消えません。</p>
      </section>
    </div>
  );
}
