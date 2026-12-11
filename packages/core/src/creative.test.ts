import { describe, expect, it } from 'vitest';
import {
  BUILTIN_FORMS,
  BUILTIN_RECIPES,
  addIngredient,
  buildCreativeFiles,
  conceptReadiness,
  craftPrompt,
  creativeFingerprint,
  discoveryPools,
  ingredientSets,
  nearDuplicate,
  parseCraft,
  parseCreativeProfile,
  runStatus,
  safeArtifactName,
  verifyPackage,
  withCreativeManifest,
} from './index';
import type { Concept, CraftSnapshot, CreativeIngredient, CreativeProfile, Note } from './index';

const at = '2026-12-11T00:00:00.000Z';
const note = (id: string, body: string, createdAt = at): Note => ({ id, rev: `${id}-r1`, lamport: 1, schemaVersion: 1, createdAt, updatedAt: createdAt, body, titleOverride: null, summaryOverride: null, categoryIds: [], attachmentIds: [], createdTimeZone: 'Asia/Tokyo', deletedAt: null, demo: false });
const A = note('a', '時間を止められる能力。ただし止めた時間は戻せない。');
const B = note('b', '忘れられることが怖い。誰か一人に覚えていてほしい。');
const ing = (n: Note, id: string): CreativeIngredient & { content: string } => ({ id, source: { kind: 'memory', id: n.id, revisionId: n.rev }, roles: [], roleConfirmedByHuman: false, addedBy: 'human', createdAt: at, content: n.body });
const snapshot = (over: Partial<CraftSnapshot> = {}): CraftSnapshot => ({ ingredients: [ing(A, 'i1'), ing(B, 'i2')], recipe: BUILTIN_RECIPES[0], form: BUILTIN_FORMS[0], intent: '', lockedBlocks: [], ...over });
let n = 0;
const ids = () => ({ proposal: 'p', block: () => `b${++n}` });
const answer = (over: Record<string, unknown> = {}) => ({
  title: '忘却の時計守',
  summary: '忘れられるたびに時間を止める少女。',
  form: 'character',
  ingredientUses: [
    { ingredientId: 'i1', role: '能力', explanation: '止める力' },
    { ingredientId: 'i2', role: '動機', explanation: '恐れ' },
  ],
  rationale: '能力に動機を与えた',
  novelty: '代償が記憶に結び付く',
  evidence: [{ ingredientId: 'i1', quote: '止めた時間は戻せない' }],
  blocks: [
    { key: 'ability', label: '能力', text: '時間を止める', origin: 'source' },
    { key: 'personality', label: '性格', text: '静か', origin: 'creative' },
  ],
  openQuestions: [{ text: '名前', blocking: false, reason: '' }],
  firstAction: '駅で時間を止める場面を描く',
  limitations: [],
  ...over,
});

describe('recipes and forms', () => {
  it('has the twelve recipes and thirteen forms of the spec, each with a distinct rule', () => {
    expect(BUILTIN_RECIPES.map((r) => r.id)).toEqual(['fusion', 'complement', 'contrast', 'inversion', 'analogy', 'expansion', 'concretization', 'narrativization', 'constraint', 'decomposition', 'serendipity', 'free']);
    expect(new Set(BUILTIN_RECIPES.map((r) => r.description)).size).toBe(12);
    expect(BUILTIN_FORMS).toHaveLength(13);
    for (const f of BUILTIN_FORMS) for (const t of f.templates) for (const k of t.blockKeys) expect(f.fields.some((x) => x.key === k)).toBe(true);
  });

  it('puts the chosen recipe and direction into the request', () => {
    const fusion = craftPrompt(snapshot(), 'deepening', BUILTIN_FORMS).prompt;
    const inversion = craftPrompt(snapshot({ recipe: BUILTIN_RECIPES[3] }), 'transformation', BUILTIN_FORMS).prompt;
    expect(fusion).toContain('融合');
    expect(inversion).toContain('反転');
    expect(inversion).toContain('飛躍');
    expect(craftPrompt(snapshot({ form: null }), 'combination', BUILTIN_FORMS).prompt).toContain('形式: 未定');
  });
});

