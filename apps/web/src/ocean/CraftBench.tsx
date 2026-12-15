import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { AUTO_RECIPE, BUILTIN_FORMS, BUILTIN_RECIPES, DIRECTIONS, QUICK_FORMS, QUICK_RECIPES, emptyCraft, formById, noteTitle, uuid } from '@shiori/core';
import type { CraftRun, CraftState, CreativeDirection, CreativeIngredient, CreativeProposal, Workspace } from '@shiori/core';
import { describeStorageError } from '@shiori/storage';
import { useNotify, useRepo, useSettings } from '../app/context';
import { aiBlocked, cancelCraft, newRun, runCraft, snapshotOf } from '../ai/creative';
import { useOcean } from './actions';
import { AutoField } from './AutoField';
import { FormEditor, IngredientSheet, ProposalPanel, RecipeEditor, growProposal, openProposals, patchProposal } from './CraftPanels';

/** How many show before 「すべて表示」. */
const SHOWN_INGREDIENTS = 8;
const SHOWN_PROPOSALS = 8;

export function ingredientLabel(world: ReturnType<typeof useOcean>['world'], i: CreativeIngredient): string {
  if (i.source.kind === 'text') return i.text ?? '';
  if (i.source.kind === 'relation') {
    const r = world.relations.find((x) => x.id === i.source.id);
    const t = (id: string) => (world.notes.get(id) ? noteTitle(world.notes.get(id)!, world.attachments.get(id)).slice(0, 10) : '？');
    return r ? `つながり：${t(r.sourceNoteId)} — ${t(r.targetNoteId)}` : '（解除されたつながり）';
  }
  if (i.source.kind === 'concept') return `構想：${world.concepts.get(i.source.id ?? '')?.name ?? '（見つからない構想）'}`;
  const n = world.notes.get(i.source.id ?? '');
  if (!n) return '（ゴミ箱または削除された記憶）';
  return i.excerpt ? `「${i.excerpt.quote}」` : noteTitle(n, world.attachments.get(n.id));
}

/** The craft as stored, or a fresh one for a workshop that has never used its bench. */
export const craftOf = (w: Workspace): CraftState => w.craft ?? emptyCraft();

/**
 * Rev.2.3 03.1 / 04: the bench of a workshop, worked on in the studio. Materials and how to
 * combine them on one side; on the other what came out, always open to write in, with or without AI.
 */
