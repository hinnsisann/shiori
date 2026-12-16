import { describe, expect, it } from 'vitest';
import {
  SpatialGrid,
  relatedAnchor,
  arrangeOnTable,
  boundsOf,
  tableRect,
  clipLine,
  findFreeSpot,
  fitCamera,
  nodeSize,
  resizeInPlace,
  untangle,
  overlaps,
  panBy,
  placeMissing,
  rectBounds,
  toScreen,
  toWorld,
  viewBounds,
  wheelPixels,
  zoomAt,
} from './index';
import type { Camera, Placement } from './index';
import type { Note, Relation, Workspace, WorkspaceNode } from './types';

const size = { width: 1280, height: 720 };

function note(id: string, createdAt: string, body = 'メモ'): Note {
  return { id, schemaVersion: 1, createdAt, updatedAt: createdAt, rev: `r-${id}`, lamport: 1, body, titleOverride: null, summaryOverride: null, categoryIds: [], attachmentIds: [], createdTimeZone: 'Asia/Tokyo', deletedAt: null, demo: false };
}

const emptyInput = { attachmentsByNote: new Map(), relations: [] as Relation[], workspaces: [] as Workspace[], nodesByWorkspace: new Map<string, WorkspaceNode[]>() };

describe('camera (T06)', () => {
  const cam: Camera = { cx: 123.25, cy: -40.5, z: 0.37 };

  it('round-trips world and screen coordinates', () => {
    for (const [x, y] of [
      [0, 0],
      [1e6, -3.5],
      [-845.125, 77],
    ]) {
      const s = toScreen(cam, size, x, y);
      const w = toWorld(cam, size, s.x, s.y);
      expect(Math.abs(w.x - x)).toBeLessThan(1e-6);
      expect(Math.abs(w.y - y)).toBeLessThan(1e-6);
    }
  });

  it('keeps the point under the pointer fixed while zooming', () => {
    const pointer = { x: 900, y: 140 };
    const before = toWorld(cam, size, pointer.x, pointer.y);
    for (const z of [0.05, 1, 3.9]) {
      const next = zoomAt(cam, size, pointer.x, pointer.y, z);
      const after = toWorld(next, size, pointer.x, pointer.y);
      expect(Math.abs(after.x - before.x)).toBeLessThan(1e-6);
      expect(Math.abs(after.y - before.y)).toBeLessThan(1e-6);
    }
    expect(zoomAt(cam, size, 0, 0, 100).z).toBe(4);
  });

  it('pans by screen distance, independent of zoom', () => {
    const moved = panBy(cam, 37, -12);
    const a = toScreen(cam, size, 10, 10);
    const b = toScreen(moved, size, 10, 10);
    expect(b.x - a.x).toBeCloseTo(37, 9);
    expect(b.y - a.y).toBeCloseTo(-12, 9);
  });

  it('keeps the centre on resize', () => {
    const centre = toWorld(cam, size, size.width / 2, size.height / 2);
    const small = { width: 640, height: 500 };
    const after = toWorld(cam, small, small.width / 2, small.height / 2);
    expect(after).toEqual(centre);
  });

  it('converts wheel units to pixels', () => {
    expect(wheelPixels(3, 1, 800)).toBe(48);
    expect(wheelPixels(1, 2, 800)).toBe(800);
    expect(wheelPixels(-120, 0, 800)).toBe(-120);
  });

  it('fits everything with a margin, the origin when empty, and never magnifies a single node', () => {
    expect(fitCamera(null, size)).toEqual({ cx: 0, cy: 0, z: 1 });
    expect(fitCamera(boundsOf([{ x: 50, y: 50, w: 200, h: 60 }]), size).z).toBe(1);
    const far = fitCamera(boundsOf([{ x: -5000, y: 0, w: 200, h: 60 }, { x: 5000, y: 300, w: 200, h: 60 }]), size);
    const view = viewBounds(far, size);
    expect(view.minX).toBeLessThanOrEqual(-5100);
    expect(view.maxX).toBeGreaterThanOrEqual(5100);
    expect(toScreen(far, size, -5100, 0).x).toBeCloseTo(80, 6);
  });
});

