import {
  AUTO_RECIPE,
  RELATION_LABELS,
  relationKind,
  BUILTIN_FORMS,
  BUILTIN_RECIPES,
  CREATIVE_PROMPT_VERSION,
  CraftOutputError,
  craftPrompt,
  creativeProfilePrompt,
  discoveryPools,
  ingredientSets,
  nearDuplicate,
  nextSeed,
  parseCraft,
  parseCreativeProfile,
  runInputHash,
  runStatus,
  setKey,
  uuid,
} from '@shiori/core';
import type { AiSettings, Concept, CraftRun, CraftSnapshot, CreativeDirection, CreativeForm, CreativeIngredient, CreativeProfile, CreativeProposal, CreativeRecipe, Note, Settings } from '@shiori/core';
import type { CreativeEvent, Repo } from '@shiori/storage';
import { BlockedError, OllamaAdapter, TransientError } from './engine';

export { BlockedError };

/** What the AI may not do with the settings as they are; null when it may run. */
export function aiBlocked(ai: AiSettings): string | null {
  if (!ai.enabled) return 'AI は使わない設定です（設定 → ローカル AI）。手動でも案を書けます。';
  if (!ai.llmModel) return 'モデルが未設定です（設定 → ローカル AI）。';
  return null;
}

function adapter(ai: AiSettings) {
  const reason = aiBlocked(ai);
  if (reason) throw new BlockedError(reason);
  return new OllamaAdapter(ai.endpoint, ai.llmModel, null);
}

export async function allRecipes(repo: Repo): Promise<CreativeRecipe[]> {
  return [AUTO_RECIPE, ...BUILTIN_RECIPES, ...(await repo.db.creativeRecipes.toArray())];
}

export async function allForms(repo: Repo): Promise<CreativeForm[]> {
  return [...BUILTIN_FORMS, ...(await repo.db.creativeForms.toArray())];
}

/** The text a material stands for, taken from the record as it is now (04.1). */
export async function ingredientContent(repo: Repo, i: CreativeIngredient): Promise<string | null> {
  if (i.source.kind === 'text') return i.text?.trim() || null;
  if (i.source.kind === 'relation') {
    const r = await repo.db.relations.get(i.source.id ?? '');
    if (!r || r.status === 'removed') return null;
    const [a, b] = await repo.db.notes.bulkGet([r.sourceNoteId, r.targetNoteId]);
    if (!a || !b || a.deletedAt || b.deletedAt) return null;
    return `次の二つの記憶のつながり（${RELATION_LABELS[relationKind(r.type)]}）${r.reason ? `：${r.reason}` : ''}\n- ${a.body.slice(0, 600)}\n- ${b.body.slice(0, 600)}`;
  }
  if (i.source.kind === 'concept') {
    const c = await repo.db.concepts.get(i.source.id ?? '');
    if (!c || c.deletedAt) return null;
    return [c.name, c.summary, ...(c.blocks ?? []).map((b) => `${b.label}: ${b.text}`)].filter(Boolean).join('\n');
  }
  const n = await repo.db.notes.get(i.source.id ?? '');
  // A trashed note is never sent for new work (04.1).
  if (!n || n.deletedAt) return null;
  // 04.3: an excerpt keeps the words it was taken as, even after the note is rewritten.
  return i.excerpt ? i.excerpt.quote : n.body;
}

/** Freezes what a craft is made from; materials that no longer exist are left out and reported. */
export async function snapshotOf(repo: Repo, ingredients: CreativeIngredient[], recipe: CreativeRecipe, form: CreativeForm | null, intent: string, lockedBlocks: CraftSnapshot['lockedBlocks']): Promise<{ snapshot: CraftSnapshot; missing: number }> {
  const out: CraftSnapshot['ingredients'] = [];
  let missing = 0;
  for (const i of ingredients) {
    const content = await ingredientContent(repo, i);
    if (content === null) missing++;
    else out.push({ ...i, content });
  }
  return { snapshot: { ingredients: out, recipe, form, intent, lockedBlocks }, missing };
}