export function CraftBench({ workspace }: { workspace: Workspace }) {
  const repo = useRepo();
  const notify = useNotify();
  const settings = useSettings();
  const { world, jumpTo } = useOcean();
  const craft = craftOf(workspace);
  const customRecipes = useLiveQuery(() => repo.db.creativeRecipes.toArray(), [repo]) ?? [];
  const customForms = useLiveQuery(() => repo.db.creativeForms.toArray(), [repo]) ?? [];
  const runs = useLiveQuery(() => repo.db.craftRuns.where('workspaceId').equals(workspace.id).sortBy('createdAt'), [repo, workspace.id]) ?? [];
  const [allIngredients, setAllIngredients] = useState(false);
  const [moreRecipes, setMoreRecipes] = useState(false);
  const [moreForms, setMoreForms] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [editing, setEditing] = useState<'recipe' | 'form' | null>(null);
  const [directions, setDirections] = useState<CreativeDirection[]>(['deepening', 'combination', 'transformation']);
  const [allProposals, setAllProposals] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  const [open, setOpen] = useState<{ runId: string; proposalId: string } | null>(null);
  const [removed, setRemoved] = useState<{ ingredient: CreativeIngredient; index: number } | null>(null);
  // 12.6: one may think first; AI proposals can be kept out of sight.
  const [hideAi, setHideAi] = useState(false);
  const recipes = [AUTO_RECIPE, ...BUILTIN_RECIPES, ...customRecipes.filter((r) => !r.archivedAt)];
  const forms = [...BUILTIN_FORMS, ...customForms.filter((f) => !f.archivedAt)];
  const recipe = recipes.find((r) => r.id === craft.recipeId) ?? BUILTIN_RECIPES[0];
  const form = formById(forms, craft.formId);
  const blocked = aiBlocked(settings.ai);
  const humanOnly = (craft.modeOverride ?? settings.creativeMode) === 'human';
  const needed = recipe.minimumIngredients ?? 1;
  const short = craft.ingredients.length < needed;
  // The state of the last time the AI was asked; what people write themselves has none to show.
  const run = runs.filter((r) => r.directions.length).at(-1);
  const running = runs.some((r) => r.status === 'running' || r.status === 'queued');

  const save = async (patch: Partial<CraftState>) => {
    const fresh = await repo.db.workspaces.get(workspace.id);
    if (fresh) await repo.put('workspace', { ...fresh, craft: { ...craftOf(fresh), ...patch } });
  };

  const remove = (index: number) => {
    setRemoved({ ingredient: craft.ingredients[index], index });
    void save({ ingredients: craft.ingredients.filter((_, i) => i !== index) });
  };

  const setRoles = (index: number, value: string) => {
    const roles = value
      .split(/[、,]/)
      .map((r) => r.trim())
      .filter(Boolean);
    void save({ ingredients: craft.ingredients.map((x, i) => (i === index ? { ...x, roles, roleConfirmedByHuman: true } : x)) });
  };

  /** 04.4: the snapshot is fixed at the press; only the listed materials are used (CRAFT-04). */
  const combine = async () => {
    if (!craft.ingredients.length) return notify('材料を一つ以上加えてください', 'error');
    const { snapshot, missing } = await snapshotOf(repo, craft.ingredients, recipe, form, craft.intent, []);
    if (!snapshot.ingredients.length) return notify('使える材料がありません（ゴミ箱の記憶は使いません）', 'error');
    if (missing) notify(`${missing}件の材料はゴミ箱にあるため使いませんでした`);
    const created = newRun(workspace.id, snapshot, directions, 'manual', settings.ai.llmModel);
    await repo.db.craftRuns.put(created);
    for (const i of snapshot.ingredients) if (i.source.kind === 'memory') await repo.db.creativeEvents.put({ id: uuid(), noteId: i.source.id, kind: 'used', key: created.id, at: created.createdAt });
    runCraft(repo, settings.ai, created.id).catch((e: unknown) => notify(e instanceof Error ? e.message : String(e), 'error'));
  };

  /** CRAFT-13: without AI the person writes the proposal; the same path to a concept follows. */
  const writeOwn = async () => {
    const { snapshot } = await snapshotOf(repo, craft.ingredients, recipe, form, craft.intent, []);
    const f = form ?? formById(forms, 'free')!;
    const at = new Date().toISOString();
    const lead = f.fields.find((x) => x.key === f.previewKey) ?? f.fields[0];
    const proposal: CreativeProposal = {
      id: uuid(),
      title: '',
      summary: '',
      form: f.id,
      direction: null,
      ingredientUses: snapshot.ingredients.map((i) => ({ ingredientId: i.id, role: i.roles.join('・') || '自由に使う', explanation: '' })),
      rationale: '',
      novelty: '',
      evidence: [],
      blocks: [{ id: uuid(), key: lead.key, label: lead.label, text: '', origin: 'human', locked: false, from: null }],
      openQuestions: [],
      firstAction: null,
      limitations: [],
      origin: 'human',
      status: 'proposal',
      acceptedConceptId: null,
      parentProposalId: null,
      createdAt: at,
    };
    const created: CraftRun = { ...newRun(workspace.id, snapshot, [], 'manual', null), proposals: [proposal] };
    // Set first: the card mounts as soon as the record is stored, and takes the cursor then.
    setFresh(proposal.id);
    await repo.db.craftRuns.put(created);
  };

  const shown = allIngredients ? craft.ingredients : craft.ingredients.slice(0, SHOWN_INGREDIENTS);
  // Everything that came out of this bench stays in sight, whichever time it was made.
  const every = openProposals(runs);
  const proposals = every.filter(({ p }) => !(hideAi && p.origin === 'ai'));
  const portal = (node: React.ReactNode) => createPortal(node, document.body);

  return (
    <section className="bench bench-inline ui" aria-label={`作業台 ${workspace.name}`}>
      <header className="bench-head">
        <h2>作業台：{workspace.name}</h2>
        <button type="button" className="link small" onClick={() => jumpTo(`workspace:${workspace.id}`, { focus: false })}>
          思考空間の作業場を見る
        </button>
        {!blocked && (
          <select className="bench-mode" aria-label="この作業場での AI の関わり方" value={craft.modeOverride ?? ''} onChange={(e) => void save({ modeOverride: (e.target.value || null) as CraftState['modeOverride'] })}>
            <option value="">AI の関わり方：全体の設定どおり</option>
            <option value="human">人間中心（頼んだときだけ）</option>
            <option value="collaboration">共同創作</option>
          </select>
        )}
      </header>

      <div className="bench-columns">
      <div className="bench-side">
      <div className="bench-row">
        <h3>1. 材料（{craft.ingredients.length}）</h3>
        <ul className="ingredients">
          {shown.map((i, index) => (
            <li key={i.id} className="ingredient">
              <button type="button" className="link ingredient-name" onClick={() => i.source.kind === 'memory' && i.source.id && jumpTo(`memory:${i.source.id}`, { focus: false })} title="元の記憶へ">
                {ingredientLabel(world, i)}
              </button>
              {!blocked && <label className="check small" title="この材料を必ず使う（使えなかったときは理由が示されます）">
                <input type="checkbox" checked={!!i.required} onChange={(e) => void save({ ingredients: craft.ingredients.map((x, k) => (k === index ? { ...x, required: e.target.checked } : x)) })} />
                必ず
              </label>}
              <input className="ingredient-roles" aria-label="この材料の役割（自由に。読点で区切る）" placeholder="役割：自由に使う" defaultValue={i.roles.join('、')} key={`${i.id}${i.roles.join()}`} onBlur={(e) => e.target.value !== i.roles.join('、') && setRoles(index, e.target.value)} />
              <button type="button" className="icon-button small" aria-label="材料から外す（元の記憶は消えません）" onClick={() => remove(index)}>
                ×
              </button>
            </li>
          ))}
          <li>
            <button type="button" onClick={() => setSheet(true)}>
              ＋ 材料を加える
            </button>
          </li>
        </ul>
        {craft.ingredients.length > SHOWN_INGREDIENTS && (
          <button type="button" className="link small" onClick={() => setAllIngredients(!allIngredients)}>
            {allIngredients ? '少なく表示' : `すべて表示（${craft.ingredients.length}）`}
          </button>
        )}
        {removed && (
          <button
            type="button"
            className="link small"
            onClick={() => {
              const next = [...craft.ingredients];
              next.splice(removed.index, 0, removed.ingredient);
              void save({ ingredients: next });
              setRemoved(null);
            }}
          >
            外した材料を戻す
          </button>
        )}
      </div>

      <div className="bench-row">
        <h3>2. 組み合わせ方</h3>
        <div className="choices" role="radiogroup" aria-label="組み合わせ方（思考レシピ）">
          {recipes
            .filter((r) => moreRecipes || QUICK_RECIPES.includes(r.id) || r.id === recipe.id)
            .map((r) => (
              <button key={r.id} type="button" role="radio" aria-checked={r.id === recipe.id} className={r.id === recipe.id ? 'chosen' : ''} title={r.description} onClick={() => void save({ recipeId: r.id, recipeVersion: r.version })}>
                {r.name}
              </button>
            ))}
          <button type="button" className="link small" onClick={() => setMoreRecipes(!moreRecipes)} aria-expanded={moreRecipes}>
            {moreRecipes ? '閉じる' : 'ほかの方法'}
          </button>
          {moreRecipes && (
            <button type="button" className="link small" onClick={() => setEditing('recipe')}>
              レシピを作る
            </button>
          )}
        </div>
        <p className="bench-hint">{recipe.description}</p>
        {short && craft.ingredients.length > 0 && <p className="bench-hint unmet">「{recipe.name}」には材料が{needed}件以上必要です。「＋ 材料を加える」の候補から関連する記憶を加えるか、拡張・反転・具体化など 1 件でできる方法を選べます。</p>}
      </div>

      <div className="bench-row">
        <h3>3. どんな形に？</h3>
        <div className="choices" role="radiogroup" aria-label="創作の形式">
          <button type="button" role="radio" aria-checked={!form} className={!form ? 'chosen' : ''} onClick={() => void save({ formId: null })}>
            おまかせ
          </button>
          {forms
            .filter((f) => moreForms || QUICK_FORMS.includes(f.id) || f.id === form?.id)
            .map((f) => (
              <button key={f.id} type="button" role="radio" aria-checked={f.id === form?.id} className={f.id === form?.id ? 'chosen' : ''} onClick={() => void save({ formId: f.id })}>
                {f.name}
              </button>
            ))}
          <button type="button" className="link small" onClick={() => setMoreForms(!moreForms)} aria-expanded={moreForms}>
            {moreForms ? '閉じる' : 'ほかの形式'}
          </button>
          {moreForms && (
            <button type="button" className="link small" onClick={() => setEditing('form')}>
              形式を作る
            </button>
          )}
        </div>
        <input className="bench-intent" aria-label="こうしたい（任意）" placeholder="こうしたい（任意）：例「感情を風景に変える」「SF にしない」" defaultValue={craft.intent} key={`intent${workspace.rev}`} onBlur={(e) => e.target.value !== craft.intent && void save({ intent: e.target.value })} />
      </div>

      {blocked ? (
        <p className="muted small">組み合わせ方と形は考えるための手がかりです。右の「生まれた可能性」に自分で書けます。AI に案を出してもらうには：{blocked}</p>
      ) : (
        <div className="bench-row bench-actions">
          <h3>4. AI に案を出してもらう</h3>
          {DIRECTIONS.map(([d, name, hint]) => (
            <label key={d} className="check small" title={hint}>
              <input type="checkbox" checked={directions.includes(d)} onChange={(e) => setDirections(e.target.checked ? [...directions, d] : directions.filter((x) => x !== d))} /> {name}
            </label>
          ))}
          <button type="button" className="primary" disabled={!directions.length || !craft.ingredients.length || short || running} onClick={() => void combine()}>
            組み合わせる
          </button>
          <span className="muted small">{humanOnly ? `${settings.ai.llmModel}・このボタンを押したときだけ使います` : settings.ai.llmModel}</span>
        </div>
      )}
      </div>

      <div className="bench-results" aria-live="polite">
        <div className="bench-results-head">
          <h3>生まれた可能性（{proposals.length}）</h3>
          <button type="button" className="primary" onClick={() => void writeOwn().catch((e: unknown) => notify(describeStorageError(e), 'error'))}>
            ＋ 可能性を書く
          </button>
          {every.some(({ p }) => p.origin === 'ai') && (
            <button type="button" className="link small" onClick={() => setHideAi(!hideAi)} aria-pressed={hideAi}>
              {hideAi ? 'AI の案を表示' : 'AI の案を隠す'}
            </button>
          )}
          {run && (run.status === 'running' || run.status === 'queued') && (
            <button type="button" className="link small" onClick={() => void cancelCraft(repo, run.id)}>
              AI の生成をやめる
            </button>
          )}
        </div>
        {run && <RunStatusLine run={run} onRetry={(d) => runCraft(repo, settings.ai, run.id, [d]).catch((e: unknown) => notify(e instanceof Error ? e.message : String(e), 'error'))} />}
        {!proposals.length && <p className="muted">材料を眺めて思いついたことを「＋ 可能性を書く」で残せます。いくつでも並べられ、書いたものはそのまま保存されます。</p>}
        <div className="proposals">
          {(allProposals ? proposals : proposals.slice(0, SHOWN_PROPOSALS)).map(({ p, run: r }) => (
            <ProposalCard key={p.id} p={p} run={r} workspaceId={workspace.id} autoFocus={p.id === fresh} onOpen={() => setOpen({ runId: r.id, proposalId: p.id })} />
          ))}
        </div>
        {proposals.length > SHOWN_PROPOSALS && (
          <button type="button" className="link small" onClick={() => setAllProposals(!allProposals)}>
            {allProposals ? '少なく表示' : `すべて表示（${proposals.length}）`}
          </button>
        )}
      </div>
      </div>

      {sheet && portal(<IngredientSheet workspace={workspace} onClose={() => setSheet(false)} />)}
      {open && portal(<ProposalPanel workspace={workspace} runId={open.runId} proposalId={open.proposalId} onOpen={setOpen} onClose={() => setOpen(null)} />)}
      {editing === 'recipe' && portal(<RecipeEditor onClose={() => setEditing(null)} onSaved={(id, version) => void save({ recipeId: id, recipeVersion: version })} />)}
      {editing === 'form' && portal(<FormEditor onClose={() => setEditing(null)} onSaved={(id) => void save({ formId: id })} />)}
    </section>
  );
}

