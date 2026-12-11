import type { Point } from './camera';
import { SpatialGrid, rectBounds, type Rect } from './spatial';
import { ZONE_HEAD, ZONE_PAD, extentOf, findFreeSpot, nodeSize, placementId, workspaceAnchor, workspaceNodeRect, type LayoutInput, type Placement } from './placement';

/**
 * Rev.2.2: the free ocean holds two kinds of places with a border — workshops (one per
 * workspace) and the launch harbor (one, for concepts). Both are placements in the same
 * world: a workshop is the workspace's own placement grown to the size of its zone.
 */
export const WORKSHOP_SIZE = { w: 1120, h: 760 };
export const HARBOR_SIZE = { w: 1040, h: 720 };
/** 03.3: the least distance between a zone and anything else. */
export const ZONE_GAP = 160;
export const HARBOR_ID = 'main';
export const HARBOR_PLACEMENT = placementId('harbor', HARBOR_ID);
/** 04.2: where the zones go for someone who starts from nothing, as top-left offsets from home. */
const FIRST_WORKSHOP = { x: 900, y: -550 };
const FIRST_HARBOR = { x: 900, y: 400 };
/** Spacing of the grid the contents of a zone are fitted to, and between neighbours in it. */
const CELL = 24;
const GROW_STEP = 240;

const topLeft = (r: Rect): Point => ({ x: r.x - r.w / 2, y: r.y - r.h / 2 });
const centred = (corner: Point, size: { w: number; h: number }) => ({ x: corner.x + size.w / 2, y: corner.y + size.h / 2 });

/** The part of a zone below its title band, top-left based. */
export function zoneContent(zone: Rect): { x: number; y: number; w: number; h: number } {
  const c = topLeft(zone);
  return { x: c.x + ZONE_PAD, y: c.y + ZONE_HEAD, w: zone.w - ZONE_PAD * 2, h: zone.h - ZONE_HEAD - ZONE_PAD };
}

/** True when the centre of `r` lies in the zone: what counts as "in" it for layout, never for membership. */
export function inZone(zone: Rect, r: Pick<Rect, 'x' | 'y'>): boolean {
  return Math.abs(r.x - zone.x) <= zone.w / 2 && Math.abs(r.y - zone.y) <= zone.h / 2;
}

function clear(grid: SpatialGrid<Rect>, rect: Rect, gap: number, ignore: (id: string) => boolean): boolean {
  return grid.query(rectBounds(rect, gap)).every((it) => ignore(it.id));
}

/**
 * The first free cell of the zone's content area, read row by row, so its contents line up
 * without anyone arranging them (07.5). Null when the zone is full.
 */
export function spotInZone(zone: Rect, taken: Rect[], size: { w: number; h: number }): Point | null {
  const c = zoneContent(zone);
  const occupied = new SpatialGrid(taken);
  for (let y = c.y; y + size.h <= c.y + c.h; y += CELL) {
    for (let x = c.x; x + size.w <= c.x + c.w; x += CELL) {
      const p = centred({ x, y }, size);
      if (!occupied.collides(rectBounds({ ...p, ...size }, CELL))) return p;
    }
  }
  return null;
}

/**
 * 04.4: makes room for `need` more by growing the zone down, else to the right. The top-left
 * corner never moves, so nothing inside shifts, and nothing outside is pushed. Null when both
 * directions are blocked.
 */
export function growZone<T extends Rect>(zone: T, grid: SpatialGrid<Rect>, need: { w: number; h: number }, isOwn: (id: string) => boolean): T | null {
  const corner = topLeft(zone);
  const steps = (n: number) => Math.ceil((n + CELL) / GROW_STEP) * GROW_STEP;
  for (const size of [
    { w: zone.w, h: zone.h + steps(need.h) },
    { w: zone.w + steps(need.w), h: zone.h },
  ]) {
    const next = { ...zone, ...size, ...centred(corner, size) };
    if (clear(grid, next, ZONE_GAP, (id) => id === zone.id || isOwn(id))) return next;
  }
  return null;
}

/**
 * 07.5: the thought being considered in the middle and the others around it, as offsets
 * from the workspace anchor. More than fit around it continue in rows below.
 */
export function workshopLayout(count: number, card: { width: number; height: number }, area: { w: number; h: number }): Point[] {
  const centre = { x: area.w / 2 - card.width / 2, y: area.h / 2 - card.height / 2 };
  const ring = 8;
  return Array.from({ length: count }, (_, i) => {
    if (i === 0) return centre;
    if (i <= ring) {
      const angle = -Math.PI / 2 + ((i - 1) / ring) * Math.PI * 2;
      return { x: Math.round(centre.x + Math.cos(angle) * (card.width + 120)), y: Math.round(centre.y + Math.sin(angle) * (card.height + 90)) };
    }
    const k = i - ring - 1;
    const columns = Math.max(1, Math.floor((area.w + CELL) / (card.width + CELL)));
    return { x: (k % columns) * (card.width + CELL), y: area.h + CELL + Math.floor(k / columns) * (card.height + CELL) };
  });
}