const controllers = new Map<string, AbortController>();
/** 15.2: a request that never answers (sleep, a dropped connection) fails instead of waiting forever. */
const REQUEST_TIMEOUT_MS = 20 * 60_000;

export function newRun(workspaceId: string | null, snapshot: CraftSnapshot, directions: CreativeDirection[], trigger: CraftRun['trigger'], modelId: string | null): CraftRun {
  return {
    id: uuid(),
    workspaceId,
    trigger,
    input: snapshot,
    inputHash: runInputHash(snapshot),
    directions: directions.map((direction) => ({ direction, status: 'queued', error: null })),
    status: directions.length ? 'queued' : 'succeeded',
    proposals: [],
    modelId,
    promptVersion: CREATIVE_PROMPT_VERSION,
    createdAt: new Date().toISOString(),
    completedAt: directions.length ? null : new Date().toISOString(),
  };
}

const errorText = (e: unknown) => (e instanceof CraftOutputError ? `出力が条件を満たしませんでした（${e.message}）` : e instanceof Error ? e.message : String(e));

/**
 * 09.1: each direction is its own request with nothing from the others in it. One model call
 * at a time. A result arriving after the run was cancelled is thrown away (AI-09), and a
 * proposal from text that changed meanwhile is kept only as stale (AI-07).
 */
export async function runCraft(repo: Repo, ai: AiSettings, runId: string, only?: CreativeDirection[]): Promise<void> {
  const model = adapter(ai);
  const forms = await allForms(repo);
  const own = new AbortController();
  controllers.get(runId)?.abort();
  controllers.set(runId, own);
  const update = async (fn: (r: CraftRun) => CraftRun | null) => {
    await repo.db.transaction('rw', repo.db.craftRuns, async () => {
      const r = await repo.db.craftRuns.get(runId);
      const next = r && fn(r);
      if (next) await repo.db.craftRuns.put(next);
    });
  };
  try {
    const run = await repo.db.craftRuns.get(runId);
    if (!run) return;
    for (const { direction, status } of run.directions) {
      if (only ? !only.includes(direction) : status === 'succeeded') continue;
      if (own.signal.aborted) break;
      await update((r) => ({ ...r, status: 'running', directions: r.directions.map((d) => (d.direction === direction ? { ...d, status: 'running', error: null } : d)) }));
      let proposal: CreativeProposal | null = null;
      let error: string | null = null;
      const prompt = craftPrompt(run.input, direction, forms);
      // Invalid output is repaired at most once (13.4); transient errors follow the existing short back-off.
      for (let attempt = 0; attempt < 2 && !proposal; attempt++) {
        try {
          const signal = AbortSignal.any([own.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]);
          const raw = await model.generateStructured(attempt ? { ...prompt, prompt: `${prompt.prompt}\n\n前回の出力は条件を満たしませんでした（${error}）。材料の本文にある言葉だけを引用し、指定の JSON で出し直してください。` } : prompt, signal);
          proposal = parseCraft(raw, run.input, direction, forms, { proposal: uuid(), block: uuid }, new Date().toISOString());
        } catch (caught) {
          if (own.signal.aborted || caught instanceof BlockedError) throw caught;
          const e = (caught as Error).name === 'TimeoutError' ? new TransientError('モデルが時間内に応答しませんでした') : caught;
          error = errorText(e);
          if (e instanceof TransientError) await new Promise((r) => setTimeout(r, 2000));
        }
      }
      if (proposal) {
        for (const i of run.input.ingredients) {
          if (i.source.kind !== 'memory') continue;
          const n = await repo.db.notes.get(i.source.id ?? '');
          if (!n || n.rev !== i.source.revisionId) proposal = { ...proposal, status: 'stale' };
        }
      }
      await update((r) => {
        if (r.status === 'cancelled') return null;
        const dup = proposal && r.proposals.find((p) => nearDuplicate(p, proposal!));
        const proposals = proposal ? [...r.proposals, { ...proposal, duplicateOf: dup?.id ?? null }] : r.proposals;
        const directions = r.directions.map((d) => (d.direction === direction ? { ...d, status: proposal ? ('succeeded' as const) : ('failed' as const), error: proposal ? null : error } : d));
        return { ...r, proposals, directions, status: runStatus(directions) };
      });
    }
  } catch (e) {
    const cancelled = (e as Error).name === 'AbortError';
    const blocked = e instanceof BlockedError;
    await update((r) => {
      if (r.status === 'cancelled') return null;
      const directions = r.directions.map((d) => (d.status === 'running' || d.status === 'queued' ? { ...d, status: cancelled ? ('cancelled' as const) : ('failed' as const), error: cancelled ? null : errorText(e) } : d));
      return { ...r, directions, status: blocked ? 'blocked' : runStatus(directions) };
    });
    if (!cancelled) throw e;
  } finally {
    if (controllers.get(runId) === own) controllers.delete(runId);
    await update((r) => (r.completedAt || r.status === 'running' ? null : { ...r, completedAt: new Date().toISOString() }));
  }
}

