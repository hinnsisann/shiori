import { describe, expect, it } from 'vitest';
import { SearchIndex, compareNotes, isSafeUrl, makeSnippet, noteSummary, noteTitle, safeFileName, selectRecall, splitUrls } from './index';
import { buildConceptFiles, withManifest } from './conceptExport';
import type { Concept, Note, RecallEvent } from './types';

let counter = 0;
function note(createdAt: string, body = 'body', extra: Partial<Note> = {}): Note {
  counter++;
  return {
    id: extra.id ?? `n${String(counter).padStart(3, '0')}`,
    schemaVersion: 1,
    createdAt,
    updatedAt: createdAt,
    rev: `r${counter}`,
    lamport: 1,
    body,
    titleOverride: null,
    summaryOverride: null,
    categoryIds: [],
    attachmentIds: [],
    createdTimeZone: 'Asia/Tokyo',
    deletedAt: null,
    demo: false,
    ...extra,
  };
}

describe('text', () => {
  it('derives title and summary from the original text without changing it', () => {
    const n = note('2026-01-01T00:00:00Z', '  最初の行\n二行目');
    expect(noteTitle(n)).toBe('最初の行');
    expect(noteSummary(n)).toBe('最初の行 二行目');
    expect(n.body).toBe('  最初の行\n二行目');
    expect(noteTitle({ ...n, titleOverride: '手動' })).toBe('手動');
  });

  it('uses the file name for attachment-only notes', () => {
    const n = note('2026-01-01T00:00:00Z', '');
    expect(noteTitle(n, [{ name: 'photo.jpg', mime: 'image/jpeg' } as never])).toBe('photo.jpg');
  });

  it('only links http(s) URLs', () => {
    expect(isSafeUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeUrl('https://example.com')).toBe(true);
    expect(splitUrls('見て https://example.com/a と javascript:x').filter((p) => p.kind === 'url')).toEqual([{ kind: 'url', text: 'https://example.com/a' }]);
  });

  it('makes file names safe', () => {
    expect(safeFileName('../a/b:c?.txt')).toBe('_a_b_c_.txt');
    expect(safeFileName('...')).toBe('file');
  });
});

describe('search', () => {
  const notes = [
    note('2026-01-01T00:00:00Z', '東京で見た夕焼けの色'),
    note('2026-02-01T00:00:00Z', 'ＡＢＣ全角の英字'),
    note('2026-03-01T00:00:00Z', '夕焼け と 海', { deletedAt: '2026-03-02T00:00:00Z' }),
  ];
  const ctx = { attachmentsByNote: new Map(), categories: new Map(), bookmarked: new Set<string>() };
  const index = new SearchIndex();

  it('matches Japanese substrings with AND across terms', () => {
    expect(index.search(notes, ctx, '夕焼け').map((h) => h.note.body)).toEqual(['東京で見た夕焼けの色']);
    expect(index.search(notes, ctx, '夕焼け 東京')).toHaveLength(1);
    expect(index.search(notes, ctx, '夕焼け 大阪')).toHaveLength(0);
  });

  it('normalizes width and case', () => {
    expect(index.search(notes, ctx, 'abc')).toHaveLength(1);
  });

  it('searches attachment names and filters by date', () => {
    const withFile = note('2026-04-01T00:00:00Z', '', { attachmentIds: ['a1'] });
    const c = { ...ctx, attachmentsByNote: new Map([[withFile.id, [{ name: '設計図.pdf' } as never]]]) };
    expect(index.search([...notes, withFile], c, '設計図')).toHaveLength(1);
    expect(index.search(notes, ctx, '', { from: '2026-01-15', to: '2026-02-15' })).toHaveLength(1);
  });

  it('shows the match in the original text', () => {
    expect(makeSnippet('前置き ＡＢＣ 後ろ', ['abc'])?.match).toBe('ＡＢＣ');
  });

  it('searches 10,000 notes within the budget', () => {
    const many = Array.from({ length: 10_000 }, (_, i) => note(new Date(Date.UTC(2020, 0, 1) + i * 3_600_000).toISOString(), `メモ番号${i} いろいろな思いつきの記録 ${'あ'.repeat(200)}`));
    index.search(many, ctx, 'warmup');
    const start = performance.now();
    const hits = index.search(many, ctx, '番号9999');
    const ms = performance.now() - start;
    expect(hits).toHaveLength(1);
    console.log(`search over 10k notes: ${ms.toFixed(1)} ms`);
    expect(ms).toBeLessThan(300);
  });
});