/** A new workshop: next to the last one, otherwise beside home (04.2, 07.2). */
export function newWorkshopSpot(grid: SpatialGrid<Rect>, size: { w: number; h: number }, id: string, near: Rect | null, home: Point): Point {
  const want = near ? { x: near.x + near.w / 2 + ZONE_GAP + size.w / 2, y: near.y - near.h / 2 + size.h / 2 } : centred({ x: home.x + FIRST_WORKSHOP.x, y: home.y + FIRST_WORKSHOP.y }, size);
  return clear(grid, { id, ...want, ...size }, ZONE_GAP, () => false) ? want : findFreeSpot(grid, want, size, id, ZONE_GAP);
}

export interface ZoneChanges {
  /** Placements to write: new or converted zones and concepts laid into the harbor. */
  put: Placement[];
  /** Card offsets to shift so that every card of an old board sits below the title band. */
  shiftCards: { workspaceId: string; dx: number; dy: number }[];
}

/**
 * Rev.2.2 04/15: gives the world its harbor, turns every live workspace into a workshop zone,
 * and lays concepts that have no place into the harbor. Memories are never moved; an old board
 * keeps its cards' arrangement and moves as a whole only when its zone would cover something.
 * With `relocateConcepts` (the one-time migration) concepts lying outside the harbor move in.
 * Running it again on its own result changes nothing.
 */
export function arrangeZones(existing: Placement[], input: LayoutInput, now: string, home: Point, relocateConcepts: boolean): ZoneChanges {
  const placed = new Map(existing.map((p) => [p.id, p]));
  const live = new Set(input.workspaces.filter((w) => !w.deletedAt).map((w) => w.id));
  const legacy = (p: Placement) => p.targetType === 'workspace' && p.variant !== 'workshop' && live.has(p.targetId);
  const grid = new SpatialGrid<Rect>();
  for (const p of existing) {
    if (legacy(p) || (relocateConcepts && p.targetType === 'concept')) continue;
    grid.insert(p);
    if (p.targetType === 'workspace') for (const node of input.nodesByWorkspace.get(p.targetId) ?? []) grid.insert(workspaceNodeRect(workspaceAnchor(p), node));
  }
  const put: Placement[] = [];
  const shiftCards: ZoneChanges['shiftCards'] = [];
  const write = (p: Placement) => {
    grid.remove(p.id);
    grid.insert(p);
    placed.set(p.id, p);
    const i = put.findIndex((q) => q.id === p.id);
    if (i >= 0) put[i] = p;
    else put.push(p);
  };
  const empty = !existing.some((p) => p.targetType === 'memory');

  let harbor = placed.get(HARBOR_PLACEMENT);
  if (!harbor) {
    const want = centred({ x: home.x + FIRST_HARBOR.x, y: home.y + FIRST_HARBOR.y }, HARBOR_SIZE);
    const spot = empty || clear(grid, { id: HARBOR_PLACEMENT, ...want, ...HARBOR_SIZE }, ZONE_GAP, () => false) ? want : findFreeSpot(grid, want, HARBOR_SIZE, HARBOR_PLACEMENT, ZONE_GAP);
    harbor = { id: HARBOR_PLACEMENT, targetType: 'harbor', targetId: HARBOR_ID, variant: 'harbor', ...HARBOR_SIZE, ...spot, userMoved: false, updatedAt: now };
    write(harbor);
  }

  const workspaces = input.workspaces.filter((w) => !w.deletedAt).sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1));
  let lastWorkshop = [...placed.values()].filter((p) => p.variant === 'workshop').at(-1) ?? null;
  for (const workspace of workspaces) {
    const id = placementId('workspace', workspace.id);
    const old = placed.get(id);
    if (old?.variant === 'workshop') continue;
    const nodes = input.nodesByWorkspace.get(workspace.id) ?? [];
    const e = extentOf(nodes);
    const shift = { dx: Math.max(0, -e.minX), dy: Math.max(0, -e.minY) };
    const size = { w: Math.max(WORKSHOP_SIZE.w, e.maxX + shift.dx + ZONE_PAD * 2), h: Math.max(WORKSHOP_SIZE.h, e.maxY + shift.dy + ZONE_HEAD + ZONE_PAD) };
    // An old board stays where it was when its zone fits there; otherwise the zone, cards and all, goes to free ground nearby.
    let spot: Point;
    if (old) {
      const anchor = workspaceAnchor(old);
      const stay = centred({ x: anchor.x - shift.dx - ZONE_PAD, y: anchor.y - shift.dy - ZONE_HEAD }, size);
      spot = clear(grid, { id, ...stay, ...size }, ZONE_GAP, () => false) ? stay : findFreeSpot(grid, stay, size, id, ZONE_GAP);
    } else spot = newWorkshopSpot(grid, size, id, lastWorkshop, home);
    const zone: Placement = { id, targetType: 'workspace', targetId: workspace.id, variant: 'workshop', ...size, ...spot, userMoved: old?.userMoved ?? false, updatedAt: now };
    write(zone);
    for (const node of nodes) grid.insert(workspaceNodeRect(workspaceAnchor(zone), { ...node, x: node.x + shift.dx, y: node.y + shift.dy }));
    if (shift.dx || shift.dy) shiftCards.push({ workspaceId: workspace.id, ...shift });
    lastWorkshop = zone;
  }

  const concepts = input.concepts.filter((c) => !c.deletedAt).sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1));
  for (const concept of concepts) {
    const id = placementId('concept', concept.id);
    const old = placed.get(id);
    if (old && (!relocateConcepts || inZone(harbor, old))) continue;
    const size = nodeSize('concept', `${concept.name}\n${concept.summary}`);
    const p = placeInHarbor(harbor, [...placed.values()], grid, size, id);
    if (p.harbor !== harbor) {
      harbor = { ...p.harbor, updatedAt: now };
      write(harbor);
    }
    write({ id, targetType: 'concept', targetId: concept.id, variant: 'concept', ...size, ...p.spot, userMoved: old?.userMoved ?? false, updatedAt: now });
  }
  return { put, shiftCards };
}