describe('spatial grid', () => {
  it('finds only intersecting items and keeps up with moves', () => {
    const grid = new SpatialGrid([
      { id: 'a', x: 0, y: 0, w: 100, h: 100 },
      { id: 'b', x: 3000, y: 0, w: 100, h: 100 },
    ]);
    expect(grid.query({ minX: -60, minY: -60, maxX: 60, maxY: 60 }).map((r) => r.id)).toEqual(['a']);
    grid.insert({ id: 'a', x: 3000, y: 200, w: 100, h: 100 });
    expect(grid.query({ minX: -60, minY: -60, maxX: 60, maxY: 60 })).toEqual([]);
    expect(grid.query({ minX: 2900, minY: -100, maxX: 3100, maxY: 300 }).map((r) => r.id).sort()).toEqual(['a', 'b']);
    expect(grid.collides(rectBounds({ x: 3000, y: 0, w: 10, h: 10 }), 'b')).toBe(false);
  });
});

describe('placement (PLACE-01..04, T10)', () => {
  it('finds a free spot without touching anything already placed', () => {
    const grid = new SpatialGrid();
    const placed = [];
    for (let i = 0; i < 300; i++) {
      const s = nodeSize('text', 'x'.repeat(i % 90));
      const p = { id: `n${i}`, ...findFreeSpot(grid, { x: 0, y: 0 }, s, `n${i}`), ...s };
      for (const q of placed) expect(overlaps(rectBounds(p), rectBounds(q))).toBe(false);
      grid.insert(p);
      placed.push(p);
    }
  });

  it('is deterministic and never moves existing placements', () => {
    const notes = Array.from({ length: 60 }, (_, i) => note(`m${i}`, new Date(Date.UTC(2026, 0, 1) + i * 9 * 3600_000).toISOString(), '本文'.repeat(i % 40)));
    const first = placeMissing([], { ...emptyInput, notes }, 'now');
    const second = placeMissing([], { ...emptyInput, notes }, 'now');
    expect(second).toEqual(first);
    expect(first).toHaveLength(60);
    for (const p of first) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);

    // A note arriving later (sync or phone) is placed around the others; nothing else changes.
    const moved: Placement = { ...first[0], x: 9999, y: -9999, userMoved: true };
    const existing = [moved, ...first.slice(1)];
    const extra = note('late', '2026-03-01T00:00:00Z');
    const added = placeMissing(existing, { ...emptyInput, notes: [...notes, extra] }, 'later');
    expect(added.map((p) => p.targetId)).toEqual(['late']);
    for (const p of existing) expect(overlaps(rectBounds(added[0]), rectBounds(p))).toBe(false);
  });

  it('places a connected note next to its partner', () => {
    const a = note('a', '2026-01-01T00:00:00Z');
    const b = note('b', '2027-06-01T00:00:00Z');
    const relation = { sourceNoteId: 'a', targetNoteId: 'b', status: 'active' } as Relation;
    const [pa, pb] = placeMissing([], { ...emptyInput, notes: [a, b], relations: [relation] }, 'now');
    expect(Math.hypot(pa.x - pb.x, pa.y - pb.y)).toBeLessThan(500);
  });
});

describe('relatedAnchor (Rev.2.1 07.2–07.3)', () => {
  const others = [
    { id: 'a', x: 0, y: 0, text: '古いノートを読み返すと、当時は気づかなかったつながりが見える。' },
    { id: 'b', x: 1000, y: 0, text: '夜の公園のブランコが風で揺れていた。' },
    { id: 'c', x: 200, y: 100, text: '古いノートを読み返す時間を、毎週少しだけ取る。' },
  ];

  it('centres on the notes the new one overlaps with, weighted by overlap', () => {
    const r = relatedAnchor('古いノートを読み返すと、忘れていたつながりが見える。', others)!;
    expect(r.nearIds[0]).toBe('a');
    expect(r.nearIds).not.toContain('b');
    // Between a and c, nearer to a, nowhere near b.
    expect(r.anchor.x).toBeGreaterThanOrEqual(0);
    expect(r.anchor.x).toBeLessThan(200);
    expect(r.anchor.y).toBeLessThan(100);
  });

  it('gives no anchor when nothing is close enough, so the view is used instead', () => {
    expect(relatedAnchor('まったく別の話題。', others)).toBeNull();
    expect(relatedAnchor('', others)).toBeNull();
  });
});

