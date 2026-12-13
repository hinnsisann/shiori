import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft } from 'lucide-react';
import { BUILTIN_FORMS, CONCEPT_STATE_LABEL, DIRECTIONS, conceptReadiness, noteTitle } from '@shiori/core';
import type { Concept, Note } from '@shiori/core';
import { NotePicker } from '../app/components';
import { useRepo } from '../app/context';
import { useOcean } from '../ocean/actions';
import { CraftBench } from '../ocean/CraftBench';
import { FocusConcept } from '../ocean/FocusConcept';
import { FocusCreative } from '../ocean/FocusCreative';

export type StudioTarget = { kind: 'concept'; id: string } | { kind: 'bench'; workspaceId: string } | null;

const SHOWN = 6;

/**
 * SPEC_STUDIO 4: where notes become something. It opens on what is in progress and on what can
 * be started, never on a blank canvas; a concept or a bench opens in place, and every material
 * still leads back to its note.
 */
export function StudioView({ target, onOpen }: { target: StudioTarget; onOpen(t: StudioTarget): void }) {
  const repo = useRepo();
  const { world, startCraft } = useOcean();
  const [picking, setPicking] = useState(false);
  const [chosen, setChosen] = useState<Note[]>([]);
  const [all, setAll] = useState(false);
  const runs = useLiveQuery(() => repo.db.craftRuns.orderBy('createdAt').reverse().limit(30).toArray(), [repo]) ?? [];

  if (target?.kind === 'concept') {
    const concept = world.concepts.get(target.id);
    return (
      <section className="view-pane studio" aria-label="構想スタジオ">
        <BackHome onClick={() => onOpen(null)} />
        <div className="studio-main">{concept ? concept.form ? <FocusCreative key={concept.id} concept={concept} onClose={() => onOpen(null)} /> : <FocusConcept key={concept.id} concept={concept} onClose={() => onOpen(null)} /> : <p className="muted">この構想は見つかりません（ゴミ箱にある可能性があります）。</p>}</div>
      </section>
    );
  }
  if (target?.kind === 'bench') {
    const workspace = world.workspaces.get(target.workspaceId);
    return (
      <section className="view-pane studio" aria-label="構想スタジオ">
        <BackHome onClick={() => onOpen(null)} />
        <div className="studio-main wide">{workspace ? <CraftBench workspace={workspace} /> : <p className="muted">この作業場は見つかりません。</p>}</div>
      </section>
    );
  }

  const concepts = [...world.concepts.values()].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  const state = (c: Concept) => conceptReadiness(c, (id) => world.notes.has(id)).state;
  const going = concepts.filter((c) => !['proposal', 'paused', 'dismissed'].includes(state(c)));
  const proposals = concepts.filter((c) => state(c) === 'proposal');
  const paused = concepts.filter((c) => state(c) === 'paused');
  const open = runs.flatMap((r) => r.proposals.filter((p) => p.status === 'proposal' && !p.duplicateOf && r.workspaceId).map((p) => ({ p, r }))).slice(0, SHOWN);
  const benches = [...world.workspaces.values()].filter((w) => w.craft?.ingredients.length);
  const source = (c: Concept) =>
    c.sourceNoteIds
      .map((id) => world.notes.get(id))
      .filter((n): n is Note => !!n)
      .map((n) => noteTitle(n, world.attachments.get(n.id)).slice(0, 12))
      .slice(0, 3)
      .join(' / ');

  const card = (c: Concept) => (
    <li key={c.id}>
      <button type="button" className="studio-card" onClick={() => onOpen({ kind: 'concept', id: c.id })}>
        <span className="studio-meta">
          {BUILTIN_FORMS.find((f) => f.id === c.form)?.name ?? '構想'}・{c.origin === 'ai' && state(c) === 'proposal' ? 'AI からの提案' : CONCEPT_STATE_LABEL[state(c)]}
        </span>
        <strong>{c.name || '（名前未定）'}</strong>
        {c.summary && <span className="studio-line">{c.summary.split('\n')[0].slice(0, 70)}</span>}
        {c.firstAction?.text && <span className="studio-meta">最初の一歩：{c.firstAction.text}</span>}
        {source(c) && <span className="studio-meta">材料：{source(c)}</span>}
      </button>
    </li>
  );

  return (
    <section className="view-pane studio" aria-label="構想スタジオ">
      <header className="view-head">
        <h2>構想スタジオ</h2>
        <p className="muted small">記憶を材料に組み合わせ、形にする場所です。順番は自由で、AI を使わなくても進められます。</p>
      </header>
      <div className="studio-home">
        <section className="studio-section">
          <h3>進めている構想</h3>
          {going.length ? <ul className="plain studio-cards">{(all ? going : going.slice(0, SHOWN)).map(card)}</ul> : <p className="muted small">まだありません。下の「新しく始める」からどうぞ。</p>}
          {going.length > SHOWN && (
            <button type="button" className="link small" onClick={() => setAll(!all)}>
              {all ? '少なく表示' : `すべて表示（${going.length}）`}
            </button>
          )}
        </section>

        <section className="studio-section">
          <h3>新しく始める</h3>
          {!picking ? (
            <div className="row">
              <button type="button" className="primary" onClick={() => setPicking(true)}>
                記憶を選んで始める
              </button>
              {benches.slice(0, 4).map((w) => (
                <button key={w.id} type="button" onClick={() => onOpen({ kind: 'bench', workspaceId: w.id })}>
                  作業台「{w.name.slice(0, 14)}」を開く（材料 {w.craft!.ingredients.length}）
                </button>
              ))}
            </div>
          ) : (
            <div className="studio-pick">
              <p className="small">材料にする記憶を選んでください（1 件からでも始められます）。</p>
              <NotePicker exclude={chosen.map((n) => n.id)} onPick={(n) => setChosen([...chosen, n])} label="記憶を探して材料に加える" />
              <ul className="plain studio-materials">
                {chosen.map((n) => (
                  <li key={n.id} className="ingredient">
                    <span className="ingredient-name">{noteTitle(n, world.attachments.get(n.id)).slice(0, 30)}</span>
                    <button type="button" className="icon-button small" aria-label="外す" onClick={() => setChosen(chosen.filter((x) => x.id !== n.id))}>
                      ×
                    </button>
                  </li>
                ))}
              </ul>
              <div className="row">
                <button
                  type="button"
                  className="primary"
                  disabled={!chosen.length}
                  onClick={() =>
                    void startCraft(chosen.map((n) => n.id)).then((id) => {
                      if (id) onOpen({ kind: 'bench', workspaceId: id });
                      setChosen([]);
                      setPicking(false);
                    })
                  }
                >
                  作業台で組み合わせる（{chosen.length}）
                </button>
                <button type="button" className="link" onClick={() => (setPicking(false), setChosen([]))}>
                  やめる
                </button>
              </div>
            </div>
          )}
        </section>

        {!!proposals.length && (
          <section className="studio-section">
            <h3>AI が見つけた新しい組み合わせ</h3>
            <p className="muted small">まだ採用していない提案です。開いて、育てるかどうかを決められます。</p>
            <ul className="plain studio-cards">{proposals.slice(0, SHOWN).map(card)}</ul>
          </section>
        )}

        {(!!open.length || !!paused.length) && (
          <section className="studio-section">
            <h3>まだ形にしていないアイデア</h3>
            <ul className="plain studio-cards">
              {open.map(({ p, r }) => (
                <li key={p.id}>
                  <button type="button" className="studio-card" onClick={() => onOpen({ kind: 'bench', workspaceId: r.workspaceId! })}>
                    <span className="studio-meta">
                      作業台の案・{DIRECTIONS.find(([d]) => d === p.direction)?.[1] ?? '自分の案'}
                      {p.origin === 'ai' ? '・AI' : ''}
                    </span>
                    <strong>{p.title || '（無題）'}</strong>
                    <span className="studio-line">{p.summary.slice(0, 70)}</span>
                  </button>
                </li>
              ))}
              {paused.slice(0, SHOWN).map(card)}
            </ul>
          </section>
        )}
      </div>
    </section>
  );
}

function BackHome({ onClick }: { onClick(): void }) {
  return (
    <button type="button" className="link studio-back" onClick={onClick}>
      <ArrowLeft size={14} /> 構想スタジオのホームへ
    </button>
  );
}