describe('order', () => {
  it('orders by creation time then id, independent of edits', () => {
    const a = note('2025-01-01T00:00:00Z', 'a', { id: 'b' });
    const b = note('2025-01-01T00:00:00Z', 'b', { id: 'a' });
    const c = note('2024-12-01T00:00:00Z', 'c');
    const sorted = [a, b, c].sort(compareNotes);
    expect(sorted.map((n) => n.body)).toEqual(['c', 'b', 'a']);
    const edited = { ...a, body: 'changed', updatedAt: '2026-01-01T00:00:00Z' };
    expect([edited, b, c].sort(compareNotes).map((n) => n.id)).toEqual(sorted.map((n) => n.id));
  });
});

describe('recall (spec 10)', () => {
  const now = new Date('2026-06-01T00:00:00Z');
  const settings = { recallCount: 3, recallIntervalDays: 7, excludedNoteIds: [] as string[] };
  const old = note('2024-01-01T00:00:00Z', 'old', { id: 'old' });
  const mid = note('2025-01-01T00:00:00Z', 'mid', { id: 'mid' });
  const fresh = note('2026-05-31T12:00:00Z', 'fresh', { id: 'fresh' });
  const ids = (r: { picks: { noteId: string }[] }) => r.picks.map((p) => p.noteId);

  it('prefers long-unopened notes and skips brand new ones', () => {
    expect(ids(selectRecall([fresh, mid, old], [], [], { ...settings, recallCount: 1 }, { now, counter: 0 }))).toEqual(['old']);
    expect(ids(selectRecall([fresh, mid, old], [], [], settings, { now, counter: 0 })).sort()).toEqual(['mid', 'old']);
  });

  it('does not re-show within the interval, honours exclusion and the skip set', () => {
    const events: RecallEvent[] = [{ id: 'e', noteId: 'old', eventType: 'shown', at: '2026-05-30T00:00:00Z' }];
    expect(ids(selectRecall([mid, old], events, [], settings, { now, counter: 0 }))).toEqual(['mid']);
    expect(ids(selectRecall([mid, old], [], [], { ...settings, excludedNoteIds: ['old'] }, { now, counter: 0 }))).toEqual(['mid']);
    const excludedEvent: RecallEvent[] = [{ id: 'x', noteId: 'mid', eventType: 'excluded', at: '2026-01-01T00:00:00Z' }];
    expect(ids(selectRecall([mid, old], excludedEvent, [], settings, { now, counter: 0 }))).toEqual(['old']);
    expect(ids(selectRecall([mid, old], [], [], settings, { now, counter: 0, skip: new Set(['old']) }))).toEqual(['mid']);
  });

  it('puts a bookmark whose revisit date has come first', () => {
    const bookmark = { id: 'b', targetType: 'note' as const, targetId: 'mid', revisitAt: '2026-05-01T00:00:00Z' } as never;
    expect(selectRecall([mid, old], [], [bookmark], settings, { now, counter: 0 }).picks[0]).toMatchObject({ noteId: 'mid', reason: '栞の再会日になった記憶' });
  });

  it('uses relevance only when there is a current thought', () => {
    const relevance = new Map([['mid', 1]]);
    expect(selectRecall([mid, old], [], [], { ...settings, recallCount: 1 }, { now, counter: 0, relevance }).picks[0]).toMatchObject({ noteId: 'mid', reason: '今の思考に近い記憶' });
  });

  it('T13: the fairness slot reaches every note of a fixed set, and the counter persists', () => {
    // A heavily favoured note (bookmarked, old) must not starve the others.
    const notes = Array.from({ length: 100 }, (_, i) => note(new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString(), String(i), { id: `f${String(i).padStart(3, '0')}` }));
    const events: RecallEvent[] = [];
    const seen = new Set<string>();
    let counter = 0;
    let t = now.getTime();
    // Every fifth offer is a fairness slot, so 100 notes are all reached within 500 offers.
    for (let session = 0; session < 500 && seen.size < 100; session++) {
      const result = selectRecall(notes, events, [], { ...settings, recallCount: 1 }, { now: new Date(t), counter });
      expect(result.counter).toBe(counter + result.picks.length);
      counter = result.counter;
      for (const p of result.picks) {
        seen.add(p.noteId);
        events.push({ id: `${session}`, noteId: p.noteId, eventType: 'shown', at: new Date(t).toISOString() });
      }
      t += 86_400_000;
    }
    expect(seen.size).toBe(100);
  });

  it('records shown and opened separately: opening is not counted as being shown', () => {
    const events: RecallEvent[] = [{ id: 'o', noteId: 'old', eventType: 'opened', at: '2026-05-31T00:00:00Z' }];
    expect(ids(selectRecall([mid, old], events, [], { ...settings, recallCount: 1 }, { now, counter: 0 }))).toEqual(['mid']);
  });
});

