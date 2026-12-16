import { ZONE_HEAD, bookmarkColor, clipLine, relationKind, toScreen } from '@shiori/core';
import type { Camera, Point, RelationKind, Size } from '@shiori/core';
import type { Item, World } from './useWorld';

/** Level of detail: 0 far (dots), 1 dots with names, 2 near (DOM content). Focus is the editor itself. */
export type Lod = 0 | 1 | 2;
const STEPS = [0.25, 0.65];

/** 10% hysteresis so the view does not flicker at a boundary (spec 06). */
export function nextLod(prev: Lod, z: number): Lod {
  let lod = prev;
  while (lod < 2 && z >= STEPS[lod] * 1.1) lod = (lod + 1) as Lod;
  while (lod > 0 && z < STEPS[lod - 1] * 0.9) lod = (lod - 1) as Lod;
  return lod;
}

export const initialLod = (z: number): Lod => (z < STEPS[0] ? 0 : z < STEPS[1] ? 1 : 2);

// Kept in step with the tokens in styles.css.
const INK = '#161616';
const SUB = '#333333';
const WEAK = '#6b6b66';
const LINE = '#9a9a95';
const DARK = '#333333';
const BG = '#f6f6f4';
const ACCENT = '#1d4f7c';
const FONT = '"Hiragino Sans", "Yu Gothic UI", Meiryo, system-ui, sans-serif';
// Rev.2.2 03.2: a zone is told apart by a slightly darker ground, a thin border and its title.
const ZONE_BG = '#efefec';
const ZONE_BORDER = '#d6d6d2';
const ZONE_BORDER_ACTIVE = '#a8a8a3';
const ZONE_DESCRIPTION = '#555555';
const SURFACE = '#ffffff';

export const isZone = (it: Item) => it.kind === 'table' || (it.kind === 'workspace' && it.variant === 'workshop');
export const zoneRole = (it: Item, world: World) => (it.kind === 'table' ? `グループ・${world.tables.get(it.targetId)?.length ?? 0}件` : '記憶を材料に、組み合わせて、可能性を探す場所');

/** Screen radius of a memory dot: isolated 3 px, up to 12 px by real connections (SYN-H03). */
export function dotRadius(degree: number, lod: Lod): number {
  const r = Math.min(12, 3 + 1.5 * Math.sqrt(degree));
  return lod === 0 ? Math.max(2.5, r * 0.85) : r;
}

/** The kind of a link is told by the shape of its line, never by colour alone (SPEC_STUDIO 3-2). */
export const RELATION_LINE: Record<RelationKind, { dash: number[]; width: number }> = {
  similarity: { dash: [], width: 1.2 },
  principle: { dash: [], width: 2.6 },
  complement: { dash: [7, 4], width: 1.4 },
  analogy: { dash: [10, 3, 2, 3], width: 1.4 },
  contrast: { dash: [2, 3], width: 1.6 },
  evolution: { dash: [], width: 1.4 },
  context: { dash: [4, 2, 1, 2], width: 1.2 },
  unknown: { dash: [], width: 1 },
};
const CANDIDATE_DASH = [3, 4];

export interface DrawState {
  world: World;
  cam: Camera;
  size: Size;
  lod: Lod;
  visible: Item[];
  selected: ReadonlySet<string>;
  focusId: string | null;
  labelFor(item: Item): string;
  /** Notes offered by resurfacing mode A: drawn with a thin outline. */
  recall: ReadonlySet<string>;
  /** The table or workshop a carried note would land on if let go now. */
  dropOn: string | null;
  connectFrom: Item | null;
  pointer: Point | null;
  band: { x0: number; y0: number; x1: number; y1: number } | null;
}

/** Where the line from a rectangle's centre toward `p` leaves the rectangle. */
function exitPoint(r: { x: number; y: number; w: number; h: number }, p: Point, pad: number): Point {
  const dx = p.x - r.x;
  const dy = p.y - r.y;
  if (!dx && !dy) return { x: r.x, y: r.y };
  const sx = (r.w / 2 + pad) / Math.abs(dx || 1e-9);
  const sy = (r.h / 2 + pad) / Math.abs(dy || 1e-9);
  const s = Math.min(sx, sy, 1);
  return { x: r.x + dx * s, y: r.y + dy * s };
}

