import { useId, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { formatDate, noteTitle } from '@shiori/core';
import type { Category, Note } from '@shiori/core';
import { describeStorageError, draftEntity, type Repo } from '@shiori/storage';
import { useCategories, useNotify, useRepo } from '../app/context';
import { useOcean } from './actions';
import { Sheet } from './Overlays';

/*
 * Groups are the person's own sets of notes that belong together. They are stored as the
 * note's categoryIds (the Category record is the group's name), and only collect: no note
 * moves, no colour is added, and taking a note out or undoing a group leaves the note as it was.
 */

const byName = (a: Category, b: Category) => a.name.localeCompare(b.name, 'ja');

async function addToGroup(repo: Repo, notes: Note[], group: Category) {
  for (const n of notes) if (!n.categoryIds.includes(group.id)) await repo.updateNote(n.id, { categoryIds: [...n.categoryIds, group.id] });
}

/** A name typed or picked from the existing groups; a new name makes a new group. */
export function GroupInput({ notes, onDone }: { notes: Note[]; onDone?(): void }) {
  const repo = useRepo();
  const notify = useNotify();
  const groups = useCategories();
  const listId = useId();
  const [name, setName] = useState('');
  const submit = async () => {
    const wanted = name.trim();
    if (!wanted) return;
    try {
      let group = [...groups.values()].find((g) => g.name === wanted);
      if (!group) {
        group = draftEntity<Category>({ name: wanted, color: '' });
        await repo.put('category', group);
      }
      await addToGroup(repo, notes, group);
      notify(`グループ「${wanted}」に${notes.length}件を入れました`);
      setName('');
      onDone?.();
    } catch (error) {
      notify(describeStorageError(error), 'error');
    }
  };
  return (
    <form
      className="group-input"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <input value={name} onChange={(e) => setName(e.target.value)} list={listId} placeholder="グループ名（選ぶか新しく書く）" aria-label="グループ名" autoFocus />
      <datalist id={listId}>
        {[...groups.values()].sort(byName).map((g) => (
          <option key={g.id} value={g.name} />
        ))}
      </datalist>
      <button type="submit" disabled={!name.trim()}>
        入れる
      </button>
    </form>
  );
}

/** The groups a note is in, each one press away from being shown together or left. */
export function NoteGroups({ note }: { note: Note }) {
  const repo = useRepo();
  const { showGroup } = useOcean();
  const groups = useCategories();
  const [adding, setAdding] = useState(false);
  const mine = note.categoryIds.map((id) => groups.get(id)).filter((g): g is Category => !!g);
  return (
    <div className="note-groups">
      <span className="note-groups-label">グループ</span>
      {mine.map((g) => (
        <span key={g.id} className="group-chip">
          <button type="button" className="link" onClick={() => showGroup(g.id)} title="このグループを空間でまとめて見る">
            {g.name}
          </button>
          <button type="button" className="icon-button" aria-label={`「${g.name}」から外す`} onClick={() => void repo.updateNote(note.id, { categoryIds: note.categoryIds.filter((id) => id !== g.id) })}>
            <X size={14} />
          </button>
        </span>
      ))}
      {!adding && (
        <button type="button" className="link" onClick={() => setAdding(true)}>
          ＋ グループに入れる
        </button>
      )}
      {adding && <GroupInput notes={[note]} onDone={() => setAdding(false)} />}
    </div>
  );
}

/** Every group with its notes; 「空間で見る」 selects them all and frames them, without moving any. */
export function GroupsPanel({ onClose }: { onClose(): void }) {
  const repo = useRepo();
  const notify = useNotify();
  const groups = useCategories();
  const { world, jumpTo, showGroup } = useOcean();
  const members = useMemo(() => {
    const map = new Map<string, Note[]>();
    for (const n of world.notes.values()) for (const id of n.categoryIds) map.set(id, [...(map.get(id) ?? []), n]);
    return map;
  }, [world.notes]);
  const list = [...groups.values()].sort(byName);

  const undo = async (group: Category) => {
    // Notes keep the id of a removed group; it is ignored everywhere, and bringing the group back restores it whole.
    await repo.write([{ type: 'category', id: group.id, remove: true }]);
    notify(`グループ「${group.name}」を解きました（記憶はそのまま残ります）`, 'info', { label: '元に戻す', run: () => repo.put('category', group) });
  };

  return (
    <Sheet title="グループ" onClose={onClose}>
      {!list.length && <p className="muted">まだグループはありません。記憶を開いて「＋ グループに入れる」か、複数を選んで「グループにまとめる」で作れます。</p>}
      <ul className="plain group-list">
        {list.map((g) => {
          const notes = members.get(g.id) ?? [];
          return (
            <li key={g.id}>
              <details>
                <summary>
                  <span className="group-name">{g.name}</span>
                  <span className="muted">{notes.length}件</span>
                </summary>
                <div className="row">
                  <button type="button" className="primary" disabled={!notes.length} onClick={() => (showGroup(g.id), onClose())}>
                    空間でまとめて見る
                  </button>
                  <input defaultValue={g.name} aria-label="グループ名を変える" onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== g.name && void repo.put('category', { ...g, name: e.target.value.trim() })} />
                  <button type="button" onClick={() => void undo(g)}>
                    グループを解く
                  </button>
                </div>
                <ol className="plain catalog">
                  {notes.map((n) => (
                    <li key={n.id}>
                      <button
                        type="button"
                        onClick={() => {
                          jumpTo(`memory:${n.id}`);
                          onClose();
                        }}
                      >
                        <span className="muted small">{formatDate(n.createdAt, false)}</span> {noteTitle(n, world.attachments.get(n.id))}
                      </button>
                    </li>
                  ))}
                </ol>
              </details>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