describe('concept export (T24)', () => {
  const concept = { id: 'c', rev: 'cr', name: '構想', summary: '', sections: { purpose: '目的です' }, status: 'growing', parentConceptId: null, sourceNoteIds: ['n1'] } as unknown as Concept;
  const base = {
    concept,
    domain: 'software' as const,
    notes: [note('2026-01-01T00:00:00Z', '原文の題\n本文の秘密', { id: 'n1' })],
    fullTextNoteIds: new Set<string>(),
    attachmentsByNote: new Map(),
    relations: [],
    workspace: null,
    sources: [],
    includeClaudeMd: false,
    exportedAt: new Date('2026-12-10T00:00:00Z'),
  };

  it('marks missing parts instead of inventing content, and leaves original text out unless chosen', () => {
    const files = buildConceptFiles(base);
    expect(files.map((f) => f.name)).toEqual(['README.md', 'PROJECT_BRIEF.md', 'REQUIREMENTS.md', 'IDEAS.md', 'SOURCE_MEMORIES.md', 'OPEN_QUESTIONS.md', 'NEXT_STEPS.md', 'AGENTS.md', 'memory-context.json']);
    const brief = files.find((f) => f.name === 'PROJECT_BRIEF.md')!.content;
    expect(brief).toContain('目的です');
    expect(brief).toContain('（未確定）');
    expect(files.every((f) => !f.content.includes('本文の秘密'))).toBe(true);
    expect(files.find((f) => f.name === 'NEXT_STEPS.md')!.content).toContain('具体的な最初の行動');
    const chosen = buildConceptFiles({ ...base, fullTextNoteIds: new Set(['n1']) });
    expect(chosen.find((f) => f.name === 'IDEAS.md')!.content).toContain('本文の秘密');
  });

  it('uses the file set of each domain and lists every file by hash', async () => {
    expect(buildConceptFiles({ ...base, domain: 'research' }).map((f) => f.name)).toEqual(['RESEARCH_PLAN.md', 'HYPOTHESES.md', 'METHODS.md', 'REFERENCES.md', 'NEXT_STEPS.md', 'memory-context.json']);
    expect(buildConceptFiles({ ...base, domain: 'music' }).map((f) => f.name)).toEqual(['CREATIVE_BRIEF.md', 'STRUCTURE.md', 'ASSETS.md', 'NEXT_STEPS.md', 'memory-context.json']);
    const files = await withManifest(buildConceptFiles({ ...base, domain: 'other' }), concept, base.notes, base.exportedAt);
    const manifest = JSON.parse(files.at(-1)!.content);
    expect(manifest).toMatchObject({ schemaVersion: 1, conceptId: 'c', revisionId: 'cr', sourceNoteIds: ['n1'] });
    expect(manifest.files.map((f: { name: string }) => f.name)).toEqual(['BRIEF.md', 'SOURCES.md', 'NEXT_STEPS.md', 'memory-context.json']);
    expect(manifest.files[0].sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});
