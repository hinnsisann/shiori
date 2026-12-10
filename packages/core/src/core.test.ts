import { describe, expect, it } from 'vitest';
import { SearchIndex, compareNotes, packShelf, shelfColumns, yearAligned, isSafeUrl, makeSnippet, monthCounts, monthRange, noteSummary, noteTitle, safeFileName, selectRecall, splitUrls, timeX } from './index';
import { buildConceptFiles } from './conceptExport';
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

describe('timeline', () => {
  it('gives every month the same width and keeps empty months', () => {
    const notes = [note('2025-01-10T00:00:00'), note('2025-04-20T00:00:00')];
    const range = monthRange(notes, new Date('2025-05-15T00:00:00'));
    expect(range.count).toBe(5);
    expect(monthCounts(notes, range)).toEqual([1, 0, 0, 1, 0]);
    const w = 100;
    expect(timeX(range, w, new Date('2025-02-01T00:00:00'))).toBeCloseTo(100);
    expect(timeX(range, w, new Date('2025-03-01T00:00:00'))).toBeCloseTo(200);
  });

  it('orders by creation time then id, independent of edits', () => {
    const a = note('2025-01-01T00:00:00Z', 'a', { id: 'b' });
    const b = note('2025-01-01T00:00:00Z', 'b', { id: 'a' });
    const c = note('2024-12-01T00:00:00Z', 'c');
    const sorted = [a, b, c].sort(compareNotes);
    expect(sorted.map((n) => n.body)).toEqual(['c', 'b', 'a']);
    const edited = { ...a, body: 'changed', updatedAt: '2026-01-01T00:00:00Z' };
    expect([edited, b, c].sort(compareNotes).map((n) => n.id)).toEqual(sorted.map((n) => n.id));
  });

  it('gives each month a column, empty ones included', () => {
    const notes = [note('2025-01-03T00:00:00'), note('2025-01-20T00:00:00'), note('2025-03-02T00:00:00')].sort(compareNotes);
    const columns = shelfColumns(notes, monthRange(notes, new Date('2025-04-01T00:00:00')), 1);
    expect(columns.map((c) => c.notes.length)).toEqual([2, 0, 1, 0]);
    expect(columns.map((c) => c.start)).toEqual([0, 1, 2, 3]);
  });

  it('groups long periods into whole calendar years', () => {
    const notes = [note('2023-08-01T00:00:00'), note('2024-02-01T00:00:00'), note('2025-11-01T00:00:00')].sort(compareNotes);
    const range = yearAligned(monthRange(notes, new Date('2025-12-01T00:00:00')));
    expect(range).toEqual({ startYear: 2023, startMonth: 0, count: 36 });
    const columns = shelfColumns(notes, range, 12);
    expect(columns.map((c) => [c.date.getFullYear(), c.notes.length])).toEqual([[2023, 1], [2024, 1], [2025, 1]]);
  });

  it('packs books in order and never loses a note when a column overflows', () => {
    const notes = Array.from({ length: 10 }, (_, i) => note(`2025-01-${String(i + 1).padStart(2, '0')}T00:00:00`, String(i)));
    const fits = packShelf(notes, 4, 3);
    expect(fits.rows.map((r) => r.length)).toEqual([4, 4, 2]);
    expect(fits.hidden).toEqual([]);
    const full = packShelf(notes, 3, 3);
    expect(full.rows.flat().length + full.hidden.length).toBe(10);
    expect(full.rows.flat().length).toBe(8);
    expect(full.rows.flat().concat(full.hidden).map((n) => n.body)).toEqual(notes.map((n) => n.body));
  });
});

describe('recall', () => {
  const now = new Date('2026-06-01T00:00:00Z');
  const settings = { recallCount: 2, recallIntervalDays: 7, excludedNoteIds: [] as string[] };
  const old = note('2024-01-01T00:00:00Z', 'old', { id: 'old' });
  const mid = note('2025-01-01T00:00:00Z', 'mid', { id: 'mid' });
  const fresh = note('2026-05-31T12:00:00Z', 'fresh', { id: 'fresh' });

  it('prefers never-shown old notes and skips brand new ones', () => {
    const picks = selectRecall([fresh, mid, old], [], [], settings, now);
    expect(picks.map((p) => p.noteId)).toEqual(['old', 'mid']);
  });

  it('does not re-show within the interval and honours exclusion', () => {
    const events: RecallEvent[] = [{ id: 'e', noteId: 'old', eventType: 'shown', at: '2026-05-30T00:00:00Z' }];
    expect(selectRecall([mid, old], events, [], settings, now).map((p) => p.noteId)).toEqual(['mid']);
    expect(selectRecall([mid, old], [], [], { ...settings, excludedNoteIds: ['old'] }, now).map((p) => p.noteId)).toEqual(['mid']);
  });

  it('rotates through all candidates over sessions', () => {
    const notes = Array.from({ length: 5 }, (_, i) => note(`202${i}-01-01T00:00:00Z`, String(i), { id: `x${i}` }));
    const events: RecallEvent[] = [];
    const seen = new Set<string>();
    let t = now.getTime();
    for (let session = 0; session < 5; session++) {
      for (const p of selectRecall(notes, events, [], settings, new Date(t))) {
        seen.add(p.noteId);
        events.push({ id: `${session}${p.noteId}`, noteId: p.noteId, eventType: 'shown', at: new Date(t).toISOString() });
      }
      t += 8 * 86_400_000;
    }
    expect(seen.size).toBe(5);
  });

  it('brings back bookmarks whose revisit date has passed', () => {
    const bookmark = { id: 'b', targetType: 'note' as const, targetId: 'mid', revisitAt: '2026-05-01T00:00:00Z' } as never;
    expect(selectRecall([mid, old], [], [bookmark], settings, now)[0]).toMatchObject({ noteId: 'mid' });
  });
});

describe('concept export', () => {
  it('marks empty sections instead of inventing content', () => {
    const concept = { id: 'c', name: '構想', summary: '', sections: { purpose: '目的です' }, status: 'growing', parentConceptId: null } as unknown as Concept;
    const files = buildConceptFiles({
      concept,
      notes: [note('2026-01-01T00:00:00Z', '原文')],
      attachmentsByNote: new Map(),
      relations: [],
      workspace: null,
      sources: [],
      exportedAt: new Date('2026-12-10T00:00:00Z'),
    });
    expect(files.map((f) => f.name)).toContain('memory-context.json');
    const brief = files.find((f) => f.name === 'PROJECT_BRIEF.md')!.content;
    expect(brief).toContain('目的です');
    expect(brief).toContain('（未記入）');
    expect(files.find((f) => f.name === 'IDEAS.md')!.content).toContain('原文');
    JSON.parse(files.find((f) => f.name === 'memory-context.json')!.content);
  });
});
