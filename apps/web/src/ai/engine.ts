import { fetchLocal } from '../app/desktop';
import {
  ModelOutputError,
  PROMPT_VERSION,
  RETRY_DELAYS_MS,
  bigrams,
  chunkText,
  conceptPrompt,
  dot,
  isLoopback,
  jaccard,
  jobKey,
  judgePrompt,
  l2normalize,
  pairKey,
  parseConcept,
  parseJudgement,
  parseProfile,
  profilePrompt,
  rrf,
  structuralText,
  uuid,
} from '@shiori/core';
import type { AiAdapter, AiCandidate, AiJob, AiSettings, ConceptDraft, Note, NoteProfile, NoteVector } from '@shiori/core';
import type { Repo } from '@shiori/storage';

/** Errors that retrying cannot fix: wrong address, missing model (11.4 "blocked"). */
export class BlockedError extends Error {}
export class TransientError extends Error {}

/**
 * Local model server (Ollama). Only loopback addresses are used, so note text
 * never leaves the machine (AI-02/03). Responses are treated as untrusted data.
 */
export class OllamaAdapter implements AiAdapter {
  constructor(
    private readonly endpoint: string,
    readonly llmModel: string,
    readonly embedModel: string | null,
  ) {
    if (!isLoopback(endpoint)) throw new BlockedError('AIの接続先はこのPC（localhost）のみ使えます。');
  }