describe('a note that changes size', () => {
  const old = { id: 'n', x: 100, y: 50, w: 200, h: 100 };
  it('keeps its top-left corner, or another corner when that covers a neighbour', () => {
    expect(resizeInPlace(old, { w: 300, h: 400 }, new SpatialGrid([old]))).toEqual({ x: 150, y: 200 });
    const below = { id: 'b', x: 100, y: 300, w: 400, h: 100 };
    const p = resizeInPlace(old, { w: 200, h: 400 }, new SpatialGrid([old, below]));
    expect(p).toEqual({ x: 100, y: -100 });
    expect(resizeInPlace(old, { w: 200, h: 100 }, new SpatialGrid([old, { ...old, id: 'same' }]))).toEqual({ x: 100, y: 50 });
  });

  it('moves only notes that overlap, and only when asked', () => {
    const big = { id: 'big', x: 0, y: 0, w: 400, h: 400 };
    const small = { id: 'small', x: 100, y: 100, w: 200, h: 100 };
    const far = { id: 'far', x: 2000, y: 0, w: 200, h: 100 };
    const moves = untangle([small, big, far], []);
    expect(moves.map((m) => m.id)).toEqual(['small']);
    expect(overlaps(rectBounds({ ...small, ...moves[0] }), rectBounds(big))).toBe(false);
    expect(Math.hypot(moves[0].x - small.x, moves[0].y - small.y)).toBeLessThan(1500);
    expect(untangle([big, far], [])).toEqual([]);
  });
});

describe('clipLine', () => {
  const view = { width: 100, height: 100 };
  it('keeps what can be seen and drops what cannot', () => {
    expect(clipLine({ x: 10, y: 10 }, { x: 90, y: 20 }, view)).toEqual([{ x: 10, y: 10 }, { x: 90, y: 20 }]);
    expect(clipLine({ x: -1000, y: 50 }, { x: 1000, y: 50 }, view, 0, 0)).toEqual([{ x: 0, y: 50 }, { x: 100, y: 50 }]);
    expect(clipLine({ x: 0, y: -50 }, { x: 100, y: -50 }, view)).toBeNull();
    // Its bounds cross the view, the line itself passes a corner.
    expect(clipLine({ x: -100, y: 50 }, { x: 50, y: 250 }, view)).toBeNull();
    expect(clipLine({ x: 50, y: 50 }, { x: 50, y: 50 }, view, 7)).toEqual([{ x: 50, y: 50 }, { x: 50, y: 50 }]);
  });

  it('starts a dashed line on a whole period of the full line', () => {
    const [from] = clipLine({ x: -1000, y: 50 }, { x: 1000, y: 50 }, view, 7)!;
    expect((from.x + 1000) % 7).toBeCloseTo(0);
    expect(from.x).toBeLessThanOrEqual(0);
    expect(from.x).toBeGreaterThan(-12);
  });
});

describe('tables of groups', () => {
  const notes = Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, x: i * 5000, y: 0, w: 200 + (i % 3) * 60, h: 90 + (i % 4) * 50 }));
  it('lays notes side by side without overlap, under one table that holds them all', () => {
    const laid = arrangeOnTable([], notes, { x: 100, y: 200 });
    laid.forEach((a, i) => laid.slice(i + 1).forEach((b) => expect(overlaps(rectBounds(a), rectBounds(b))).toBe(false)));
    const table = rectBounds(tableRect(laid)!);
    for (const n of laid) expect(overlaps(rectBounds(n), table) && rectBounds(n).minX > table.minX && rectBounds(n).maxY < table.maxY).toBe(true);
    expect(table.maxX - table.minX).toBeLessThan(2000);
    expect(tableRect([])).toBeNull();
  });

  it('keeps what already lies there when more come, even one wider than the table', () => {
    const first = arrangeOnTable([], notes.slice(0, 3), { x: 0, y: 0 });
    const wide = { id: 'wide', x: 0, y: 0, w: 3000, h: 100 };
    const more = arrangeOnTable(first, [wide, notes[5]], { x: 0, y: 0 });
    expect(more).toHaveLength(2);
    const grid = new SpatialGrid(first);
    for (const m of more) expect(grid.collides(rectBounds(m))).toBe(false);
  });

  it('keeps new notes off a table', () => {
    const reserved = [{ id: 'table:g', x: 0, y: 0, w: 900, h: 700 }];
    const [p] = placeMissing([], { ...emptyInput, notes: [note('a', '2026-01-01T00:00:00.000Z')], reserved }, 'now', { x: 0, y: 0 });
    expect(overlaps(rectBounds(p), rectBounds(reserved[0]))).toBe(false);
  });
});