/** Stops a craft. A request already sent to the model may still finish there; its answer is dropped. */
export async function cancelCraft(repo: Repo, runId: string) {
  controllers.get(runId)?.abort();
  const r = await repo.db.craftRuns.get(runId);
  if (r && (r.status === 'running' || r.status === 'queued')) {
    const directions = r.directions.map((d) => (d.status === 'running' || d.status === 'queued' ? { ...d, status: 'cancelled' as const } : d));
    await repo.db.craftRuns.put({ ...r, directions, status: 'cancelled', completedAt: new Date().toISOString() });
  }
}

/** 07: creative attributes of one note, kept against its revision; a changed note makes it stale. */
export async function profileNote(repo: Repo, ai: AiSettings, note: Note): Promise<CreativeProfile> {
  const model = adapter(ai);
  const names = (await repo.db.attachments.where('noteId').equals(note.id).toArray()).map((a) => a.name);
  const prompt = creativeProfilePrompt(note, names);
  let last: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const profile = parseCreativeProfile(await model.generateStructured(prompt), note, ai.llmModel, new Date().toISOString(), uuid);
      const current = await repo.db.notes.get(note.id);
      if (current?.rev !== note.rev) profile.status = 'stale';
      await repo.db.creativeProfiles.put(profile);
      return profile;
    } catch (e) {
      if (!(e instanceof CraftOutputError) && !(e instanceof SyntaxError)) throw e;
      last = e;
    }
  }
  throw last;
}

/* ---------- discovery (08) ---------- */

/** 11.6: at most three new proposals a day by default; unread ones above the limit hold the rest back. */
export const DISCOVERY_LIMITS = { perSession: 3, perDay: 3, unread: 12 };
const PACE_MS = { standard: 10 * 60_000, low: 60 * 60_000 };
const FIRST_DELAY_MS = 90_000;

async function event(repo: Repo, e: Omit<CreativeEvent, 'id' | 'at'>) {
  await repo.db.creativeEvents.put({ ...e, id: uuid(), at: new Date().toISOString() });
}

/** Unread AI proposals in the harbor: not opened, not decided. */
export async function unreadProposals(repo: Repo): Promise<Concept[]> {
  const opened = new Set((await repo.db.creativeEvents.where('kind').equals('opened').toArray()).map((e) => e.key));
  return (await repo.db.concepts.toArray()).filter((c) => !c.deletedAt && c.status === 'candidate' && c.origin === 'ai' && !!c.form && !opened.has(c.id));
}

export interface DiscoveryOutcome {
  kind: 'proposed' | 'nothing' | 'deferred' | 'blocked';
  message: string;
  conceptId?: string;
}

