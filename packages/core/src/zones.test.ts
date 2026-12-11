import { describe, expect, it } from 'vitest';
import {
  placeBench,
  HARBOR_PLACEMENT,
  HARBOR_SIZE,
  SpatialGrid,
  WORKSHOP_SIZE,
  ZONE_GAP,
  arrangeZones,
  conceptFingerprint,
  conceptReadiness,
  growZone,
  inZone,
  overlaps,
  placeMissing,
  rectBounds,
  spotInZone,
  workshopLayout,
  workspaceAnchor,
  workspaceNodeRect,
} from './index';
import type { Concept, LayoutInput, Note, Placement, Rect, Relation, Workspace, WorkspaceNode } from './index';

const at = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 3600_000).toISOString();

function note(id: string, i: number): Note {
  return { id, schemaVersion: 1, createdAt: at(i), updatedAt: at(i), rev: `r-${id}`, lamport: 1, body: 'メモ', titleOverride: null, summaryOverride: null, categoryIds: [], attachmentIds: [], createdTimeZone: 'Asia/Tokyo', deletedAt: null, demo: false };
}

function concept(id: string, patch: Partial<Concept> = {}): Concept {
  return { id, schemaVersion: 1, createdAt: at(1), updatedAt: at(1), rev: 'r', lamport: 1, name: id, summary: '', sourceNoteIds: ['n0'], sourceWorkspaceId: null, parentConceptId: null, sections: {}, status: 'growing', origin: 'human', lastExportedAt: null, deletedAt: null, ...patch };
}

const workspace = (id: string, i: number) => ({ id, name: id, createdAt: at(i), deletedAt: null }) as Workspace;

function input(patch: Partial<LayoutInput>): LayoutInput {
  return { notes: [], attachmentsByNote: new Map(), relations: [] as Relation[], concepts: [], workspaces: [], nodesByWorkspace: new Map<string, WorkspaceNode[]>(), ...patch };
}

const home = { x: 0, y: 0 };

