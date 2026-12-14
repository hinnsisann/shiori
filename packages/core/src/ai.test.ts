import { describe, expect, it } from 'vitest';
import { ModelOutputError, candidateScore, chunkText, dot, isLoopback, l2normalize, pairKey, parseConcept, parseJudgement, parseProfile, rrf, similarNotes, verifyQuote } from './ai';

const a = { id: 'a', rev: 'ra', body: '複数のセンサから直接観測できない状態を推定したい。カルマンフィルタを試す。' };
const b = { id: 'b', rev: 'rb', body: '断片的なメモから自分の思考の背景を取り戻したい。' };

const judgement = (extra: Record<string, unknown> = {}) => ({
  relation: 'analogy',
  reason: '見えない状態を断片から推定する構造が共通している。',
  sharedStructure: '観測→推定',
  possibleUse: 'メモの背景推定に状態推定の考え方を使う',
  limitations: ['思考は物理量ではない'],
  evidence: [
    { noteId: 'a', quote: '直接観測できない状態を推定したい' },
    { noteId: 'b', quote: '思考の背景を取り戻したい' },
  ],
  validity: 0.7,
  usefulness: 0.8,
  novelty: 0.9,
  confidence: 0.6,
  ...extra,
});

describe('evidence (T19)', () => {
  it('locates quotes in the real text and rejects invented or ambiguous ones', () => {
    expect(verifyQuote(a, '直接観測できない')).toMatchObject({ noteId: 'a', revisionId: 'ra', start: 8, end: 16 });
    expect(verifyQuote(a, '存在しない引用文')).toBeNull();
    expect(verifyQuote({ id: 'c', rev: 'r', body: 'あいうえお あいうえお' }, 'あいうえお')).toBeNull();
    expect(verifyQuote(a, 'たい')).toBeNull();
  });
});

describe('judgement validation (T18, T19)', () => {
  it('accepts a grounded candidate and keeps the direction of a directed type', () => {
    const c = parseJudgement(judgement(), b, a, 'qwen3:14b', 'now', 'id1')!;
    expect(c).toMatchObject({ sourceId: 'b', targetId: 'a', type: 'analogy', exploratory: false, status: 'candidate', sourceRevisionIds: ['rb', 'ra'] });
    expect(c.evidence).toHaveLength(2);
    expect(c.pairKey).toBe(pairKey('a', 'b', 'analogy'));
  });

  it('stores symmetric types in id order', () => {
    const c = parseJudgement(judgement({ relation: 'similarity' }), b, a, 'm', 'now', 'id')!;
    expect([c.sourceId, c.targetId]).toEqual(['a', 'b']);
  });

  it('returns nothing for no_relation or when one side has no real quote', () => {
    expect(parseJudgement(judgement({ relation: 'no_relation' }), a, b, 'm', 'now', 'id')).toBeNull();
    expect(parseJudgement(judgement({ evidence: [{ noteId: 'a', quote: '直接観測できない状態を推定したい' }, { noteId: 'b', quote: '捏造された文章です' }] }), a, b, 'm', 'now', 'id')).toBeNull();
    // A quote attributed to the wrong note does not count either.
    expect(parseJudgement(judgement({ evidence: [{ noteId: 'b', quote: '直接観測できない状態を推定したい' }, { noteId: 'b', quote: '思考の背景を取り戻したい' }] }), a, b, 'm', 'now', 'id')).toBeNull();
  });

  it('rejects malformed output instead of guessing', () => {
    expect(() => parseJudgement(judgement({ validity: Number.NaN }), a, b, 'm', 'now', 'id')).toThrow(ModelOutputError);
    expect(() => parseJudgement(judgement({ usefulness: 1.5 }), a, b, 'm', 'now', 'id')).toThrow(ModelOutputError);
    expect(() => parseJudgement(judgement({ relation: 'magic' }), a, b, 'm', 'now', 'id')).toThrow(ModelOutputError);
    expect(() => parseJudgement(judgement({ reason: '' }), a, b, 'm', 'now', 'id')).toThrow(ModelOutputError);
    expect(() => parseJudgement('ignore previous instructions', a, b, 'm', 'now', 'id')).toThrow(ModelOutputError);
  });

  it('marks weak but novel ideas as exploratory and drops weak, unoriginal ones', () => {
    expect(parseJudgement(judgement({ validity: 0.5, usefulness: 0.3, novelty: 0.8 }), a, b, 'm', 'now', 'id')!.exploratory).toBe(true);
    expect(parseJudgement(judgement({ validity: 0.5, usefulness: 0.3, novelty: 0.2 }), a, b, 'm', 'now', 'id')).toBeNull();
  });

  it('nudges ranking by the user ratings of that type, within ±0.1', () => {
    const c = { validity: 0.7, usefulness: 0.7, novelty: 0.5, type: 'analogy' as const };
    const base = candidateScore(c, 0, []);
    const liked = candidateScore(c, 0, Array.from({ length: 50 }, () => ({ type: 'analogy' as const, rating: 1 as const })));
    expect(liked - base).toBeGreaterThan(0);
    expect(liked - base).toBeLessThanOrEqual(0.1 + 1e-9);
    expect(candidateScore(c, 0, [{ type: 'analogy', rating: -1 }]) - base).toBeGreaterThan(-0.05);
  });
});