describe('ingredients', () => {
  it('ignores the same revision, excerpt and role twice but keeps another role', () => {
    const one = ing(A, 'x');
    let list = addIngredient([], one);
    list = addIngredient(list, { ...one, id: 'y' });
    expect(list).toHaveLength(1);
    list = addIngredient(list, { ...one, id: 'z', roles: ['舞台'] });
    list = addIngredient(list, { ...one, id: 'w', excerpt: { start: 0, end: 4, quote: '時間を止' } });
    expect(list).toHaveLength(3);
  });
});

describe('parseCraft', () => {
  it('accepts a grounded answer and keeps the form the user chose', () => {
    const p = parseCraft(answer({ form: 'story' }), snapshot(), 'combination', BUILTIN_FORMS, ids(), at);
    expect(p.form).toBe('character');
    expect(p.evidence[0]).toMatchObject({ noteId: 'a', revisionId: 'a-r1', quote: '止めた時間は戻せない' });
    expect(p.firstAction?.text).toContain('描く');
  });

  it('rejects a made-up quote, an unknown material and an empty answer', () => {
    expect(() => parseCraft(answer({ evidence: [{ ingredientId: 'i1', quote: '原文にない文章です' }] }), snapshot(), 'combination', BUILTIN_FORMS, ids(), at)).toThrow();
    expect(() => parseCraft(answer({ ingredientUses: [{ ingredientId: 'note-zzz', role: 'x', explanation: '' }] }), snapshot(), 'combination', BUILTIN_FORMS, ids(), at)).toThrow();
    expect(() => parseCraft({}, snapshot(), 'combination', BUILTIN_FORMS, ids(), at)).toThrow();
  });

  it('keeps a locked block word for word even when the model rewrites it', () => {
    const locked = { id: 'L', key: 'ability', label: '能力', text: '時間を止める。戻せない。', origin: 'human' as const, locked: true };
    const p = parseCraft(answer(), snapshot({ lockedBlocks: [locked] }), 'transformation', BUILTIN_FORMS, ids(), at);
    const ability = p.blocks.filter((b) => b.key === 'ability');
    expect(ability).toHaveLength(1);
    expect(ability[0]).toMatchObject({ text: '時間を止める。戻せない。', locked: true });
    expect(p.limitations.join()).toContain('固定');
  });

  it('lets the model choose a form only when none was chosen', () => {
    expect(parseCraft(answer({ form: 'story' }), snapshot({ form: null }), null, BUILTIN_FORMS, ids(), at).form).toBe('story');
    expect(parseCraft(answer({ form: 'nonsense' }), snapshot({ form: null }), null, BUILTIN_FORMS, ids(), at).form).toBe('free');
  });

  it('treats the same core said twice as a duplicate', () => {
    const a = { title: '忘却の時計守', summary: '忘れられるたびに時間を止める少女', form: 'character' };
    expect(nearDuplicate(a, { ...a, title: '忘却の 時計守。' })).toBe(true);
    expect(nearDuplicate(a, { title: '別', summary: '駅で暮らす鳥の物語', form: 'character' })).toBe(false);
  });

  it('reports a partial run when one direction failed', () => {
    expect(runStatus([{ direction: 'deepening', status: 'succeeded', error: null }, { direction: 'combination', status: 'failed', error: 'x' }])).toBe('partial');
  });
});

describe('creative profile', () => {
  it('accepts an empty profile and demotes an unsupported observation', () => {
    expect(parseCreativeProfile({ attributes: [], analysisLimitations: [] }, A, 'm', at, () => 'id').attributes).toEqual([]);
    const p = parseCreativeProfile({ attributes: [{ type: 'motif', label: '時計', explanation: '', basis: 'observed', quote: '原文にない', possibleRoles: [], possibleForms: [], confidence: 0.4 }], analysisLimitations: [] }, A, 'm', at, () => 'id');
    expect(p.attributes[0].basis).toBe('inferred');
    expect(() => parseCreativeProfile({ attributes: [{ type: 'motif', label: 'x', basis: 'inferred', quote: '', confidence: Infinity }], analysisLimitations: [] }, A, 'm', at, () => 'id')).toThrow();
  });
});

