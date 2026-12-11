import { useMemo, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import { bigrams, jaccard, noteTitle } from '@shiori/core';
import type { Workspace } from '@shiori/core';
import { NotePicker } from '../app/components';
import { useNotify, useRepo, useSettings } from '../app/context';
import { useOcean } from './actions';

/** 07.7: at most this many notes are suggested when a workshop is open. */
const SUGGEST_MAX = 5;
const LEXICAL_MIN = 0.12;

/**
 * Rev.2.2 07: a workshop's panel. What lies in it, notes that may belong there, links kept
 * to this workshop, and the way on to a concept. Nothing here moves a note or saves on request:
 * every change is written as it is made (07.8).
 */
export function FocusWorkspace({ workspace, onClose }: { workspace: Workspace; onClose(): void }) {
  const repo = useRepo();
  const notify = useNotify();
  const settings = useSettings();
  const { world, jumpTo, deleteWorkspace, addToWorkspace, writeIn, growConcept, connect, openBench } = useOcean();
  const [adding, setAdding] = useState(false);
  const cards = [...world.cards.values()].filter((c) => c.workspaceId === workspace.id);
  const refs = cards.filter((c) => c.kind === 'note' && c.refId && world.notes.has(c.refId));
  const noteIds = refs.map((c) => c.refId!);
  const focal = workspace.focalNoteId ? world.notes.get(workspace.focalNoteId) : undefined;
  const ordered = focal ? [focal.id, ...noteIds.filter((id) => id !== focal.id)] : noteIds;
  const edges = world.edges.filter((e) => e.workspaceId === workspace.id);
  const concepts = [...world.concepts.values()].filter((c) => c.sourceWorkspaceId === workspace.id);
  const title = (id: string) => {
    const n = world.notes.get(id);
    return n ? noteTitle(n, world.attachments.get(id)) : '（ゴミ箱または削除）';
  };
  const cardNote = (cardId: string) => world.cards.get(cardId)?.refId ?? null;

  // 07.7: AI candidates first, then the user's own links, then plain wording overlap with the focal thought — each labelled as what it is.
  const suggestions = useMemo(() => {
    const inside = new Set(noteIds);
    const out = new Map<string, string>();
    for (const c of world.candidates) {
      const other = inside.has(c.sourceId) ? c.targetId : inside.has(c.targetId) ? c.sourceId : null;
      if (other && !inside.has(other) && world.notes.has(other)) out.set(other, `AI候補（${c.modelId}）：${c.reason}`);
    }
    for (const r of world.relations) {
      const other = inside.has(r.sourceNoteId) ? r.targetNoteId : inside.has(r.targetNoteId) ? r.sourceNoteId : null;
      if (other && !inside.has(other) && world.notes.has(other) && !out.has(other)) out.set(other, 'すでにつながっている記憶');
    }
    if (focal && out.size < SUGGEST_MAX) {
      const own = bigrams(focal.body);
      [...world.notes.values()]
        .filter((n) => !inside.has(n.id) && !out.has(n.id))
        .map((n) => ({ id: n.id, score: jaccard(own, bigrams(n.body)) }))
        .filter((s) => s.score >= LEXICAL_MIN)
        .sort((a, b) => b.score - a.score)
        .slice(0, SUGGEST_MAX)
        .forEach((s) => out.set(s.id, '中心の思考と言葉が近い（語句の重なり）'));
    }
    return [...out].slice(0, SUGGEST_MAX);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world.candidates, world.relations, world.notes, noteIds.join('|'), focal]);

  const promote = async (edgeId: string) => {
    const edge = world.edges.find((e) => e.id === edgeId);
    const a = edge && cardNote(edge.sourceNodeId);
    const b = edge && cardNote(edge.targetNodeId);
    if (!edge || !a || !b) return notify('記憶どうしの接続だけを全体に反映できます', 'error');
    await connect(a, b, edge.reason);
    const relation = (await repo.db.relations.where('sourceNoteId').anyOf(a, b).toArray()).find((r) => r.status !== 'removed' && ((r.sourceNoteId === a && r.targetNoteId === b) || (r.sourceNoteId === b && r.targetNoteId === a)));
    if (relation) await repo.put('edge', { ...edge, relationId: relation.id });
  };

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
      {focal && (
        <p className="small">
          中心の思考：
          <button type="button" className="link" onClick={() => jumpTo(`memory:${focal.id}`)}>
            {title(focal.id)}
          </button>
        </p>
      )}
      <div className="row">
        <button type="button" className="primary" onClick={() => void openBench(workspace.id)}>
          作業台を開く
        </button>
        <button type="button" onClick={() => writeIn(workspace.id)}>
          ここに書く
        </button>
        <button type="button" onClick={() => setAdding(!adding)} aria-expanded={adding}>
          記憶を探して置く
        </button>
      </div>
      {adding && <NotePicker exclude={noteIds} onPick={(n) => void addToWorkspace(workspace.id, [n.id]).then((k) => k && notify('参照を置きました（記憶は元の場所のまま）'))} />}

      {!!suggestions.length && (
        <section className="focus-section">
          <h3>関わりがありそうな記憶</h3>
          <ul className="plain">
            {suggestions.map(([id, why]) => (
              <li key={id}>
                <button type="button" className="link" onClick={() => jumpTo(`memory:${id}`, { focus: false })}>
                  {title(id)}
                </button>
                <span className="muted small">{why}</span>{' '}
                <button type="button" className="link small" onClick={() => void addToWorkspace(workspace.id, [id])}>
                  ここに置く
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="focus-section">
        <h3>構想へ</h3>
        {concepts.map((c) => (
          <p key={c.id} className="small">
            ここから育てた構想：
            <button type="button" className="link" onClick={() => jumpTo(`concept:${c.id}`)}>
              {c.name}
            </button>
          </p>
        ))}
        <div className="row">
          <button type="button" disabled={!ordered.length} onClick={() => void growConcept(ordered, false, workspace.id)}>
            構想にまとめる
          </button>
          {settings.ai.enabled && settings.ai.llmModel && (
            <button type="button" disabled={!ordered.length} onClick={() => void growConcept(ordered, true, workspace.id)}>
              AIと構想にまとめる
            </button>
          )}
        </div>
        <p className="muted small">構想は「構想・創作準備」の場所に置かれ、この作業場とつながったままです。</p>
      </section>

      {!!edges.length && (
        <section className="focus-section">
          <h3>この作業場の中のつながり（{edges.length}）</h3>
          <ul className="plain">
            {edges.map((e) => {
              const a = cardNote(e.sourceNodeId);
              const b = cardNote(e.targetNodeId);
              return (
                <li key={e.id} className="small">
                  {a ? title(a) : '（カード）'} — {b ? title(b) : '（カード）'}{' '}
                  {e.relationId ? (
                    <span className="muted">全体に反映済み</span>
                  ) : (
                    <button type="button" className="link small" onClick={() => void promote(e.id)}>
                      全体に反映
                    </button>
                  )}{' '}
                  <button type="button" className="link small" onClick={() => void repo.write([{ type: 'edge', id: e.id, remove: true }])}>
                    外す
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="focus-section">
        <h3>置いてある参照（{refs.length}）</h3>
        {!refs.length && <p className="muted small">まだ何も置かれていません。「ここに書く」「記憶を探して置く」、または記憶をこの場所へドラッグして置けます。</p>}
        <ul className="plain">
          {ordered.map((id) => (
            <li key={id}>
              <button type="button" className="link" onClick={() => jumpTo(`memory:${id}`)}>
                {title(id)}
              </button>
            </li>
          ))}
        </ul>
        {!!noteIds.length && (
          <button type="button" className="link small" onClick={() => void openBench(workspace.id, ordered)}>
            置いてある記憶をすべて作業台の材料にする
          </button>
        )}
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