function RunStatusLine({ run, onRetry }: { run: CraftRun; onRetry(d: CreativeDirection): void }) {
  const name = (d: CreativeDirection) => DIRECTIONS.find(([k]) => k === d)?.[1] ?? d;
  const dupes = run.proposals.filter((p) => p.duplicateOf).length;
  return (
    <p className="small run-status">
      {run.directions.map((d) => (
        <span key={d.direction} className="run-direction">
          {name(d.direction)}：{{ queued: '待機中', running: '生成中…', succeeded: '完了', failed: '失敗', cancelled: '取りやめ' }[d.status]}
          {/* One direction at a time: a retry waits until the run is no longer generating. */}
          {d.status === 'failed' && run.status !== 'running' && (
            <>
              {d.error && <span className="muted">（{d.error}）</span>}{' '}
              <button type="button" className="link small" onClick={() => onRetry(d.direction)}>
                この方向だけ再試行
              </button>
            </>
          )}
        </span>
      ))}
      {run.status === 'blocked' && <span>AI を使えません（設定を確認してください）</span>}
      {!!dupes && <span className="muted">言い回しだけが違う案を{dupes}件まとめました</span>}
    </p>
  );
}

/** One possibility. The person's own is written right here; an AI one is read, and edited as a branch. */
function ProposalCard({ p, run, workspaceId, autoFocus, onOpen }: { p: CreativeProposal; run: CraftRun; workspaceId: string; autoFocus: boolean; onOpen(): void }) {
  const repo = useRepo();
  const notify = useNotify();
  const { world, jumpTo } = useOcean();
  const direction = DIRECTIONS.find(([k]) => k === p.direction)?.[1];
  const formName = BUILTIN_FORMS.find((f) => f.id === p.form)?.name ?? run.input.form?.name ?? p.form;
  const own = p.origin === 'human' && p.status !== 'accepted';
  const set = (change: Partial<CreativeProposal>) => void patchProposal(repo, run.id, p.id, (x) => ({ ...x, ...change })).catch((e: unknown) => notify(describeStorageError(e), 'error'));
  const uses = p.ingredientUses.slice(0, 3).map((u) => {
    const i = run.input.ingredients.find((x) => x.id === u.ingredientId);
    return i ? ingredientLabel(world, i).slice(0, 14) : '？';
  });
  const grow = async () => {
    const concept = await growProposal(repo, run.id, p.id, workspaceId);
    if (!concept) return notify('題名か、どんな可能性かを一行書いてから育ててください', 'error');
    notify(`「${concept.name}」を構想スタジオの「進めている構想」に加えました`);
  };
  return (
    <article className={`proposal${p.status === 'accepted' ? ' accepted' : ''}`} aria-label={p.title || '無題の案'}>
      {own ? (
        <>
          <AutoField className="proposal-title" value={p.title} placeholder="題名（あとからでも）" aria-label="題名" autoFocus={autoFocus} onSave={(title) => set({ title })} />
          <AutoField className="proposal-text" value={p.summary} rows={3} placeholder="どんな可能性か" aria-label="どんな可能性か" onSave={(summary) => set({ summary })} />
        </>
      ) : (
        <>
          <h4>{p.title || '（無題）'}</h4>
          <p className="proposal-core">{p.summary || 'まだ書かれていません'}</p>
        </>
      )}
      <p className="proposal-meta">
        {direction ?? '自分の案'}・{formName}
        {p.origin === 'ai' ? '・AIの案' : ''}
        {p.status === 'stale' ? '・材料が更新されています' : p.status === 'accepted' ? '・育成中' : p.status === 'paused' ? '・保留' : ''}
        {!!uses.length && `・材料：${uses.join(' / ')}`}
      </p>
      <div className="row">
        {p.status === 'accepted' && p.acceptedConceptId ? (
          <button type="button" onClick={() => jumpTo(`concept:${p.acceptedConceptId}`)}>
            構想を開く
          </button>
        ) : (
          <button type="button" onClick={() => void grow().catch((e: unknown) => notify(describeStorageError(e), 'error'))}>
            構想として育てる
          </button>
        )}
        <button type="button" className="link small" onClick={onOpen}>
          詳しく
        </button>
        {own && (
          <button type="button" className="link small" onClick={() => (set({ status: 'dismissed' }), notify('可能性を外しました', 'info', { label: '元に戻す', run: () => set({ status: 'proposal' }) }))}>
            外す
          </button>
        )}
      </div>
    </article>
  );
}