function segment(state: DrawState, a: Item, b: Item): [Point, Point] {
  const { cam, size, lod } = state;
  if (lod === 2) {
    const pa = exitPoint(a, b, 6);
    const pb = exitPoint(b, a, 6);
    return [toScreen(cam, size, pa.x, pa.y), toScreen(cam, size, pb.x, pb.y)];
  }
  return [toScreen(cam, size, a.x, a.y), toScreen(cam, size, b.x, b.y)];
}

/**
 * Draws the visible part of lines that share one style. Links reach far outside the window and
 * every dash costs, so they are cut first. Measured at full screen: dashed lines are faster as one
 * path, plain ones are faster one by one.
 */
function strokeLines(ctx: CanvasRenderingContext2D, lines: [Point, Point][], size: Size, dash: number[] = []) {
  const period = dash.reduce((sum, d) => sum + d, 0);
  ctx.setLineDash(dash);
  ctx.beginPath();
  for (const [p, q] of lines) {
    const seen = clipLine(p, q, size, period);
    if (!seen) continue;
    if (!period) ctx.beginPath();
    ctx.moveTo(seen[0].x, seen[0].y);
    ctx.lineTo(seen[1].x, seen[1].y);
    if (!period) ctx.stroke();
  }
  if (period) ctx.stroke();
  ctx.setLineDash([]);
}