describe('zones (Rev.2.2 04)', () => {
  it('gives someone starting from nothing a harbor at the reference spot', () => {
    const { put } = arrangeZones([], input({}), 'now', home, true);
    const harbor = put.find((p) => p.id === HARBOR_PLACEMENT)!;
    expect(harbor).toMatchObject({ targetType: 'harbor', w: HARBOR_SIZE.w, h: HARBOR_SIZE.h });
    expect(harbor.x - harbor.w / 2).toBe(900);
    expect(harbor.y - harbor.h / 2).toBe(400);
  });

  it('never moves memories, keeps zones clear of them, and changes nothing when run again', () => {
    const notes = Array.from({ length: 80 }, (_, i) => note(`n${i}`, i * 5));
    const memories = placeMissing([], input({ notes }), 'now');
    const board = [
      { id: 'c1', workspaceId: 'w', kind: 'note', refId: 'n1', x: 0, y: 60, width: 240, height: 120 },
      { id: 'c2', workspaceId: 'w', kind: 'note', refId: 'n2', x: 400, y: 300, width: 240, height: 120 },
    ] as WorkspaceNode[];
    const legacy: Placement = { id: 'workspace:w', targetType: 'workspace', targetId: 'w', variant: 'workspace', x: 100, y: 14, w: 200, h: 28, userMoved: false, updatedAt: 'old' };
    const oldConcept: Placement = { id: 'concept:k', targetType: 'concept', targetId: 'k', variant: 'concept', x: -3000, y: -3000, w: 300, h: 100, userMoved: false, updatedAt: 'old' };
    const existing = [...memories, legacy, oldConcept];
    const data = input({ notes, workspaces: [workspace('w', 0)], concepts: [concept('k')], nodesByWorkspace: new Map([['w', board]]) });
    const { put, shiftCards } = arrangeZones(existing, data, 'now', home, true);

    expect(put.some((p) => p.targetType === 'memory')).toBe(false);
    expect(shiftCards).toEqual([]);
    const zone = put.find((p) => p.id === 'workspace:w')!;
    const harbor = put.find((p) => p.id === HARBOR_PLACEMENT)!;
    expect(zone).toMatchObject({ variant: 'workshop', w: WORKSHOP_SIZE.w, h: WORKSHOP_SIZE.h });
    // The board keeps its arrangement and its cards stay inside the zone.
    const cards = board.map((c) => workspaceNodeRect(workspaceAnchor(zone), c));
    expect(cards[1].x - cards[0].x).toBe(400);
    for (const c of cards) expect(inZone(zone, c)).toBe(true);
    for (const z of [zone, harbor]) for (const m of memories) expect(overlaps(rectBounds(z, ZONE_GAP - 1), rectBounds(m))).toBe(false);
    expect(overlaps(rectBounds(zone), rectBounds(harbor))).toBe(false);
    // The concept that lay in the open now lies in the harbor.
    expect(inZone(harbor, put.find((p) => p.id === 'concept:k')!)).toBe(true);

    const after = [...existing.filter((p) => !put.some((q) => q.id === p.id)), ...put];
    expect(arrangeZones(after, data, 'later', home, false)).toEqual({ put: [], shiftCards: [] });
    expect(arrangeZones(after, data, 'later', home, true)).toEqual({ put: [], shiftCards: [] });
  });

  it('moves cards of an old board that lay left of or above its label below the title band', () => {
    const board = [{ id: 'c1', workspaceId: 'w', kind: 'text', x: -300, y: -50, width: 240, height: 120 }] as WorkspaceNode[];
    const { put, shiftCards } = arrangeZones([], input({ workspaces: [workspace('w', 0)], nodesByWorkspace: new Map([['w', board]]) }), 'now', home, true);
    expect(shiftCards).toEqual([{ workspaceId: 'w', dx: 300, dy: 50 }]);
    const zone = put.find((p) => p.id === 'workspace:w')!;
    expect(inZone(zone, workspaceNodeRect(workspaceAnchor(zone), { ...board[0], x: 0, y: 0 }))).toBe(true);
  });

  it('puts a second workshop next to the first one', () => {
    const { put } = arrangeZones([], input({ workspaces: [workspace('a', 0), workspace('b', 1)] }), 'now', home, true);
    const [a, b] = ['workspace:a', 'workspace:b'].map((id) => put.find((p) => p.id === id)!);
    expect(overlaps(rectBounds(a, ZONE_GAP - 1), rectBounds(b))).toBe(false);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(WORKSHOP_SIZE.w * 2);
  });

  it('fills the harbor row by row and grows it downward when full, never onto others', () => {
    const many = Array.from({ length: 20 }, (_, i) => concept(`k${i}`));
    const { put } = arrangeZones([], input({ concepts: many }), 'now', home, true);
    const harbor = put.find((p) => p.id === HARBOR_PLACEMENT)!;
    expect(harbor.h).toBeGreaterThan(HARBOR_SIZE.h);
    expect(harbor.x - harbor.w / 2).toBe(900);
    expect(harbor.y - harbor.h / 2).toBe(400);
    const placed = put.filter((p) => p.targetType === 'concept');
    expect(placed).toHaveLength(20);
    for (const p of placed) expect(inZone(harbor, p)).toBe(true);
    for (const p of placed) for (const q of placed) if (p !== q) expect(overlaps(rectBounds(p), rectBounds(q))).toBe(false);
  });

  it('refuses to grow into something else', () => {
    const zone = { id: 'z', x: 500, y: 400, w: 1000, h: 800 };
    const grid = new SpatialGrid([
      { id: 'below', x: 500, y: 900, w: 100, h: 100 },
      { id: 'right', x: 1100, y: 400, w: 100, h: 100 },
    ]);
    expect(growZone(zone, grid, { w: 300, h: 100 }, () => false)).toBeNull();
    expect(spotInZone(zone, [], { w: 300, h: 100 })).toEqual({ x: 194, y: 154 });
  });

  it('lays the focal thought in the middle and the others around it without overlap', () => {
    const card = { width: 240, height: 120 };
    const area = { w: WORKSHOP_SIZE.w - 88, h: 600 };
    const spots = workshopLayout(12, card, area);
    expect(spots[0]).toEqual({ x: area.w / 2 - 120, y: area.h / 2 - 60 });
    const rects = spots.map((p, i) => ({ id: String(i), x: p.x + 120, y: p.y + 60, w: 240, h: 120 }));
    for (const a of rects) for (const b of rects) if (a !== b) expect(overlaps(rectBounds(a), rectBounds(b))).toBe(false);
    for (const r of rects.slice(0, 9)) expect(r.x - 120 >= 0 && r.x + 120 <= area.w && r.y - 60 >= 0 && r.y + 60 <= area.h).toBe(true);
  });
});