describe('discovery', () => {
  const profile = (id: string, types: string[]): CreativeProfile => ({ noteId: id, revisionId: `${id}-r1`, modelId: 'm', promptVersion: 'x', attributes: types.map((t) => ({ id: t, type: t, label: t, explanation: '', basis: 'inferred', evidence: [], possibleRoles: [], possibleForms: [], confidenceEstimate: null })), limitations: [], status: 'current', createdAt: at });
  it('fills each pool only from real notes and leaves short pools short', () => {
    const notes = [A, B, note('c', '誰もいない夜の駅。'), note('d', '洗濯物を干す順番', '2026-01-01T00:00:00.000Z')];
    const profiles = new Map([
      ['a', profile('a', ['principle'])],
      ['b', profile('b', ['emotion'])],
      ['d', profile('d', ['principle'])],
    ]);
    const pools = discoveryPools({ seed: A, notes, profiles, links: [], lastUsed: new Map(), excluded: new Set(['c']), now: new Date(at) });
    expect(pools.complement).toContain('b');
    expect(pools.distant).toEqual(['d']);
    expect(pools.dormant).toEqual([]);
    expect([...pools.related, ...pools.complement, ...pools.distant, ...pools.dormant]).not.toContain('c');
    const sets = ingredientSets('a', pools, (ids) => ids.includes('d'));
    expect(sets.every((s) => s.ids[0] === 'a' && !s.ids.includes('d'))).toBe(true);
  });
});

describe('readiness and package', () => {
  const concept = (over: Partial<Concept> = {}): Concept => ({
    id: 'k', rev: 'k1', lamport: 1, schemaVersion: 1, createdAt: at, updatedAt: at, name: '時計守', summary: '時間を止める少女', sourceNoteIds: ['a'], sourceWorkspaceId: null, parentConceptId: null, sections: {}, status: 'growing', origin: 'human', lastExportedAt: null, deletedAt: null,
    form: 'character', blocks: [{ id: 'b1', key: 'appearance', label: '外見', text: '黒い外套', origin: 'human', locked: false }], firstAction: { text: '最初の場面を描く', requiredFiles: [] }, openQuestions: [{ text: '名前', blocking: false, reason: '' }], ...over,
  });

  it('is ready with an open name, but not with a blocking question, a proposal or a stale package', () => {
    expect(conceptReadiness(concept(), () => true).state).toBe('ready');
    expect(conceptReadiness(concept({ openQuestions: [{ text: '能力の代償', blocking: true, reason: '' }] }), () => true).state).toBe('needs-input');
    expect(conceptReadiness(concept({ status: 'candidate' }), () => true).state).toBe('proposal');
    expect(conceptReadiness(concept({ firstAction: null }), () => true).state).toBe('developing');
    const needs = concept({ firstAction: { text: '描く', requiredFiles: ['SCENE_SEED.md'] } });
    expect(conceptReadiness(needs, () => true).state).toBe('preparing');
    const prepared = { ...needs, creativeLaunch: { fingerprint: creativeFingerprint(needs), files: ['SCENE_SEED.md'], fullTextNoteIds: [], preparedAt: at } };
    expect(conceptReadiness(prepared, () => true).state).toBe('ready');
    expect(conceptReadiness({ ...prepared, summary: '変えた' }, () => true).state).toBe('preparing');
  });

  it('writes the form files, marks open items, and a manifest that verifies', async () => {
    const files = buildCreativeFiles(concept(), BUILTIN_FORMS[0], [A], { fullTextNoteIds: new Set(), now: new Date(at) });
    expect(files.map((f) => f.name)).toEqual(['CHARACTER_SHEET.md', 'APPEARANCE_BRIEF.md', 'SCENE_SEED.md', 'SOURCE_MEMORIES.md', 'NEXT_STEPS.md', 'OPEN_QUESTIONS.md']);
    expect(files[0].content).toContain('画像は生成していません');
    expect(files[2].content).toContain('未確定');
    expect(files[3].content).not.toContain('### 全文');
    const { files: all } = await withCreativeManifest(files, concept(), BUILTIN_FORMS[0], { fullTextNoteIds: new Set(), now: new Date(at) });
    expect(await verifyPackage(all)).toEqual([]);
    expect(await verifyPackage(all.map((f) => (f.name === 'SCENE_SEED.md' ? { ...f, content: f.content + 'x' } : f)))).toHaveLength(1);
  });

  it('refuses unsafe file names of a custom form', () => {
    expect(safeArtifactName('../x')).toBeNull();
    expect(safeArtifactName('a/b')).toBe('a_b.md');
    expect(safeArtifactName('PLAN.txt')).toBe('PLAN.txt');
  });
});