export function drawWorld(ctx: CanvasRenderingContext2D, state: DrawState) {
  const { world, size, lod, cam } = state;
  ctx.clearRect(0, 0, size.width, size.height);
  const item = (id: string) => world.items.get(`memory:${id}`);
  const near = new Set<string>([...state.selected, ...(state.focusId ? [state.focusId] : [])]);

  drawZones(ctx, state);

  // Every link is always drawn, so the space itself is the map of relations (SPEC_REDESIGN 3.2).
  // While something is chosen its links come forward in 藍 and the rest step back; the camera stays.
  // Links sit under everything else (LOD-04) and are tested by their own bounds, not only their ends.
  const thin = lod === 0 ? 0.7 : 1;
  const links = new Map<RelationKind, [Point, Point][]>();
  const chosen = new Map<RelationKind, [Point, Point][]>();
  for (const r of world.relations) {
    const a = item(r.sourceNoteId);
    const b = item(r.targetNoteId);
    if (!a || !b) continue;
    const kind = relationKind(r.type);
    const group = near.has(a.id) || near.has(b.id) ? chosen : links;
    const line = segment(state, a, b);
    const lines = group.get(kind);
    if (lines) lines.push(line);
    else group.set(kind, [line]);
  }
  for (const group of [links, chosen]) {
    ctx.strokeStyle = group === chosen ? ACCENT : LINE;
    ctx.globalAlpha = group === chosen || !near.size ? 1 : 0.35;
    for (const [kind, lines] of group) {
      const { width, dash } = RELATION_LINE[kind];
      ctx.lineWidth = width * thin * (group === chosen ? 1.3 : 1);
      strokeLines(ctx, lines, size, dash);
    }
  }
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1;

  // Links drawn on old boards between cards stay where the user put them.
  const boardLinks: [Point, Point][] = [];
  const boardChosen: [Point, Point][] = [];
  for (const e of world.edges) {
    const a = world.items.get(`node:${e.sourceNodeId}`);
    const b = world.items.get(`node:${e.targetNodeId}`);
    if (!a || !b) continue;
    (near.has(a.id) || near.has(b.id) ? boardChosen : boardLinks).push(segment(state, a, b));
  }
  ctx.strokeStyle = LINE;
  strokeLines(ctx, boardLinks, size);
  ctx.strokeStyle = DARK;
  strokeLines(ctx, boardChosen, size);

  // AI candidates stay faint dotted until the person accepts them; around the chosen note they come forward.
  const offers: [Point, Point][] = [];
  const offersChosen: [Point, Point][] = [];
  for (const c of world.candidates) {
    if (c.exploratory) continue;
    const a = item(c.sourceId);
    const b = item(c.targetId);
    if (!a || !b) continue;
    (near.has(a.id) || near.has(b.id) ? offersChosen : offers).push(segment(state, a, b));
  }
  ctx.strokeStyle = WEAK;
  ctx.globalAlpha = 0.45;
  strokeLines(ctx, offers, size, CANDIDATE_DASH);
  ctx.globalAlpha = 1;
  strokeLines(ctx, offersChosen, size, CANDIDATE_DASH);

  if (state.connectFrom && state.pointer) {
    const p = toScreen(cam, size, state.connectFrom.x, state.connectFrom.y);
    ctx.strokeStyle = INK;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(state.pointer.x, state.pointer.y);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (lod < 2) drawFar(ctx, state);

  if (state.band) {
    const { x0, y0, x1, y1 } = state.band;
    ctx.strokeStyle = SUB;
    ctx.setLineDash([3, 3]);
    ctx.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    ctx.setLineDash([]);
  }
}

/**
 * Zones lie under everything (13.1–13.4): ground, border and, until the DOM takes over at the
 * near level, their title and role. Far away they stay landmarks even when only a few pixels big.
 */
function drawZones(ctx: CanvasRenderingContext2D, state: DrawState) {
  const { cam, size, lod } = state;
  // Benches lie on their zones, so zones go first.
  for (const it of [...state.visible].sort((a, b) => Number(a.kind === 'bench') - Number(b.kind === 'bench'))) {
    if (it.kind === 'bench') {
      // The bench is a surface in its zone; its controls are DOM and appear close up only.
      const a = toScreen(cam, size, it.x - it.w / 2, it.y - it.h / 2);
      ctx.fillStyle = SURFACE;
      ctx.strokeStyle = ZONE_BORDER;
      ctx.lineWidth = 1;
      ctx.fillRect(a.x, a.y, it.w * cam.z, it.h * cam.z);
      ctx.strokeRect(a.x + 0.5, a.y + 0.5, it.w * cam.z, it.h * cam.z);
      if (lod < 2 && it.w * cam.z > 80) {
        ctx.fillStyle = ZONE_DESCRIPTION;
        ctx.textBaseline = 'top';
        ctx.font = `14px ${FONT}`;
        ctx.fillText(lod === 1 ? '作業台 — 材料 → 組み合わせ方 → 生まれた可能性' : '作業台', a.x + 8, a.y + 8);
      }
      continue;
    }
    if (!isZone(it)) continue;
    const a = toScreen(cam, size, it.x - it.w / 2, it.y - it.h / 2);
    const w = it.w * cam.z;
    const h = it.h * cam.z;
    const active = state.selected.has(it.id) || state.focusId === it.id || (Math.abs(cam.cx - it.x) <= it.w / 2 && Math.abs(cam.cy - it.y) <= it.h / 2);
    ctx.fillStyle = ZONE_BG;
    ctx.strokeStyle = state.dropOn === it.id ? ACCENT : active ? ZONE_BORDER_ACTIVE : ZONE_BORDER;
    ctx.lineWidth = state.dropOn === it.id ? 2 : 1;
    ctx.beginPath();
    ctx.roundRect(a.x + 0.5, a.y + 0.5, w, h, Math.max(1, 6 * cam.z));
    ctx.fill();
    ctx.stroke();
    if (lod === 2) continue;
    const title = state.labelFor(it);
    ctx.textBaseline = 'top';
    ctx.fillStyle = INK;
    const px = Math.max(14, Math.min(24, 24 * cam.z * 2));
    ctx.font = `600 ${px}px ${FONT}`;
    const inset = Math.min(12, w / 10);
    // Too small to hold its title: the title sits just above it.
    const fits = ctx.measureText(title).width + inset * 2 <= w && px + inset * 2 <= Math.max(h, ZONE_HEAD * cam.z);
    ctx.fillText(title, a.x + (fits ? inset : 0), fits ? a.y + inset : a.y - px - 4);
    if (lod === 1 && fits) {
      ctx.font = `14px ${FONT}`;
      ctx.fillStyle = ZONE_DESCRIPTION;
      ctx.fillText(zoneRole(it, state.world), a.x + inset, a.y + inset + px + 6);
    }
  }
  ctx.textBaseline = 'middle';
}

/** A 栞 hanging from its note: large enough to find from far away, and told by its shape too. */
function drawMark(ctx: CanvasRenderingContext2D, p: Point, r: number, color: string) {
  const w = 14;
  const h = 24;
  const x = p.x - w / 2;
  const y = p.y - r - h - 2;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w / 2, y + h - 6);
  ctx.lineTo(x, y + h);
  ctx.closePath();
  ctx.fill();
}

