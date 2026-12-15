import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { X } from 'lucide-react';
import { ATTRIBUTE_TYPES, BUILTIN_FORMS, DIRECTIONS, addIngredient, discoveryPools, emptyCraft, formById, noteTitle, safeArtifactName, setKey, uuid } from '@shiori/core';
import type { CraftRun, CreativeBlock, CreativeDirection, CreativeForm, CreativeIngredient, CreativeProposal, CreativeRecipe, Note, Workspace } from '@shiori/core';
import { NotePicker } from '../app/components';
import { useNotify, useRepo, useSettings } from '../app/context';
import { adoptProposal, aiBlocked, newRun, profileNote, runCraft } from '../ai/creative';
import { useOcean } from './actions';
import { AutoField } from './AutoField';
import { ingredientLabel } from './CraftBench';

const POOL_LABEL = { related: '関連', complement: '補完', distant: '異分野', dormant: '長く使われていない' } as const;

/**
 * These panels are portals into <body>, but React still passes their events up to the ocean
 * that rendered them, which would take a press here for a pan of the world and swallow the
 * click. Pointer and wheel events stop at the panel.
 */
const stop = (e: React.SyntheticEvent) => e.stopPropagation();

function Panel({ label, onClose, children, wide }: { label: string; onClose(): void; children: React.ReactNode; wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  // Escape works at once, without pressing something in the panel first.
  useEffect(() => box.current?.focus(), []);
  return (
    <div
      ref={box}
      tabIndex={-1}
      className={`focus craft-panel ui${wide ? ' wide' : ''}`}
      role="dialog"
      aria-label={label}
      onPointerDown={stop}
      onPointerMove={stop}
      onPointerUp={stop}
      onDoubleClick={stop}
      onContextMenu={stop}
      onWheel={stop}
      onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onClose())}
    >
      <header className="focus-head">
        <span className="focus-date">{label}</span>
        <span className="focus-tools">
          <button type="button" className="icon-button" onClick={onClose} aria-label="閉じる（Esc）" title="閉じる（Esc）">
            <X size={18} />
          </button>
        </span>
      </header>
      {children}
    </div>
  );
}