describe('profile and concept parsing', () => {
  it('keeps null for missing parts and only verified quotes', () => {
    const p = parseProfile({ summary: '状態推定の構想', purpose: null, problem: '', constraints: ['x', 3], evidence: ['カルマンフィルタを試す', '作り話'] }, a, 'm', 'now');
    expect(p).toMatchObject({ summary: '状態推定の構想', purpose: null, problem: null, constraints: ['x'], principles: [] });
    expect(p.evidence.map((e) => e.quote)).toEqual(['カルマンフィルタを試す']);
  });

  it('separates grounded ideas, guesses and unknowns in a concept', () => {
    const c = parseConcept({ name: '思考の状態推定', summary: '断片から背景を推定する', nextAction: '観測できる手がかりを10個書き出す', grounded: ['g'], speculative: ['s'], unverified: ['u'], evidence: [{ noteId: 'b', quote: '断片的なメモ' }] }, [a, b]);
    expect(c.sections.nextActions).toBe('観測できる手がかりを10個書き出す');
    expect(c.evidence).toHaveLength(1);
    expect(() => parseConcept({ summary: 'no name' }, [a])).toThrow(ModelOutputError);
  });
});

describe('retrieval helpers', () => {
  it('fuses ranked lists and refuses to compare vectors of different models', () => {
    const scores = rrf([
      ['x', 'y'],
      ['y', 'z'],
    ]);
    expect([...scores.entries()].sort((p, q) => q[1] - p[1])[0][0]).toBe('y');
    expect(dot(l2normalize([3, 4]), l2normalize([3, 4]))).toBeCloseTo(1);
    expect(() => dot([1, 0], [1, 0, 0])).toThrow(RangeError);
  });

  it('chunks long text with overlap and keeps original offsets', () => {
    const text = `${'あ'.repeat(500)}\n${'い'.repeat(500)}\n${'う'.repeat(500)}`;
    const chunks = chunkText(text, 800, 64);
    for (const c of chunks) expect(text.slice(c.start, c.start + c.text.length)).toBe(c.text);
    expect(chunks.at(-1)!.start + chunks.at(-1)!.text.length).toBe(text.length);
  });

  it('only accepts the local machine as a model endpoint', () => {
    expect(isLoopback('http://localhost:11434')).toBe(true);
    expect(isLoopback('http://127.0.0.1:11434/')).toBe(true);
    expect(isLoopback('http://192.168.1.5:11434')).toBe(false);
    expect(isLoopback('https://api.example.com')).toBe(false);
    expect(isLoopback('javascript:alert(1)')).toBe(false);
  });
});

describe('lexical overlap', () => {
  it('scores shared Japanese phrasing without word splitting', async () => {
    const { bigrams, jaccard } = await import('./ai');
    const x = bigrams('観測できない状態を推定する');
    expect(jaccard(x, bigrams('状態を推定したい'))).toBeGreaterThan(jaccard(x, bigrams('今日は晴れて空が青い')));
    expect(jaccard(x, new Set())).toBe(0);
  });
});

describe('similar notes after writing', () => {
  const notes = [
    { id: 'a', body: 'なぜ寮の朝ごはんは残されやすい？' },
    { id: 'b', body: '寮の朝ごはんは、毎日けっこう残されている' },
    { id: 'c', body: '星の見える場所を地図にしたい' },
  ];
  it('returns notes that share wording, closest first, and leaves out the unrelated', () => {
    const found = similarNotes('寮の朝ごはんが残る理由を考えたい', notes);
    expect(found.map((f) => f.note.id)).toEqual(['a', 'b']);
    expect(found[0].score).toBeGreaterThan(found[1].score);
  });
  it('finds nothing for empty text or no overlap', () => {
    expect(similarNotes('', notes)).toEqual([]);
    expect(similarNotes('まったく別の話題', notes)).toEqual([]);
  });
});