const POOL_RECIPE: Record<string, string> = { complement: 'complement', distant: 'analogy', related: 'fusion', dormant: 'fusion', seed: 'expansion' };

/**
 * One round of 08.3 for one seed. Fewer sets and directions are tried than the spec's initial
 * values because a local 14B model takes minutes per request (DECISIONS: Rev.2.3).
 */
export async function discoverOnce(repo: Repo, settings: Settings, sessionCount: number, isBusy: () => boolean): Promise<DiscoveryOutcome> {
  const blocked = aiBlocked(settings.ai);
  if (blocked) return { kind: 'blocked', message: blocked };
  if (settings.creativeMode !== 'discovery') return { kind: 'blocked', message: 'AI に探索させる設定ではありません' };
  if (sessionCount >= DISCOVERY_LIMITS.perSession) return { kind: 'deferred', message: 'この起動中の探索の上限に達しました' };
  const today = new Date().toISOString().slice(0, 10);
  const explored = await repo.db.creativeEvents.where('kind').equals('explored').toArray();
  const discoveryRuns = (await repo.db.craftRuns.toArray()).filter((r) => r.trigger === 'discovery');
  if (discoveryRuns.filter((r) => r.createdAt.startsWith(today) && r.proposals.length).length >= DISCOVERY_LIMITS.perDay) return { kind: 'deferred', message: '今日の新しい提案の上限に達しました' };
  if ((await unreadProposals(repo)).length >= DISCOVERY_LIMITS.unread) return { kind: 'deferred', message: '未読の提案が上限に達しているため、探索を保留しています' };

  const notes = (await repo.db.notes.toArray()).filter((n) => !n.deletedAt);
  const excluded = new Set(settings.excludedNoteIds);
  const lastExplored = new Map<string, string>();
  for (const e of explored) if (e.noteId && (lastExplored.get(e.noteId) ?? '') < e.at) lastExplored.set(e.noteId, e.at);
  const seed = nextSeed(notes, lastExplored, excluded);
  if (!seed) return { kind: 'nothing', message: '探索できる記憶がありません' };
  let seedProfile = await repo.db.creativeProfiles.get(seed.id);
  if (!seedProfile || seedProfile.revisionId !== seed.rev) seedProfile = await profileNote(repo, settings.ai, seed);
  const profiles = new Map((await repo.db.creativeProfiles.toArray()).filter((p) => p.status === 'current' && notes.some((n) => n.id === p.noteId && n.rev === p.revisionId)).map((p) => [p.noteId, p]));
  const used = new Map<string, string>();
  for (const e of await repo.db.creativeEvents.where('kind').anyOf('used', 'explored').toArray()) if (e.noteId && (used.get(e.noteId) ?? '') < e.at) used.set(e.noteId, e.at);
  const links = (await repo.db.relations.toArray()).filter((r) => r.status !== 'removed').map((r) => [r.sourceNoteId, r.targetNoteId] as [string, string]);
  const pools = discoveryPools({ seed, notes, profiles, links, lastUsed: used, excluded, now: new Date() });
  const refused = new Set((await repo.db.creativeEvents.where('kind').equals('refused-set').toArray()).map((e) => e.key));
  const byId = new Map(notes.map((n) => [n.id, n]));
  const sets = ingredientSets(seed.id, pools, (ids) => refused.has(setKey(ids.map((id) => byId.get(id)!).filter(Boolean))));
  await event(repo, { noteId: seed.id, kind: 'explored', key: null });
  // 11.7: the same materials at the same revisions, recipe, form, direction, model and prompt are not tried twice.
  const at = new Date().toISOString();
  let run: CraftRun | null = null;
  let chosen: (typeof sets)[number] | null = null;
  for (const candidate of sets) {
    const recipe = BUILTIN_RECIPES.find((r) => r.id === POOL_RECIPE[candidate.pool])!;
    const ingredients: CreativeIngredient[] = candidate.ids.map((id) => ({ id: uuid(), source: { kind: 'memory', id, revisionId: byId.get(id)!.rev }, roles: [], roleConfirmedByHuman: false, addedBy: 'ai', createdAt: at }));
    const { snapshot } = await snapshotOf(repo, ingredients, recipe, null, '', []);
    const direction: CreativeDirection = candidate.pool === 'distant' ? 'transformation' : candidate.pool === 'seed' ? 'deepening' : 'combination';
    const next = newRun(null, snapshot, [direction], 'discovery', settings.ai.llmModel);
    const tried = discoveryRuns.some((r) => r.inputHash === next.inputHash && r.modelId === next.modelId && r.promptVersion === next.promptVersion && r.directions[0]?.direction === direction);
    if (tried) continue;
    run = next;
    chosen = candidate;
    break;
  }
  if (!run || !chosen) return { kind: 'nothing', message: '新しく試せる組み合わせが見つかりませんでした' };
  await repo.db.craftRuns.put(run);
  await runCraft(repo, settings.ai, run.id);
  const done = await repo.db.craftRuns.get(run.id);
  const proposal = done?.proposals.find((p) => p.status === 'proposal' && !p.duplicateOf);
  if (!proposal) return { kind: 'nothing', message: done?.directions[0]?.error ?? '使える案になりませんでした' };
  // 08.1 / DISC-06: nothing new appears while the person is typing, converting or moving.
  for (let waited = 0; isBusy() && waited < 10 * 60_000; waited += 2000) await new Promise((r) => setTimeout(r, 2000));
  const concept = await adoptProposal(repo, run.id, proposal.id, 'candidate');
  for (const id of chosen.ids) await event(repo, { noteId: id, kind: 'used', key: run.id });
  return { kind: 'proposed', message: `「${proposal.title}」を構想・創作準備に置きました`, conceptId: concept?.id };
}