/**
 * A spot for a concept inside the harbor, growing the harbor when it is full (04.4). When it
 * cannot grow either, the concept goes to free ground beside it and `outside` says so.
 */
export function placeInHarbor(harbor: Placement, placements: Iterable<Rect>, grid: SpatialGrid<Rect>, size: { w: number; h: number }, id: string): { spot: Point; harbor: Placement; outside: boolean } {
  const inside = (zone: Rect) => [...placements].filter((r) => r.id.startsWith('concept:') && r.id !== id && inZone(zone, r));
  const spot = spotInZone(harbor, inside(harbor), size);
  if (spot) return { spot, harbor, outside: false };
  const own = new Set(inside(harbor).map((r) => r.id));
  const grown = growZone(harbor, grid, size, (other) => own.has(other));
  const again = grown && spotInZone(grown, inside(grown), size);
  if (grown && again) return { spot: again, harbor: grown, outside: false };
  return { spot: findFreeSpot(grid, { x: harbor.x, y: harbor.y + harbor.h / 2 + size.h }, size, id), harbor, outside: true };
}

/** Rev.2.3 03.1: the bench of a workshop, inside its zone (width within 760–920 WU). */
export const BENCH_SIZE = { w: 920, h: 600 };
const BENCH_GAP = 24;

/**
 * Places a bench in a workshop zone: in free room inside it when there is some, otherwise
 * below (or else to the right of) what is there, growing the zone. The top-left never moves,
 * so cards stay where they are. Null when the zone cannot grow without touching others.
 */
export function placeBench(zone: Placement, taken: Rect[], grid: SpatialGrid<Rect>, workspaceId: string, now: string): { zone: Placement; bench: Placement } | null {
  const make = (x: number, y: number, z: Placement) => ({ zone: z, bench: { id: placementId('bench', workspaceId), targetType: 'bench' as const, targetId: workspaceId, variant: 'bench' as const, x, y, w: BENCH_SIZE.w, h: BENCH_SIZE.h, userMoved: false, updatedAt: now } });
  const inside = spotInZone(zone, taken, BENCH_SIZE);
  if (inside) return make(inside.x, inside.y, zone);
  const own = new Set([zone.id, ...taken.map((t) => (t as Rect & { id?: string }).id).filter(Boolean)]);
  const grown = growZone(zone, grid, { w: BENCH_SIZE.w + BENCH_GAP, h: BENCH_SIZE.h + BENCH_GAP }, (id) => own.has(id));
  if (!grown) return null;
  const corner = { x: zone.x - zone.w / 2, y: zone.y - zone.h / 2 };
  const next = { ...grown, updatedAt: now };
  if (grown.h > zone.h) return make(corner.x + ZONE_PAD + BENCH_SIZE.w / 2, corner.y + zone.h - ZONE_PAD + BENCH_GAP + BENCH_SIZE.h / 2, next);
  return make(corner.x + zone.w - ZONE_PAD + BENCH_GAP + BENCH_SIZE.w / 2, corner.y + ZONE_HEAD + BENCH_SIZE.h / 2, next);
}