describe('every form makes its own files (FORM-01..12)', () => {
  const expected: Record<string, string[]> = {
    character: ['CHARACTER_SHEET.md', 'APPEARANCE_BRIEF.md', 'SCENE_SEED.md'],
    story: ['STORY_SEED.md', 'CHARACTERS.md', 'SCENES.md', 'OPENING.md'],
    manga: ['MANGA_BRIEF.md', 'NAME.md', 'DIALOGUE.md'],
    world: ['WORLD_BIBLE.md', 'RULES.md', 'LOCATIONS.md'],
    game: ['GAME_BRIEF.md', 'GAME_LOOP.md', 'PROTOTYPE.md'],
    music: ['MUSIC_BRIEF.md', 'STRUCTURE.md', 'MOTIFS.md'],
    illustration: ['ART_BRIEF.md', 'COMPOSITIONS.md', 'REFERENCES.md'],
    video: ['VIDEO_BRIEF.md', 'STORYBOARD.md', 'SHOT_LIST.md'],
    app: ['PROJECT_BRIEF.md', 'REQUIREMENTS.md', 'UI_FLOW.md', 'AGENTS.md', 'CLAUDE.md'],
    robot: ['DEVICE_BRIEF.md', 'MECHANISM.md', 'CONTROL.md', 'TEST_PLAN.md'],
    research: ['RESEARCH_PLAN.md', 'HYPOTHESES.md', 'METHODS.md', 'REFERENCES.md'],
    article: ['ARTICLE_BRIEF.md', 'OUTLINE.md', 'DRAFT.md'],
    free: ['CREATIVE_BRIEF.md', 'DRAFT.md'],
  };
  for (const form of BUILTIN_FORMS) {
    it(`${form.id}: files of 11.3, open items as 未確定, a manifest that verifies`, async () => {
      const first = form.fields[0];
      const c: Concept = { id: 'k', rev: 'r', lamport: 1, schemaVersion: 1, createdAt: at, updatedAt: at, name: '試作', summary: '核心', sourceNoteIds: ['a'], sourceWorkspaceId: null, parentConceptId: null, sections: {}, status: 'growing', origin: 'human', lastExportedAt: null, deletedAt: null, form: form.id, blocks: [{ id: 'b', key: first.key, label: first.label, text: '書いた内容', origin: 'human', locked: false }, { id: 'x', key: 'free-1', label: '自由な要素', text: '自由に書いた', origin: 'human', locked: false }], firstAction: { text: form.minimalStart, requiredFiles: [] }, openQuestions: [{ text: '結末', blocking: false, reason: '' }] };
      const files = buildCreativeFiles(c, form, [A], { fullTextNoteIds: new Set(), now: new Date(at) });
      expect(files.map((f) => f.name)).toEqual([...expected[form.id], 'SOURCE_MEMORIES.md', 'NEXT_STEPS.md', 'OPEN_QUESTIONS.md']);
      const all = files.map((f) => f.content).join('\n');
      expect(all).toContain('書いた内容');
      expect(all).toContain('自由に書いた');
      expect(all).toContain('未確定');
      // FORM-11: no form other than app is turned into a project brief.
      if (form.id !== 'app') expect(all).not.toContain('PROJECT_BRIEF');
      if (form.notGenerated) expect(files[0].content).toContain('生成していません');
      const { files: withManifest } = await withCreativeManifest(files, c, form, { fullTextNoteIds: new Set(), now: new Date(at) });
      expect(await verifyPackage(withManifest)).toEqual([]);
    });
  }
});

describe('ingredient sets', () => {
  it('never labels the seed alone as a set of a pool that had nothing', () => {
    const sets = ingredientSets('a', { related: [], complement: [], distant: [], dormant: [] }, () => false);
    expect(sets).toEqual([{ ids: ['a'], pool: 'seed' }]);
  });
});