/**
 * The one way a proposal becomes a concept: in a single transaction the run is marked so that
 * pressing twice never makes two concepts (GO-01/02). 'candidate' keeps an AI proposal unadopted.
 */
export async function adoptProposal(repo: Repo, runId: string, proposalId: string, status: 'growing' | 'candidate', workspaceId: string | null = null): Promise<Concept | null> {
  // The concept id is reserved on the run first, so a second press finds it instead of making another.
  let reserved: { id: string; fresh: boolean; run: CraftRun; p: CreativeProposal } | null = null;
  await repo.db.transaction('rw', repo.db.craftRuns, async () => {
    const run = await repo.db.craftRuns.get(runId);
    const p = run?.proposals.find((x) => x.id === proposalId);
    if (!run || !p) return;
    if (p.acceptedConceptId) {
      reserved = { id: p.acceptedConceptId, fresh: false, run, p };
      return;
    }
    const id = uuid();
    await repo.db.craftRuns.put({ ...run, proposals: run.proposals.map((x) => (x.id === proposalId ? { ...x, status: status === 'growing' ? 'accepted' : x.status, acceptedConceptId: id } : x)) });
    reserved = { id, fresh: true, run, p };
  });
  const r = reserved as { id: string; fresh: boolean; run: CraftRun; p: CreativeProposal } | null;
  if (!r) return null;
  const existing = await repo.db.concepts.get(r.id);
  if (existing || !r.fresh) return existing ?? null;
  const { run, p } = r;
  const sourceNoteIds = [...new Set(run.input.ingredients.filter((i) => i.source.kind === 'memory' && i.source.id).map((i) => i.source.id!))];
  return repo.createConcept({
    id: r.id,
    name: p.title,
    summary: p.summary,
    sourceNoteIds,
    sourceWorkspaceId: workspaceId ?? run.workspaceId,
    status,
    origin: p.origin === 'ai' ? 'ai' : 'human',
    form: p.form,
    blocks: p.blocks.map((b) => ({ ...b, locked: false })),
    firstAction: p.firstAction,
    openQuestions: p.openQuestions,
    creative: {
      runId,
      proposalId,
      direction: p.direction,
      recipe: { id: run.input.recipe.id, version: run.input.recipe.version, name: run.input.recipe.name },
      ingredientUses: p.ingredientUses,
      rationale: p.rationale,
      novelty: p.novelty,
      evidence: p.evidence,
      limitations: p.limitations,
      modelId: p.origin === 'ai' ? run.modelId : null,
    },
  });
}