/** 04.1: every way to put a material on the bench; a note's position never changes. */
export function IngredientSheet({ workspace, onClose }: { workspace: Workspace; onClose(): void }) {
  const repo = useRepo();
  const notify = useNotify();
  const settings = useSettings();
  const { world } = useOcean();
  const [tab, setTab] = useState<'search' | 'here' | 'hint' | 'concept' | 'relation' | 'write' | 'excerpt'>('search');
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [own, setOwn] = useState('');
  const [busy, setBusy] = useState(false);
  const [excerptOf, setExcerptOf] = useState('');
  const [quote, setQuote] = useState('');
  const stored = useLiveQuery(() => repo.db.creativeProfiles.toArray(), [repo]);
  const profiles = useMemo(() => stored ?? [], [stored]);
  const craft = workspace.craft ?? emptyCraft();
  const memoryIds = craft.ingredients.filter((i) => i.source.kind === 'memory').map((i) => i.source.id!);
  const seed = world.notes.get(memoryIds[0] ?? '');
  const seedProfile = profiles.find((p) => p.noteId === seed?.id && p.revisionId === seed?.rev);

  const add = async (items: Omit<CreativeIngredient, 'id' | 'createdAt' | 'roleConfirmedByHuman' | 'addedBy'>[]) => {
    const fresh = await repo.db.workspaces.get(workspace.id);
    if (!fresh) return;
    let list = (fresh.craft ?? emptyCraft()).ingredients;
    const before = list.length;
    for (const i of items) list = addIngredient(list, { ...i, id: uuid(), roleConfirmedByHuman: false, addedBy: 'human', createdAt: new Date().toISOString() });
    await repo.put('workspace', { ...fresh, craft: { ...(fresh.craft ?? emptyCraft()), ingredients: list } });
    notify(list.length > before ? `材料を${list.length - before}件加えました` : 'すでに同じ材料があります');
  };
  const memory = (n: Note) => ({ source: { kind: 'memory' as const, id: n.id, revisionId: n.rev }, roles: [] });

  const pools = useMemo(() => {
    if (!seed) return null;
    const used = new Map<string, string>();
    const links = world.relations.map((r) => [r.sourceNoteId, r.targetNoteId] as [string, string]);
    const current = new Map(profiles.filter((p) => world.notes.get(p.noteId)?.rev === p.revisionId).map((p) => [p.noteId, p]));
    return discoveryPools({ seed, notes: [...world.notes.values()], profiles: current, links, lastUsed: used, excluded: new Set(settings.excludedNoteIds), now: new Date() });
  }, [seed, profiles, world.notes, world.relations, settings.excludedNoteIds]);

  const cards = [...world.cards.values()].filter((c) => c.workspaceId === workspace.id && c.kind === 'note' && c.refId && world.notes.has(c.refId) && !memoryIds.includes(c.refId));
  const tabs: [typeof tab, string][] = [
    ['search', '探す'],
    ['here', 'この作業場から'],
    ['hint', '候補'],
    ['concept', '構想'],
    ['relation', 'つながり'],
    ['write', '自分で書く'],
    ['excerpt', '一部だけ使う'],
  ];

  return (
    <Panel label="材料を加える" onClose={onClose}>
      <div className="row tabs" role="tablist">
        {tabs.map(([k, v]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'chosen' : ''} onClick={() => setTab(k)}>
            {v}
          </button>
        ))}
      </div>
      {tab === 'search' && <NotePicker exclude={memoryIds} onPick={(n) => void add([memory(n)])} label="記憶を探して材料にする" />}
      {tab === 'here' && (
        <>
          {!cards.length && <p className="muted small">この作業場に、まだ材料になっていない参照はありません。周りに置いてあるだけの記憶は材料として使われません。</p>}
          {cards.map((c) => (
            <label key={c.id} className="check">
              <input type="checkbox" checked={checked.has(c.refId!)} onChange={(e) => setChecked(new Set(e.target.checked ? [...checked, c.refId!] : [...checked].filter((x) => x !== c.refId)))} /> {noteTitle(world.notes.get(c.refId!)!, world.attachments.get(c.refId!))}
            </label>
          ))}
          {!!cards.length && (
            <button type="button" disabled={!checked.size} onClick={() => void add([...checked].map((id) => memory(world.notes.get(id)!))).then(() => setChecked(new Set()))}>
              選んだ{checked.size}件を加える
            </button>
          )}
        </>
      )}
      {tab === 'hint' && (
        <>
          {!seed && <p className="muted small">記憶を一つ材料にすると、それを起点に候補を探します。</p>}
          {seed && (
            <p className="small">
              起点：{noteTitle(seed, world.attachments.get(seed.id))}
              {seedProfile ? (
                <span className="muted">（創造的な特徴 {seedProfile.attributes.length}件・{seedProfile.modelId}）</span>
              ) : (
                <>
                  {' '}
                  <button
                    type="button"
                    className="link small"
                    disabled={busy || !!aiBlocked(settings.ai)}
                    onClick={() => {
                      setBusy(true);
                      profileNote(repo, settings.ai, seed)
                        .catch((e: unknown) => notify(e instanceof Error ? e.message : String(e), 'error'))
                        .finally(() => setBusy(false));
                    }}
                  >
                    {busy ? 'AI が読み取り中…' : 'AI で創造的な特徴を読み取る'}
                  </button>
                </>
              )}
            </p>
          )}
          {seedProfile && <AttributeList profile={seedProfile} />}
          {pools &&
            (Object.keys(POOL_LABEL) as (keyof typeof POOL_LABEL)[]).map((pool) => (
              <section key={pool} className="focus-section">
                <h3>
                  {POOL_LABEL[pool]}（{pools[pool].length}）
                </h3>
                {!pools[pool].length && <p className="muted small">{pool === 'complement' || pool === 'distant' ? '創造的な特徴を読み取った記憶がまだ少ないため、候補はありません。' : '該当する記憶はありません。'}</p>}
                <ul className="plain">
                  {pools[pool].slice(0, 5).map((id) => (
                    <li key={id}>
                      {noteTitle(world.notes.get(id)!, world.attachments.get(id))}{' '}
                      <button type="button" className="link small" onClick={() => void add([memory(world.notes.get(id)!)])}>
                        加える
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          <p className="muted small">関連は語句の近さと接続、補完・異分野は AI が読み取った特徴の種類から選んでいます。候補が足りなくても、架空の材料で埋めることはしません。</p>
        </>
      )}
      {tab === 'concept' && (
        <ul className="plain">
          {[...world.concepts.values()].map((c) => (
            <li key={c.id}>
              {c.name}{' '}
              <button type="button" className="link small" onClick={() => void add([{ source: { kind: 'concept', id: c.id, revisionId: c.rev }, roles: [] }])}>
                加える
              </button>
            </li>
          ))}
          {!world.concepts.size && <li className="muted small">構想はまだありません。</li>}
        </ul>
      )}
      {tab === 'relation' && (
        <ul className="plain">
          {world.relations.map((r) => {
            const t = (id: string) => (world.notes.get(id) ? noteTitle(world.notes.get(id)!, world.attachments.get(id)).slice(0, 18) : '？');
            return (
              <li key={r.id}>
                {t(r.sourceNoteId)} — {t(r.targetNoteId)}{' '}
                <button type="button" className="link small" onClick={() => void add([{ source: { kind: 'relation', id: r.id, revisionId: r.rev }, roles: [] }])}>
                  加える
                </button>
              </li>
            );
          })}
          {!world.relations.length && <li className="muted small">まだ接続がありません。記憶の「つなげる」で作れます。</li>}
        </ul>
      )}
      {tab === 'write' && (
        <>
          <textarea rows={4} value={own} onChange={(e) => setOwn(e.target.value)} aria-label="材料として書く" placeholder="ここに書いた言葉も材料になります" />
          <div className="row">
            <button type="button" disabled={!own.trim()} onClick={() => void add([{ source: { kind: 'text', id: null, revisionId: null }, text: own.trim(), roles: [] }]).then(() => setOwn(''))}>
              材料にする
            </button>
            <button
              type="button"
              disabled={!own.trim()}
              onClick={() =>
                void repo.createNote({ body: own.trim() }).then((n) => {
                  setOwn('');
                  return add([memory(n)]);
                })
              }
            >
              記憶として保存して材料にする
            </button>
          </div>
        </>
      )}
      {tab === 'excerpt' && (
        <>
          <select value={excerptOf} onChange={(e) => setExcerptOf(e.target.value)} aria-label="どの記憶の一部か">
            <option value="">記憶を選ぶ</option>
            {memoryIds.map((id) => (
              <option key={id} value={id}>
                {world.notes.get(id) ? noteTitle(world.notes.get(id)!, world.attachments.get(id)) : id}
              </option>
            ))}
          </select>
          <textarea rows={2} value={quote} onChange={(e) => setQuote(e.target.value)} aria-label="使う部分（本文からそのまま）" placeholder="本文から使う部分をそのまま貼り付け" />
          <button
            type="button"
            disabled={!excerptOf || !quote.trim()}
            onClick={() => {
              const n = world.notes.get(excerptOf);
              const q = quote.trim();
              const at = n ? n.body.indexOf(q) : -1;
              if (!n || at < 0 || n.body.indexOf(q, at + 1) >= 0) return notify('本文の中に一か所だけある文章を貼り付けてください', 'error');
              void add([{ ...memory(n), excerpt: { start: at, end: at + q.length, quote: q } }]).then(() => setQuote(''));
            }}
          >
            この部分を材料にする
          </button>
        </>
      )}
    </Panel>
  );
}

export function AttributeList({ profile }: { profile: { attributes: { id: string; type: string; label: string; explanation: string; basis: string; evidence: { quote: string }[] }[]; limitations: string[] } }) {
  if (!profile.attributes.length) return <p className="muted small">創造的な特徴は見つかりませんでした（それも正常な結果です）。</p>;
  return (
    <ul className="plain small attributes">
      {profile.attributes.map((a) => (
        <li key={a.id}>
          <strong>{ATTRIBUTE_TYPES.find(([k]) => k === a.type)?.[1] ?? a.type}</strong>：{a.label}
          <span className="muted">（{a.basis === 'observed' ? '原文にある' : a.basis === 'user' ? '本人' : 'AI の解釈'}）</span>
          {a.evidence[0] && <span className="muted"> 「{a.evidence[0].quote}」</span>}
        </li>
      ))}
    </ul>
  );
}

/** What came out of a bench and is still to be decided or already growing, the latest first. */
export function openProposals(runs: CraftRun[]): { p: CreativeProposal; run: CraftRun }[] {
  return runs
    .flatMap((run) => run.proposals.filter((p) => !p.duplicateOf && p.status !== 'dismissed').map((p) => ({ p, run })))
    .sort((a, b) => (a.p.createdAt < b.p.createdAt ? 1 : -1));
}

export const patchProposal = async (repo: ReturnType<typeof useRepo>, runId: string, proposalId: string, fn: (p: CreativeProposal, run: CraftRun) => CreativeProposal) => {
  await repo.db.transaction('rw', repo.db.craftRuns, async () => {
    const run = await repo.db.craftRuns.get(runId);
    if (run) await repo.db.craftRuns.put({ ...run, proposals: run.proposals.map((p) => (p.id === proposalId ? fn(p, run) : p)) });
  });
};

/** A possibility becomes a concept; either its title or one line about it is enough to start. */
export async function growProposal(repo: ReturnType<typeof useRepo>, runId: string, proposalId: string, workspaceId: string) {
  const stored = (await repo.db.craftRuns.get(runId))?.proposals.find((x) => x.id === proposalId);
  const title = stored?.title.trim() || stored?.summary.trim().split('\n')[0].slice(0, 40);
  if (!stored || !title) return null;
  if (title !== stored.title) await patchProposal(repo, runId, proposalId, (x) => ({ ...x, title }));
  const concept = await adoptProposal(repo, runId, proposalId, 'growing', workspaceId);
  if (concept) await repo.db.creativeEvents.put({ id: uuid(), noteId: null, kind: 'accepted', key: concept.id, at: new Date().toISOString() });
  return concept;
}

/** 04.4–04.5: one proposal read and grown; an AI proposal stays as it came, edits go to a branch. */
export function ProposalPanel({ workspace, runId, proposalId, onOpen, onClose }: { workspace: Workspace; runId: string; proposalId: string; onOpen(o: { runId: string; proposalId: string }): void; onClose(): void }) {
  const repo = useRepo();
  const notify = useNotify();
  const settings = useSettings();
  const { world, jumpTo } = useOcean();
  const run = useLiveQuery(() => repo.db.craftRuns.get(runId), [repo, runId]);
  const customForms = useLiveQuery(() => repo.db.creativeForms.toArray(), [repo]) ?? [];
  const forms: CreativeForm[] = [...BUILTIN_FORMS, ...customForms];
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const p = run?.proposals.find((x) => x.id === proposalId);
  if (!run || !p) return null;
  const form = formById(forms, p.form) ?? formById(forms, 'free')!;
  const editable = p.origin === 'human' && p.status !== 'accepted';
  const set = (fn: (p: CreativeProposal) => CreativeProposal) => void patchProposal(repo, runId, proposalId, fn);
  const setBlock = (id: string, change: Partial<CreativeBlock>) => set((x) => ({ ...x, blocks: x.blocks.map((b) => (b.id === id ? { ...b, ...change } : b)) }));
  const blocked = aiBlocked(settings.ai);

  /** A human copy that keeps where it came from; the original stays as it was. */
  const branch = async (formId = p.form): Promise<string> => {
    const copy: CreativeProposal = {
      ...p,
      id: uuid(),
      title: `${p.title || '無題'}（分岐）`,
      form: formId,
      origin: 'human',
      status: 'proposal',
      acceptedConceptId: null,
      parentProposalId: p.id,
      duplicateOf: null,
      blocks: p.blocks.map((b) => ({ ...b, id: uuid(), origin: b.origin === 'human' ? 'human' : b.origin, from: { proposalId: p.id, blockId: b.id } })),
      createdAt: new Date().toISOString(),
    };
    await repo.db.transaction('rw', repo.db.craftRuns, async () => {
      const r = await repo.db.craftRuns.get(runId);
      if (r) await repo.db.craftRuns.put({ ...r, proposals: [...r.proposals, copy] });
    });
    onOpen({ runId, proposalId: copy.id });
    return copy.id;
  };

  /**
   * 04.5 / 10.6: what is kept becomes a hard constraint of the next craft; everything else may
   * change. With a direction given only that direction is tried, as a new branch.
   */
  const remake = async (only?: CreativeDirection) => {
    const locked = p.blocks.filter((b) => b.locked);
    if (!locked.length && !only) return notify('残す要素に印を付けてください', 'error');
    const created = newRun(workspace.id, { ...run.input, lockedBlocks: locked }, only ? [only] : ['deepening', 'combination', 'transformation'], 'branch', settings.ai.llmModel);
    await repo.db.craftRuns.put(created);
    notify(only ? '別の方向で作っています。結果は作業台に並び、この案は残ります。' : '残す要素を固定して作り直しています。結果は作業台に並びます。');
    onClose();
    runCraft(repo, settings.ai, created.id).catch((e: unknown) => notify(e instanceof Error ? e.message : String(e), 'error'));
  };

  const grow = async () => {
    const concept = await growProposal(repo, runId, proposalId, workspace.id);
    if (!concept) return notify('題名か、どんな可能性かを一行書いてから育ててください', 'error');
    notify(`「${concept.name}」を構想スタジオの「進めている構想」に加えました`);
  };

  const refuse = async () => {
    set((x) => ({ ...x, status: 'dismissed' }));
    const notes = run.input.ingredients.filter((i) => i.source.kind === 'memory').map((i) => ({ id: i.source.id!, rev: i.source.revisionId ?? '' }));
    await repo.db.creativeEvents.put({ id: uuid(), noteId: null, kind: 'refused-set', key: setKey(notes), at: new Date().toISOString() });
    onClose();
  };

  /** 10.3: only the chosen parts become a new proposal of one's own, each keeping where it came from. */
  const adoptParts = async () => {
    const chosen = p.blocks.filter((b) => picked.has(b.id));
    if (!chosen.length) return notify('採る部分に印を付けてください', 'error');
    const part: CreativeProposal = { ...p, id: uuid(), title: `${p.title || '無題'}（一部）`, origin: 'human', status: 'proposal', acceptedConceptId: null, parentProposalId: p.id, duplicateOf: null, blocks: chosen.map((b) => ({ ...b, id: uuid(), from: { proposalId: p.id, blockId: b.id } })), createdAt: new Date().toISOString() };
    await repo.db.transaction('rw', repo.db.craftRuns, async () => {
      const r = await repo.db.craftRuns.get(runId);
      if (r) await repo.db.craftRuns.put({ ...r, proposals: [...r.proposals, part] });
    });
    setPicked(new Set());
    onOpen({ runId, proposalId: part.id });
  };

  const others = run.proposals.filter((x) => x.id !== p.id && x.status !== 'dismissed');
  const missingFields = form.fields.filter((f) => !p.blocks.some((b) => b.key === f.key));
  const direction = DIRECTIONS.find(([k]) => k === p.direction)?.[1];
  const ingredient = (id: string) => run.input.ingredients.find((i) => i.id === id);

  return (
    <Panel label={`${direction ?? '自分の案'}・${form.name}${p.origin === 'ai' ? `・AI（${run.modelId}）の案` : ''}`} onClose={onClose} wide>
      {p.status === 'stale' && <p className="small unmet">材料の記憶がこの案の後に書き換えられています。今の材料で作り直すこともできます。</p>}
      {p.origin === 'ai' && p.status !== 'accepted' && <p className="small muted">AI からの提案です。まだ採用していません。書き換えるときは元の案を残して分岐します。</p>}
      {editable ? (
        <>
          <AutoField className="focus-title" key={`t${p.id}`} value={p.title} placeholder="題名" aria-label="題名" onSave={(title) => set((x) => ({ ...x, title }))} />
          <AutoField key={`s${p.id}`} value={p.summary} rows={3} placeholder="どんな可能性か" aria-label="どんな可能性か" onSave={(summary) => set((x) => ({ ...x, summary }))} />
        </>
      ) : (
        <>
          <h2 className="focus-title">{p.title || '（無題）'}</h2>
          <p>{p.summary}</p>
        </>
      )}

      <section className="focus-section">
        <h3>使った材料と役割</h3>
        <ul className="plain small">
          {p.ingredientUses.map((u, k) => {
            const i = ingredient(u.ingredientId);
            return (
              <li key={k}>
                {i ? (
                  <button type="button" className="link" onClick={() => i.source.kind === 'memory' && jumpTo(`memory:${i.source.id}`, { focus: false })}>
                    {ingredientLabel(world, i).slice(0, 40)}
                  </button>
                ) : (
                  '（材料）'
                )}
                ：{u.role}
                {u.explanation && <span className="muted"> — {u.explanation}</span>}
              </li>
            );
          })}
        </ul>
        <p className="small muted">
          組み合わせ方：{run.input.recipe.name}（版 {run.input.recipe.version}）{run.input.intent ? `・意図：${run.input.intent}` : ''}
        </p>
        {!!p.unused?.length && (
          <p className="small unmet">
            使わなかった材料：
            {p.unused.map((u) => {
              const i = ingredient(u.ingredientId);
              return `${i ? ingredientLabel(world, i).slice(0, 20) : '材料'}${u.reason ? `（${u.reason}）` : ''}`;
            }).join('、')}
          </p>
        )}
        {p.rationale && <p className="small">組み合わせた理由：{p.rationale}</p>}
        {p.origin === 'ai' && (
          <p className="small muted">
            原文から確認できる要素：{p.blocks.filter((b) => b.origin === 'source').map((b) => b.label).join('・') || 'なし'}／AI が加えた設定や解釈：{p.blocks.filter((b) => b.origin !== 'source' && b.origin !== 'human').map((b) => b.label).join('・') || 'なし'}
          </p>
        )}
        {p.novelty && <p className="small">新しいところ：{p.novelty}</p>}
        {!!p.evidence.length && (
          <ul className="plain small">
            {p.evidence.map((e, k) => (
              <li key={k}>
                <button type="button" className="link" onClick={() => jumpTo(`memory:${e.noteId}`, { focus: false })}>
                  「{e.quote}」
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="focus-section">
        <h3>中身</h3>
        {p.blocks.map((b, k) => (
          <div key={b.id} className={`block${b.locked ? ' locked' : ''}`}>
            <div className="row small">
              <label className="check" title="この部分だけを採る">
                <input type="checkbox" checked={picked.has(b.id)} onChange={(e) => setPicked(new Set(e.target.checked ? [...picked, b.id] : [...picked].filter((x) => x !== b.id)))} /> 採る
              </label>
              <strong>{b.label}</strong>
              <span className="muted">{{ source: '原文にある内容', inference: '解釈', creative: '創作', human: '本人' }[b.origin]}</span>
              {b.from && <span className="muted">（別の案から）</span>}
              <label className="check">
                <input type="checkbox" checked={b.locked} disabled={!editable && p.origin === 'human'} onChange={(e) => (editable ? setBlock(b.id, { locked: e.target.checked }) : void branch().then(() => notify('分岐で「残す」を付けてください')))} /> 残す
              </label>
              {editable && k > 0 && (
                <button type="button" className="link small" onClick={() => set((x) => ({ ...x, blocks: [...x.blocks.slice(0, k - 1), x.blocks[k], x.blocks[k - 1], ...x.blocks.slice(k + 1)] }))}>
                  上へ
                </button>
              )}
              {editable && (
                <button type="button" className="link small" onClick={() => set((x) => ({ ...x, blocks: x.blocks.filter((y) => y.id !== b.id) }))}>
                  外す
                </button>
              )}
            </div>
            {editable ? <AutoField value={b.text} rows={Math.min(8, Math.max(2, Math.ceil(b.text.length / 40)))} aria-label={b.label} onSave={(text) => setBlock(b.id, { text, origin: 'human' })} /> : <p className="block-text">{b.text}</p>}
          </div>
        ))}
        {editable && (
          <select
            value=""
            aria-label="要素を追加"
            onChange={(e) => {
              const key = e.target.value;
              if (!key) return;
              const field = form.fields.find((f) => f.key === key);
              const label = field?.label ?? (window.prompt('要素の名前') || '').trim();
              if (!label) return;
              set((x) => ({ ...x, blocks: [...x.blocks, { id: uuid(), key: field?.key ?? `free-${uuid().slice(0, 8)}`, label, text: '', origin: 'human', locked: false, from: null }] }));
            }}
          >
            <option value="">＋ 要素を追加</option>
            {missingFields.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
              </option>
            ))}
            <option value="__free">自由な要素…</option>
          </select>
        )}
        {editable && !!others.length && (
          <select
            value=""
            aria-label="ほかの案から要素を取り込む"
            onChange={(e) => {
              const [pid, bid] = e.target.value.split('|');
              const src = run.proposals.find((x) => x.id === pid)?.blocks.find((b) => b.id === bid);
              if (src) set((x) => ({ ...x, blocks: [...x.blocks, { ...src, id: uuid(), locked: false, from: { proposalId: pid, blockId: bid } }] }));
            }}
          >
            <option value="">ほかの案から要素を取り込む</option>
            {others.flatMap((o) =>
              o.blocks.map((b) => (
                <option key={`${o.id}|${b.id}`} value={`${o.id}|${b.id}`}>
                  {o.title || '無題'}：{b.label}
                </option>
              )),
            )}
          </select>
        )}
      </section>

      <section className="focus-section">
        <h3>最初の一歩</h3>
        {editable ? (
          <AutoField key={`f${p.id}`} value={p.firstAction?.text ?? ''} placeholder={`例：${form.minimalStart}`} aria-label="最初の一歩" onSave={(text) => set((x) => ({ ...x, firstAction: text.trim() ? { text: text.trim(), requiredFiles: x.firstAction?.requiredFiles ?? [] } : null }))} />
        ) : (
          <p>{p.firstAction?.text ?? '未確定'}</p>
        )}
        <h3>未確定のこと</h3>
        <ul className="plain small">
          {p.openQuestions.map((q, k) => (
            <li key={k}>
              {q.text}
              {q.blocking ? '（始める前に決める）' : ''}
            </li>
          ))}
          {!p.openQuestions.length && <li className="muted">なし</li>}
        </ul>
        {!!p.limitations.length && <p className="small muted">注意：{p.limitations.join(' / ')}</p>}
      </section>

      <div className="row">
        {p.status === 'accepted' && p.acceptedConceptId ? (
          <button type="button" className="primary" onClick={() => jumpTo(`concept:${p.acceptedConceptId}`)}>
            構想を開く
          </button>
        ) : (
          <button type="button" className="primary" onClick={() => void grow()}>
            この発想を育てる
          </button>
        )}
        {p.origin === 'ai' && (
          <button type="button" onClick={() => void branch()}>
            編集する（分岐）
          </button>
        )}
        {p.origin === 'human' && (
          <button type="button" onClick={() => void branch()}>
            分岐する
          </button>
        )}
        {!!picked.size && (
          <button type="button" onClick={() => void adoptParts()}>
            選んだ {picked.size} 件で新しい案を作る
          </button>
        )}
        <select value="" aria-label="別の方向で作り直す" disabled={!!blocked} onChange={(e) => e.target.value && void remake(e.target.value as CreativeDirection)}>
          <option value="">別の方向性で…</option>
          {DIRECTIONS.filter(([d]) => d !== p.direction).map(([d, name, hint]) => (
            <option key={d} value={d}>
              {name}（{hint}）
            </option>
          ))}
        </select>
        <button type="button" disabled={!!blocked} title={blocked ?? undefined} onClick={() => void remake()}>
          残す要素を固定して作り直す
        </button>
        <select value="" aria-label="形式を変えて分岐" onChange={(e) => e.target.value && void branch(e.target.value)}>
          <option value="">形式を変えて分岐…</option>
          {forms
            .filter((f) => f.id !== p.form)
            .map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
        </select>
        {p.status !== 'accepted' && (
          <>
            <button type="button" onClick={() => set((x) => ({ ...x, status: x.status === 'paused' ? 'proposal' : 'paused' }))}>
              {p.status === 'paused' ? '保留をやめる' : '保留'}
            </button>
            <button type="button" onClick={() => void refuse()}>
              採用しない
            </button>
          </>
        )}
      </div>
    </Panel>
  );
}

/** 05.1: a recipe of one's own; revising raises its version, past runs keep the one they used. */
export function RecipeEditor({ onClose, onSaved }: { onClose(): void; onSaved(id: string, version: number): void }) {
  const repo = useRepo();
  const own = useLiveQuery(() => repo.db.creativeRecipes.toArray(), [repo]) ?? [];
  const [editing, setEditing] = useState<CreativeRecipe | null>(null);
  const [draft, setDraft] = useState({ name: '', description: '', transformation: '', constraints: '' });
  const load = (r: CreativeRecipe | null) => {
    setEditing(r);
    setDraft(r ? { name: r.name, description: r.description, transformation: r.transformation, constraints: r.constraints.join('\n') } : { name: '', description: '', transformation: '', constraints: '' });
  };
  const save = async (copy = false) => {
    if (!draft.name.trim() || !(draft.description.trim() || draft.transformation.trim())) return;
    const base = copy || !editing ? null : editing;
    const recipe: CreativeRecipe = {
      id: base?.id ?? `custom-${uuid()}`,
      version: (base?.version ?? 0) + 1,
      name: copy ? `${draft.name.trim()}（複製）` : draft.name.trim(),
      description: draft.description.trim(),
      example: '',
      avoid: '',
      transformation: draft.transformation.trim(),
      constraints: draft.constraints.split('\n').map((x) => x.trim()).filter(Boolean),
      outputForms: [],
      origin: 'human',
      archivedAt: null,
      updatedAt: new Date().toISOString(),
    };
    await repo.db.creativeRecipes.put(recipe);
    onSaved(recipe.id, recipe.version);
    onClose();
  };
  return (
    <Panel label="自分のレシピ" onClose={onClose}>
      <ul className="plain small">
        {own.map((r) => (
          <li key={r.id}>
            {r.name}（版 {r.version}）{r.archivedAt ? '・しまってあります' : ''}{' '}
            <button type="button" className="link small" onClick={() => load(r)}>
              直す
            </button>{' '}
            <button type="button" className="link small" onClick={() => void repo.db.creativeRecipes.put({ ...r, archivedAt: r.archivedAt ? null : new Date().toISOString() })}>
              {r.archivedAt ? '戻す' : 'しまう'}
            </button>
          </li>
        ))}
      </ul>
      <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="名前（例：感情を風景へ）" aria-label="レシピの名前" />
      <textarea value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} rows={2} placeholder="どう変換するか（規則）" aria-label="説明" />
      <textarea value={draft.transformation} onChange={(e) => setDraft({ ...draft, transformation: e.target.value })} rows={2} placeholder="AI への具体的な指示（任意）" aria-label="変換の指示" />
      <textarea value={draft.constraints} onChange={(e) => setDraft({ ...draft, constraints: e.target.value })} rows={2} placeholder="制約（一行に一つ・任意）" aria-label="制約" />
      <p className="muted small">レシピは創作の指示として AI に渡すだけで、送信やファイル操作などの権限は与えません。</p>
      <div className="row">
        <button type="button" className="primary" onClick={() => void save()}>
          {editing ? `版 ${editing.version + 1} として保存` : '保存して使う'}
        </button>
        {editing && (
          <button type="button" onClick={() => void save(true)}>
            複製して保存
          </button>
        )}
      </div>
    </Panel>
  );
}

/** 06: a form of one's own — its name, its blocks and the file they are written to. */
export function FormEditor({ onClose, onSaved }: { onClose(): void; onSaved(id: string): void }) {
  const repo = useRepo();
  const notify = useNotify();
  const [name, setName] = useState('');
  const [fields, setFields] = useState('');
  const [file, setFile] = useState('');
  const [goLabel, setGoLabel] = useState('始める');
  const save = async () => {
    const labels = fields.split('\n').map((x) => x.trim()).filter(Boolean);
    const filename = safeArtifactName(file || name);
    if (!name.trim() || !labels.length || !filename) return notify('名前・項目・ファイル名を確かめてください（.. や / は使えません）', 'error');
    const form: CreativeForm = {
      id: `custom-${uuid()}`,
      version: 1,
      name: name.trim(),
      fields: labels.map((label, i) => ({ key: `f${i + 1}`, label, hint: '' })),
      templates: [{ filename, blockKeys: labels.map((_, i) => `f${i + 1}`) }],
      previewKey: 'f1',
      minimalStart: '自分で決める',
      goLabel: goLabel.trim() || '始める',
      custom: true,
      archivedAt: null,
    };
    await repo.db.creativeForms.put(form);
    onSaved(form.id);
    onClose();
  };
  return (
    <Panel label="自分の形式" onClose={onClose}>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="形式の名前（例：短歌連作）" aria-label="形式の名前" />
      <textarea value={fields} onChange={(e) => setFields(e.target.value)} rows={4} placeholder={'項目（一行に一つ）\n例：主題\n季節\n五首の構成'} aria-label="項目" />
      <input value={file} onChange={(e) => setFile(e.target.value)} placeholder="出力するファイル名（例：TANKA.md）" aria-label="ファイル名" />
      <input value={goLabel} onChange={(e) => setGoLabel(e.target.value)} placeholder="始めるボタンの言葉" aria-label="始めるボタンの言葉" />
      <button type="button" className="primary" onClick={() => void save()}>
        保存して使う
      </button>
    </Panel>
  );
}