describe('concept readiness (Rev.2.2 09.2)', () => {
  const has = (id: string) => id === 'n0';
  const complete = { purpose: '忘れずに気づける', approach: '色が変わる鉢', nextActions: '試作する' };

  it('is ready only when adopted, complete, nothing essential missing and the package built from this content', () => {
    expect(conceptReadiness(concept('a', { status: 'candidate', sections: complete }), has).state).toBe('proposal');
    expect(conceptReadiness(concept('a', { sections: { purpose: 'x' } }), has)).toEqual({ state: 'developing', unmet: ['実現方法または検証方法', '最初の具体的な行動'] });
    expect(conceptReadiness(concept('a', { sections: complete, sourceNoteIds: ['gone'] }), has).unmet).toEqual(['参照できる元の記憶']);
    expect(conceptReadiness(concept('a', { sections: { ...complete, missingInfo: '予算' } }), has).state).toBe('needs-input');
    const c = concept('a', { sections: complete });
    expect(conceptReadiness(c, has).state).toBe('preparing');
    const prepared = { ...c, launch: { fingerprint: conceptFingerprint(c), domain: 'software' as const, files: ['README.md'], fullTextNoteIds: [], claudeMd: false, preparedAt: at(2) } };
    expect(conceptReadiness(prepared, has)).toEqual({ state: 'ready', unmet: [] });
    // Any change to the content makes the package stale again.
    expect(conceptReadiness({ ...prepared, sections: { ...complete, nextActions: '別の一歩' } }, has).state).toBe('preparing');
    expect(conceptReadiness({ ...prepared, status: 'started' }, has).state).toBe('started');
    expect(conceptReadiness({ ...prepared, status: 'paused' }, has).state).toBe('paused');
    expect(conceptReadiness({ ...prepared, deletedAt: at(3) }, has).state).toBe('dismissed');
  });

  it('ignores the order of sections and empty ones in the fingerprint', () => {
    expect(conceptFingerprint(concept('a', { sections: { purpose: 'p', approach: 'a', risks: ' ' } }))).toBe(conceptFingerprint(concept('a', { sections: { approach: 'a', purpose: 'p' } })));
  });
});

describe('placeBench', () => {
  const zone = { id: 'workspace:w', targetType: 'workspace' as const, targetId: 'w', variant: 'workshop' as const, x: 560, y: 380, w: 1120, h: 760, userMoved: false, updatedAt: 't' };
  it('uses free room inside the zone, else grows it downward without moving its corner', () => {
    expect(placeBench(zone, [], new SpatialGrid([zone]), 'w', 't')?.zone).toBe(zone);
    const card = { id: 'card:c', x: 560, y: 380, w: 240, h: 120 };
    const placed = placeBench(zone, [card], new SpatialGrid<Rect>([zone, card]), 'w', 't')!;
    expect(placed.zone.x - placed.zone.w / 2).toBe(0);
    expect(placed.zone.y - placed.zone.h / 2).toBe(0);
    expect(placed.zone.h).toBeGreaterThan(760);
    const b = placed.bench;
    expect(b.y - b.h / 2).toBeGreaterThanOrEqual(760 - 44);
    expect(b.y + b.h / 2).toBeLessThanOrEqual(placed.zone.h);
  });
});