/** Runs discovery in the background while this tab is open and allowed; returns a stop function. */
export function startDiscovery(repo: Repo, settings: Settings, isBusy: () => boolean, onOutcome: (o: DiscoveryOutcome) => void): () => void {
  if (settings.creativeMode !== 'discovery' || aiBlocked(settings.ai) || settings.discoveryPace === 'manual') return () => {};
  let stopped = false;
  let count = 0;
  let timer = 0;
  const tick = async () => {
    if (stopped) return;
    try {
      const outcome = await discoverOnce(repo, settings, count, isBusy);
      if (outcome.kind === 'proposed') count++;
      if (!stopped) onOutcome(outcome);
    } catch (e) {
      if (!stopped) onOutcome({ kind: 'blocked', message: errorText(e) });
    }
    if (!stopped) timer = window.setTimeout(() => void tick(), PACE_MS[settings.discoveryPace === 'low' ? 'low' : 'standard']);
  };
  timer = window.setTimeout(() => void tick(), FIRST_DELAY_MS);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

/** A craft left running by a closed or reloaded tab is marked as interrupted; its finished directions stay. */
export async function recoverRuns(repo: Repo) {
  for (const r of await repo.db.craftRuns.where('status').anyOf('running', 'queued').toArray()) {
    if (controllers.has(r.id)) continue;
    const directions = r.directions.map((d) => (d.status === 'running' || d.status === 'queued' ? { ...d, status: 'failed' as const, error: '画面を閉じたか再読み込みしたため中断しました' } : d));
    await repo.db.craftRuns.put({ ...r, directions, status: runStatus(directions), completedAt: new Date().toISOString() });
  }
}

/**
 * 15.4 / 19.1 transformForm: the concept as one material, its locked blocks kept, made again in
 * another form. The result is a new unadopted concept derived from the original, which is untouched.
 */
export async function transformConcept(repo: Repo, ai: AiSettings, concept: Concept, formId: string): Promise<Concept | null> {
  const forms = await allForms(repo);
  const form = forms.find((f) => f.id === formId) ?? null;
  const recipe = { ...BUILTIN_RECIPES.find((r) => r.id === 'free')!, transformation: '元の構想の核心を保ったまま、指定された形式で創作を始められる形に具体化する。未確定のことは無理に埋めない。' };
  const ingredient: CreativeIngredient = { id: uuid(), source: { kind: 'concept', id: concept.id, revisionId: concept.rev }, roles: ['元の構想'], roleConfirmedByHuman: true, required: true, addedBy: 'human', createdAt: new Date().toISOString() };
  const { snapshot } = await snapshotOf(repo, [ingredient], recipe, form, '', (concept.blocks ?? []).filter((b) => b.locked));
  const run = newRun(concept.sourceWorkspaceId, snapshot, ['deepening'], 'branch', ai.llmModel);
  await repo.db.craftRuns.put(run);
  await runCraft(repo, ai, run.id);
  const done = await repo.db.craftRuns.get(run.id);
  const proposal = done?.proposals.find((p) => p.status === 'proposal');
  if (!proposal) throw new Error(done?.directions[0]?.error ?? '形式を変えた案を作れませんでした');
  const made = await adoptProposal(repo, run.id, proposal.id, 'candidate', concept.sourceWorkspaceId);
  if (!made) return null;
  const derived = { ...made, sourceNoteIds: [...concept.sourceNoteIds], parentConceptId: concept.id, creative: { ...made.creative!, forkedFromRevisionId: concept.rev } };
  await repo.put('concept', derived);
  return derived;
}
