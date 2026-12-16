import { useId, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { formatDate, noteTitle } from '@shiori/core';
import type { Category, Note } from '@shiori/core';
import { useCategories, useNotify, useRepo } from '../app/context';
import { useOcean } from './actions';
import { Sheet } from './Overlays';

/*
 * Groups are the person's own sets of notes that belong together, stored as the note's
 * categoryIds (the Category record is the group's name). In the space a group is a table its
 * notes lie on; taking a note out or undoing a group leaves the note itself as it was.
 */

const byName = (a: Category, b: Category) => a.name.localeCompare(b.name, 'ja');

/** A name typed or picked from the existing groups; a new name makes a new group. */
export function GroupInput({ noteIds, onDone }: { noteIds: string[]; onDone?(): void }) {
  const { groupNotes } = useOcean();
  const groups = useCategories();
  const listId = useId();
  const [name, setName] = useState('');
  const submit = async () => {
    const wanted = name.trim();
    if (!wanted) return;
    await groupNotes(noteIds, wanted);
    setName('');
    onDone?.();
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
  const { showGroup, leaveGroup } = useOcean();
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
          <button type="button" className="icon-button" aria-label={`「${g.name}」から外す`} onClick={() => void leaveGroup(note.id, g.id)}>
            <X size={14} />
          </button>
        </span>
      ))}
      {!adding && (
        <button type="button" className="link" onClick={() => setAdding(true)}>
          ＋ グループに入れる
        </button>
      )}
      {adding && <GroupInput noteIds={[note.id]} onDone={() => setAdding(false)} />}
    </div>
  );
}

/** Every group with its notes and what can be done with its table. */
export function GroupsPanel({ onClose }: { onClose(): void }) {
  const repo = useRepo();
  const notify = useNotify();
  const groups = useCategories();
  const { world, jumpTo, showGroup, layTable } = useOcean();
  const members = useMemo(() => {
    const map = new Map<string, Note[]>();
    for (const n of world.notes.values()) for (const id of n.categoryIds) map.set(id, [...(map.get(id) ?? []), n]);
    return map;
  }, [world.notes]);
  const list = [...groups.values()].sort(byName);
  const placed = new Set([...world.tables.values()].flat().map((p) => p.targetId));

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
          const on = world.tables.get(g.id)?.length ?? 0;
          const loose = notes.filter((n) => !placed.has(n.id)).length;
          const elsewhere = notes.length - on - loose;
          return (
            <li key={g.id}>
              <details>
                <summary>
                  <span className="group-name">{g.name}</span>
                  <span className="muted">{notes.length}件</span>
                </summary>
                <div className="row">
                  <button type="button" className="primary" disabled={!notes.length} onClick={() => (showGroup(g.id), onClose())}>
                    {on ? 'テーブルを見る' : '空間で見る'}
                  </button>
                  {!!loose && (
                    <button type="button" onClick={() => (void layTable(g.id), onClose())} title="付箋をこのグループのテーブルの上へ移します（Ctrl+Zで戻せます）">
                      {on ? `残り${loose}件もテーブルへ` : 'テーブルにまとめる'}
                    </button>
                  )}
                  {on > 1 && (
                    <button type="button" onClick={() => (void layTable(g.id, true), onClose())}>
                      並べ直す
                    </button>
                  )}
                  <input defaultValue={g.name} aria-label="グループ名を変える" onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== g.name && void repo.put('category', { ...g, name: e.target.value.trim() })} />
                  <button type="button" onClick={() => void undo(g)}>
                    グループを解く
                  </button>
                </div>
                {!!elsewhere && <p className="muted small">{elsewhere}件は、ほかのグループのテーブルの上にあります。</p>}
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
