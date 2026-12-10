import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNotify, useRepo } from './context';
import { addNotesToWorkspace, createWorkspace } from './workspaceOps';

/** "作業場に追加": choose an existing board or start a new one from these notes. */
export function WorkspaceAdder({ noteIds, onDone }: { noteIds: string[]; onDone?(): void }) {
  const repo = useRepo();
  const notify = useNotify();
  const navigate = useNavigate();
  const boards = useLiveQuery(() => repo.db.workspaces.filter((w) => !w.deletedAt).toArray(), [repo]);
  const [target, setTarget] = useState('new');
  const [name, setName] = useState('');

  const add = async () => {
    const id = target === 'new' ? (await createWorkspace(repo, name)).id : target;
    const added = await addNotesToWorkspace(repo, id, noteIds);
    notify(added ? `作業場に${added}件追加しました` : 'すでに作業場にあります');
    onDone?.();
    navigate(`/workspaces/${id}`);
  };

  return (
    <div className="adder">
      <label className="field">
        <span className="field-label">追加先</span>
        <select value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="new">新しい作業場</option>
          {(boards ?? []).map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      {target === 'new' && (
        <label className="field">
          <span className="field-label">名前</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="無題の作業場" />
        </label>
      )}
      <button type="button" className="primary" onClick={() => void add()} disabled={!noteIds.length}>
        {noteIds.length}件を追加して開く
      </button>
    </div>
  );
}