/** Far view: real notes as marks whose shape says what they are (P07: not colour alone). */
function drawFar(ctx: CanvasRenderingContext2D, state: DrawState) {
  const { world, cam, size, lod } = state;
  const labels: { item: Item; p: Point; r: number; priority: number }[] = [];
  const marks: { p: Point; r: number; color: string }[] = [];
  for (const it of state.visible) {
    if (isZone(it) || it.kind === 'bench') continue;
    const p = toScreen(cam, size, it.x, it.y);
    if (it.kind === 'workspace') {
      labels.push({ item: it, p, r: 0, priority: 3 });
      continue;
    }
    const focal = it.kind === 'card' && it.focal;
    const degree = it.kind === 'memory' ? (world.degree.get(it.targetId) ?? 0) : focal ? 6 : 4;
    const r = dotRadius(degree, lod);
    const selected = state.selected.has(it.id) || state.focusId === it.id;
    const bookmark = it.kind === 'memory' ? world.bookmarks.get(it.targetId) : undefined;
    if (bookmark) marks.push({ p, r, color: bookmarkColor(bookmark)[2] });
    ctx.fillStyle = selected ? ACCENT : DARK;
    ctx.strokeStyle = DARK;
    ctx.beginPath();
    if (it.variant === 'image') {
      ctx.fillRect(p.x - r, p.y - r, r * 2, r * 2);
    } else if (it.variant === 'audio' || it.variant === 'file') {
      ctx.lineWidth = 1.5;
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.lineWidth = 1;
    if (selected || state.recall.has(it.id)) {
      ctx.strokeStyle = selected ? ACCENT : WEAK;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 4, 0, Math.PI * 2);
      ctx.stroke();
    }
    const priority = selected ? 5 : bookmark ? 4 : state.recall.has(it.id) ? 4 : focal ? 3 : Math.min(2.9, degree / 4);
    // Far away only a few names are shown; nearer, every name that fits.
    if (lod === 1 || priority >= 3 || degree >= 4) labels.push({ item: it, p, r, priority });
  }

  // Last, so a crowd of dots never hides one.
  for (const m of marks) drawMark(ctx, m.p, m.r, m.color);

  labels.sort((a, b) => b.priority - a.priority);
  const taken: { x0: number; y0: number; x1: number; y1: number }[] = [];
  ctx.font = `14px ${FONT}`;
  ctx.textBaseline = 'middle';
  let count = 0;
  const max = lod === 0 ? 14 + marks.length : 400;
  for (const l of labels) {
    if (count >= max) break;
    let text = state.labelFor(l.item);
    if (text.length > 14) text = `${text.slice(0, 13)}…`;
    const w = ctx.measureText(text).width;
    const x0 = l.p.x + l.r + 5;
    const box = { x0, y0: l.p.y - 10, x1: x0 + w, y1: l.p.y + 10 };
    if (box.x1 < 0 || box.x0 > state.size.width || box.y1 < 0 || box.y0 > state.size.height) continue;
    // Lower-priority names give way; the note itself stays drawn and searchable (LOD-03).
    if (taken.some((t) => box.x0 < t.x1 && t.x0 < box.x1 && box.y0 < t.y1 && t.y0 < box.y1)) continue;
    taken.push(box);
    ctx.fillStyle = BG;
    ctx.globalAlpha = 0.85;
    ctx.fillRect(box.x0 - 2, box.y0, w + 4, 20);
    ctx.globalAlpha = 1;
    ctx.fillStyle = l.item.kind === 'workspace' ? INK : SUB;
    ctx.fillText(text, x0, l.p.y);
    count++;
  }
}

/** The far-view mark under a screen point; dense spots return every mark around it. A zone answers only on its title band. */
export function hitFar(state: Pick<DrawState, 'world' | 'cam' | 'size' | 'lod' | 'visible'>, sx: number, sy: number): Item[] {
  const hits: { item: Item; d: number }[] = [];
  for (const it of state.visible) {
    if (it.kind === 'bench') continue;
    if (isZone(it)) {
      const a = toScreen(state.cam, state.size, it.x - it.w / 2, it.y - it.h / 2);
      const band = Math.max(28, ZONE_HEAD * state.cam.z);
      if (sx >= a.x && sx <= a.x + it.w * state.cam.z && sy >= a.y - 28 && sy <= a.y + band) hits.push({ item: it, d: 30 });
      continue;
    }
    const p = toScreen(state.cam, state.size, it.x, it.y);
    const d = Math.hypot(p.x - sx, p.y - sy);
    // At least a 24 px target even for a 3 px dot (LOD-03).
    if (d <= 12) hits.push({ item: it, d });
  }
  return hits.sort((a, b) => a.d - b.d).map((h) => h.item);
}