  private async post(path: string, body: unknown, signal?: AbortSignal): Promise<unknown> {
    let response: Response;
    try {
      response = await fetchLocal(new URL(path, this.endpoint), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
    } catch (error) {
      if ((error as Error).name === 'AbortError') throw error;
      throw new TransientError('ローカルのモデルサーバーに接続できません。');
    }
    if (response.status === 404) throw new BlockedError('指定したモデルが見つかりません。モデル名を確認してください。');
    if (response.status >= 500 || response.status === 429) throw new TransientError(`モデルサーバーのエラー（${response.status}）`);
    if (!response.ok) throw new BlockedError(`モデルサーバーが要求を拒否しました（${response.status}）`);
    return response.json();
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    if (!this.embedModel) throw new BlockedError('埋め込みモデルが設定されていません。');
    const result = (await this.post('/api/embed', { model: this.embedModel, input: texts }, signal)) as { embeddings?: number[][] };
    if (!Array.isArray(result.embeddings) || result.embeddings.length !== texts.length) throw new ModelOutputError('embedding count mismatch');
    return result.embeddings.map((v) => {
      if (!v.every(Number.isFinite)) throw new ModelOutputError('embedding has invalid values');
      return l2normalize(v);
    });
  }

  async generateStructured(request: { system: string; prompt: string; schema: object }, signal?: AbortSignal): Promise<unknown> {
    const result = (await this.post(
      '/api/chat',
      {
        model: this.llmModel,
        messages: [
          { role: 'system', content: request.system },
          { role: 'user', content: request.prompt },
        ],
        format: request.schema,
        stream: false,
        think: false,
        options: { temperature: 0.2 },
      },
      signal,
    )) as { message?: { content?: string } };
    try {
      return JSON.parse(result.message?.content ?? '');
    } catch {
      throw new ModelOutputError('the model did not return JSON');
    }
  }
}

export async function listLocalModels(endpoint: string): Promise<string[]> {
  if (!isLoopback(endpoint)) throw new BlockedError('AIの接続先はこのPC（localhost）のみ使えます。');
  const response = await fetchLocal(new URL('/api/tags', endpoint));
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = (await response.json()) as { models?: { name: string }[] };
  return (data.models ?? []).map((m) => m.name);
}

// ---- status shown quietly in settings (11.4) ---------------------------------

export interface AiStatus {
  state: 'off' | 'idle' | 'working' | 'blocked' | 'error';
  message: string;
  queued: number;
  done: number;
}

let status: AiStatus = { state: 'off', message: '', queued: 0, done: 0 };
const listeners = new Set<() => void>();
const setStatus = (patch: Partial<AiStatus>) => {
  status = { ...status, ...patch };
  listeners.forEach((l) => l());
};
export const aiStatus = {
  get: () => status,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

// ---- retrieval ------------------------------------------------------------------

const lexicalCache = new Map<string, { rev: string; grams: Set<string> }>();
function gramsOf(note: Note) {
  const cached = lexicalCache.get(note.id);
  if (cached?.rev === note.rev) return cached.grams;
  const grams = bigrams(note.body);
  lexicalCache.set(note.id, { rev: note.rev, grams });
  return grams;
}

function bestMatch(query: number[], vectors: NoteVector[], self: string): Map<string, number> {
  const best = new Map<string, number>();
  for (const v of vectors) {
    if (v.noteId === self || v.values.length !== query.length) continue;
    const s = dot(query, v.values);
    if (s > (best.get(v.noteId) ?? -Infinity)) best.set(v.noteId, s);
  }
  return best;
}

const top = (scores: Map<string, number>, n: number) =>
  [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([id]) => id);

/** 11.1 step 4: a few dozen real candidates from several independent signals, never all pairs. */
async function retrieve(repo: Repo, note: Note, notes: Note[], ai: AiSettings): Promise<string[]> {
  const others = notes.filter((n) => n.id !== note.id && !n.deletedAt);
  const lexical = new Map<string, number>();
  const mine = gramsOf(note);
  for (const n of others) lexical.set(n.id, jaccard(mine, gramsOf(n)));
  // Rev.2.1 19.4 initial sizes: full text 20, wording embedding 30, structure embedding 30, cross-field 10.
  const lists: string[][] = [top(lexical, 20)];

  let structural: string[] = [];
  if (ai.embedModel) {
    const vectors = await repo.db.vectors.where('[kind+modelId]').equals(['semantic', ai.embedModel]).toArray();
    const own = vectors.filter((v) => v.noteId === note.id);
    const semanticScores = new Map<string, number>();
    for (const v of own) for (const [id, s] of bestMatch(v.values, vectors, note.id)) semanticScores.set(id, Math.max(s, semanticScores.get(id) ?? -Infinity));
    lists.push(top(semanticScores, 30));
    const structuralVectors = await repo.db.vectors.where('[kind+modelId]').equals(['structural', ai.embedModel]).toArray();
    const ownStructural = structuralVectors.find((v) => v.noteId === note.id);
    if (ownStructural) {
      const s = bestMatch(ownStructural.values, structuralVectors, note.id);
      structural = top(s, 30);
      lists.push(structural);
      // Far apart in wording but alike in structure: the cross-field ideas worth a look (up to 10).
      lists.push(
        [...s.entries()]
          .filter(([id]) => (lexical.get(id) ?? 0) < 0.05)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 10)
          .map(([id]) => id),
      );
    }
  }

  // Neighbours of what the user already linked by hand (8).
  const relations = await repo.db.relations.toArray();
  const linked = new Set(relations.filter((r) => r.status !== 'removed' && (r.sourceNoteId === note.id || r.targetNoteId === note.id)).map((r) => (r.sourceNoteId === note.id ? r.targetNoteId : r.sourceNoteId)));
  const twoHop = relations.filter((r) => r.status !== 'removed' && (linked.has(r.sourceNoteId) || linked.has(r.targetNoteId))).flatMap((r) => [r.sourceNoteId, r.targetNoteId]);
  lists.push([...new Set(twoHop)].filter((id) => id !== note.id && !linked.has(id)).slice(0, 8));

  // Same moment: written within a day of each other (10.2).
  const t = Date.parse(note.createdAt);
  lists.push(
    others
      .filter((n) => Math.abs(Date.parse(n.createdAt) - t) < 86_400_000)
      .slice(0, 8)
      .map((n) => n.id),
  );

  const fused = rrf(lists);
  const ranked = [...fused.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  // At least five from the structural list when there is one, so analogies are not crowded out.
  const picked = [...new Set([...structural.slice(0, 5), ...ranked])].filter((id) => !linked.has(id));
  return picked.slice(0, 40);
}

// ---- the job runner ----------------------------------------------------------------

const LEASE_MS = 3 * 60_000;
// 19.4 suggests 8–12 judgements per note. Measured on the development PC, one judgement by a local
// 14B model takes 2–3 minutes, so the best 5 are judged; the rest of the ranked list is not sent.
const JUDGE_LIMIT = 5;

async function analyze(repo: Repo, adapter: OllamaAdapter, ai: AiSettings, note: Note, signal: AbortSignal) {
  const now = () => new Date().toISOString();
  const attachments = await repo.db.attachments.where('noteId').equals(note.id).toArray();
  if (!note.body.trim()) {
    // Attachment-only: only names and types are known; nothing is "read" (11.1 step 1).
    await repo.db.profiles.put({ noteId: note.id, rev: note.rev, modelId: adapter.llmModel, promptVersion: PROMPT_VERSION, summary: null, purpose: null, problem: null, mechanism: null, constraints: [], questions: [], principles: [], inferences: [], evidence: [], createdAt: now() });
    return;
  }
  const prompt = profilePrompt(note, attachments.map((a) => a.name));
  let profile: NoteProfile;
  try {
    profile = parseProfile(await adapter.generateStructured(prompt, signal), note, adapter.llmModel, now());
  } catch (error) {
    if (!(error instanceof ModelOutputError)) throw error;
    // One repair attempt, then the job fails and is recorded (11.2).
    profile = parseProfile(await adapter.generateStructured(prompt, signal), note, adapter.llmModel, now());
  }

  if (adapter.embedModel) {
    const chunks = chunkText(note.body);
    const structural = structuralText(profile);
    const vectors = await adapter.embed([...chunks.map((c) => c.text), ...(structural ? [structural] : [])], signal);
    const rows: NoteVector[] = chunks.map((_, i) => ({ id: `semantic:${note.id}:${i}`, noteId: note.id, rev: note.rev, kind: 'semantic', modelId: adapter.embedModel!, dimension: vectors[i].length, values: vectors[i] }));
    if (structural) rows.push({ id: `structural:${note.id}:0`, noteId: note.id, rev: note.rev, kind: 'structural', modelId: adapter.embedModel, dimension: vectors.at(-1)!.length, values: vectors.at(-1)! });
    await repo.db.transaction('rw', repo.db.vectors, async () => {
      await repo.db.vectors.where('noteId').equals(note.id).delete();
      await repo.db.vectors.bulkPut(rows);
    });
  }
  await repo.db.profiles.put(profile);

  const notes = await repo.db.notes.toArray();
  const byId = new Map(notes.map((n) => [n.id, n]));
  const existing = await repo.db.candidates.where('sourceId').equals(note.id).or('targetId').equals(note.id).toArray();
  // A pair the user rejected for these same revisions is never proposed again (11.3).
  const seen = new Set(existing.filter((c) => c.status !== 'stale').map((c) => [c.sourceId, c.targetId].sort().join('|')));
  const ids = (await retrieve(repo, note, notes, ai)).filter((id) => !seen.has([note.id, id].sort().join('|'))).slice(0, JUDGE_LIMIT);
  for (const id of ids) {
    const other = byId.get(id);
    if (!other || signal.aborted) continue;
    const otherProfile = await repo.db.profiles.get(id);
    let candidate: AiCandidate | null = null;
    try {
      candidate = parseJudgement(await adapter.generateStructured(judgePrompt(note, other, profile, otherProfile?.rev === other.rev ? otherProfile : undefined), signal), note, other, adapter.llmModel, now(), uuid());
    } catch (error) {
      if (!(error instanceof ModelOutputError)) throw error;
      continue; // malformed judgement for one pair: skip it, keep the others
    }
    if (!candidate) continue;
    const duplicate = await repo.db.candidates.where('pairKey').equals(pairKey(candidate.sourceId, candidate.targetId, candidate.type)).first();
    if (duplicate && duplicate.status !== 'stale') continue;
    await repo.db.candidates.put(candidate);
  }
}

/** Queues analysis for every note whose current revision has not been analysed by this model (11.4). */
async function enqueue(repo: Repo, model: string) {
  const [notes, profiles, jobs] = await Promise.all([repo.db.notes.toArray(), repo.db.profiles.toArray(), repo.db.jobs.toArray()]);
  const analysed = new Map(profiles.map((p) => [p.noteId, p]));
  const keys = new Set(jobs.map((j) => j.key));
  const at = new Date().toISOString();
  const fresh: AiJob[] = [];
  for (const n of notes) {
    if (n.deletedAt) continue;
    const p = analysed.get(n.id);
    if (p && p.rev === n.rev && p.modelId === model && p.promptVersion === PROMPT_VERSION) continue;
    const key = jobKey(n.id, n.rev, model);
    if (keys.has(key)) continue;
    fresh.push({ id: uuid(), key, kind: 'analyze', noteId: n.id, rev: n.rev, status: 'queued', attempts: 0, nextRunAt: at, leaseUntil: null, errorCode: null, updatedAt: at });
  }
  if (fresh.length) await repo.db.jobs.bulkPut(fresh);
  // Candidates made from text that has since changed are stale and never auto-accepted.
  const live = new Map(notes.map((n) => [n.id, n.rev]));
  for (const c of await repo.db.candidates.where('status').equals('candidate').toArray()) {
    if (live.get(c.sourceId) !== c.sourceRevisionIds[0] || live.get(c.targetId) !== c.sourceRevisionIds[1]) await repo.db.candidates.update(c.id, { status: 'stale' });
  }
  // Jobs left running by a closed tab are picked up again once their lease expires.
  const now = Date.now();
  for (const j of jobs) if (j.status === 'running' && (!j.leaseUntil || Date.parse(j.leaseUntil) < now)) await repo.db.jobs.update(j.id, { status: 'queued', leaseUntil: null });
}

let controller: AbortController | null = null;

/**
 * Runs one job at a time while this tab is open and AI is enabled. Nothing
 * happens with the browser closed, and nothing here moves a note or the camera.
 */
export function startAiRunner(repo: Repo, ai: AiSettings): () => void {
  controller?.abort();
  if (!ai.enabled || !ai.llmModel) {
    setStatus({ state: 'off', message: ai.enabled ? 'モデルが未設定です' : '', queued: 0 });
    return () => {};
  }
  let adapter: OllamaAdapter;
  try {
    adapter = new OllamaAdapter(ai.endpoint, ai.llmModel, ai.embedModel || null);
  } catch (error) {
    setStatus({ state: 'blocked', message: (error as Error).message });
    return () => {};
  }
  const own = new AbortController();
  controller = own;
  let timer = 0;

  const loop = async () => {
    if (own.signal.aborted) return;
    try {
      await enqueue(repo, ai.llmModel);
      const now = new Date().toISOString();
      const queued = await repo.db.jobs.where('status').equals('queued').toArray();
      setStatus({ queued: queued.length });
      // The newest note first: it is the one the user is thinking about now, not the backlog.
      const due = queued.filter((j) => j.nextRunAt <= now);
      const created = new Map((await repo.db.notes.bulkGet(due.map((j) => j.noteId))).flatMap((n) => (n ? [[n.id, n.createdAt] as const] : [])));
      const job = due.sort((a, b) => ((created.get(a.noteId) ?? '') > (created.get(b.noteId) ?? '') ? -1 : 1))[0];
      if (!job) {
        setStatus({ state: 'idle', message: '' });
        timer = window.setTimeout(() => void loop(), 5000);
        return;
      }
      const note = await repo.db.notes.get(job.noteId);
      // A job queued for an older text, model or prompt is not worth running any more.
      if (!note || note.deletedAt || note.rev !== job.rev || job.key !== jobKey(job.noteId, job.rev, ai.llmModel)) {
        await repo.db.jobs.update(job.id, { status: 'stale', updatedAt: now });
      } else {
        await repo.db.jobs.update(job.id, { status: 'running', leaseUntil: new Date(Date.now() + LEASE_MS).toISOString(), updatedAt: now });
        setStatus({ state: 'working', message: '' });
        try {
          await analyze(repo, adapter, ai, note, own.signal);
          await repo.db.jobs.update(job.id, { status: 'succeeded', leaseUntil: null, updatedAt: new Date().toISOString() });
          setStatus({ done: status.done + 1 });
        } catch (error) {
          if ((error as Error).name === 'AbortError') {
            await repo.db.jobs.update(job.id, { status: 'queued', leaseUntil: null });
            return;
          }
          const attempts = job.attempts + 1;
          const blocked = error instanceof BlockedError;
          const retry = !blocked && attempts <= RETRY_DELAYS_MS.length;
          await repo.db.jobs.update(job.id, {
            status: blocked ? 'blocked' : retry ? 'queued' : 'failed',
            attempts,
            leaseUntil: null,
            errorCode: error instanceof ModelOutputError ? 'invalid_output' : blocked ? 'blocked' : 'transient',
            nextRunAt: new Date(Date.now() + (RETRY_DELAYS_MS[attempts - 1] ?? 0)).toISOString(),
            updatedAt: new Date().toISOString(),
          });
          setStatus({ state: blocked ? 'blocked' : 'error', message: (error as Error).message });
          if (blocked) return; // waits for the user to fix the settings
        }
      }
    } catch (error) {
      setStatus({ state: 'error', message: (error as Error).message });
    }
    timer = window.setTimeout(() => void loop(), 300);
  };
  void loop();
  return () => {
    own.abort();
    clearTimeout(timer);
  };
}

/** FIND-03: meaning-based search over vectors of the configured model only. */
export async function semanticSearch(repo: Repo, ai: AiSettings, query: string, limit: number): Promise<{ noteId: string; score: number }[]> {
  const adapter = new OllamaAdapter(ai.endpoint, ai.llmModel, ai.embedModel || null);
  const [q] = await adapter.embed([query]);
  const vectors = await repo.db.vectors.where('[kind+modelId]').equals(['semantic', ai.embedModel]).toArray();
  return [...bestMatch(q, vectors, '').entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([noteId, score]) => ({ noteId, score }));
}

/** INC-01/04: one concept proposal from chosen notes and the links the user accepted. */
export async function draftConcept(repo: Repo, ai: AiSettings, noteIds: string[]): Promise<ConceptDraft> {
  const adapter = new OllamaAdapter(ai.endpoint, ai.llmModel, null);
  const notes = (await repo.db.notes.bulkGet(noteIds)).filter((n): n is Note => !!n && !n.deletedAt);
  const ids = new Set(noteIds);
  const links = (await repo.db.relations.toArray()).filter((r) => r.status !== 'removed' && ids.has(r.sourceNoteId) && ids.has(r.targetNoteId)).map((r) => `${r.sourceNoteId} — ${r.targetNoteId}: ${r.reason || r.type}`);
  const prompt = conceptPrompt(notes, links);
  try {
    return parseConcept(await adapter.generateStructured(prompt), notes);
  } catch (error) {
    if (!(error instanceof ModelOutputError)) throw error;
    return parseConcept(await adapter.generateStructured(prompt), notes);
  }
}
