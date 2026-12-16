import type { Point } from './camera';
import { SpatialGrid, rectBounds, type Rect } from './spatial';
import type { Attachment, Note, Relation, TextSize, Workspace, WorkspaceNode } from './types';
import { bigrams, jaccard } from './ai';

/**
 * PLACE-01..05: every note, concept and workspace label has one lasting world
 * position. Positions are chosen once and only change when the user drags.
 */
/** 'concept' and 'harbor' remain only in rows stored before concepts moved to the studio; they are not shown. */
export const PLACEMENT_TARGETS = ['memory', 'concept', 'workspace', 'harbor', 'bench'] as const;
export type PlacementTarget = (typeof PLACEMENT_TARGETS)[number];

/** What a node shows, which decides its base size and far-view mark. */
export type NodeVariant = 'text' | 'long' | 'image' | 'audio' | 'file' | 'concept' | 'workspace' | 'workshop' | 'harbor' | 'bench';

export interface Placement extends Rect {
  /** `${targetType}:${targetId}` */
  id: string;
  targetType: PlacementTarget;
  targetId: string;
  variant: NodeVariant;
  /** True once the user has dragged it; automatic placement never touches such a node. */
  userMoved: boolean;
  updatedAt: string;
  /** The content this size was measured for; a memory is measured again when it differs. */
  fitFor?: string;
  /** The group whose table this note lies on, on this device; it counts only while the note is in that group. */
  tableOf?: string;
}

export const placementId = (type: PlacementTarget, id: string) => `${type}:${id}`;

export const GOLDEN_ANGLE = 2.39996;
/** Free space kept around each node: Rev.2.1 04.3 asks for 48–120 between neighbours. */
export const NODE_GAP = 48;
const SPIRAL_STEP = 48;
const CANDIDATES = 256;

export function hash32(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Excerpt shown at the middle zoom; the node's height is sized for exactly this. */
export const EXCERPT_CHARS = 140;
const LINE_WU = 26;
const CHAR_WU = 15;
const META_WU = 26;

export function noteVariant(note: Pick<Note, 'body'>, attachments: Pick<Attachment, 'mime'>[]): NodeVariant {
  const first = attachments[0]?.mime ?? '';
  if (first.startsWith('image/')) return 'image';
  if (first.startsWith('audio/')) return 'audio';
  if (!note.body.trim() && attachments.length) return 'file';
  return note.body.length > 160 ? 'long' : 'text';
}

/** Base size in WU (PLACE-03). Text wraps, so the height follows the excerpt length. */
export function nodeSize(variant: NodeVariant, text: string): { w: number; h: number } {
  if (variant === 'workspace') return { w: 200, h: 28 };
  if (variant === 'image') return { w: 220, h: 220 * 0.66 + META_WU + LINE_WU };
  if (variant === 'audio' || variant === 'file') return { w: 220, h: META_WU + LINE_WU * 2 };
  const w = variant === 'concept' ? 300 : variant === 'long' ? 320 : text.length > 60 ? 260 : 200;
  const lines = text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil((line.length * CHAR_WU) / (w - 8))), 0);
  const maxLines = variant === 'concept' ? 5 : 6;
  return { w, h: META_WU + Math.min(maxLines, Math.max(1, lines)) * LINE_WU + (variant === 'concept' ? LINE_WU : 0) };
}

/** Width of a sticky note: longer text gets a wider note, so it never becomes a thin tower. */
export function stickyWidth(variant: NodeVariant, body: string, textSize: TextSize = 'normal'): number {
  const chars = body.length;
  const base = chars > 2500 ? 720 : chars > 1200 ? 560 : chars > 500 ? 440 : chars > 160 ? 320 : chars > 60 ? 260 : 200;
  const scale = { normal: 1, large: 1.25, xlarge: 1.6 }[textSize];
  return Math.round(Math.max(variant === 'text' || variant === 'long' ? 0 : 220, base) * scale);
}

/**
 * Where a note goes when its size changes: it keeps its top-left corner, so it grows down and
 * to the right. When that would cover a neighbour, another corner is kept if it covers less.
 * Nothing else moves, and the note never leaves the place the person knows it by.
 */
export function resizeInPlace(old: Rect, size: { w: number; h: number }, grid: SpatialGrid<Rect>): Point {
  const dx = (size.w - old.w) / 2;
  const dy = (size.h - old.h) / 2;
  let best = { x: old.x + dx, y: old.y + dy };
  let least = Infinity;
  for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1], [0, 1], [0, 0]]) {
    const p = { x: old.x + sx * dx, y: old.y + sy * dy };
    const b = rectBounds({ ...p, ...size });
    let covered = 0;
    for (const other of grid.query(b)) {
      if (other.id === old.id) continue;
      const o = rectBounds(other);
      covered += (Math.min(b.maxX, o.maxX) - Math.max(b.minX, o.minX)) * (Math.min(b.maxY, o.maxY) - Math.max(b.minY, o.minY));
    }
    if (covered < least) {
      least = covered;
      best = p;
    }
    if (!covered) break;
  }
  return best;
}

/**
 * Asked for by the person: the notes that overlap something go to the nearest free ground, the
 * larger ones staying put. Returns only the notes that have to move, with their new centres.
 */
export function untangle(notes: Rect[], fixed: Iterable<Rect>): { id: string; x: number; y: number }[] {
  const grid = new SpatialGrid<Rect>(fixed);
  const moves: { id: string; x: number; y: number }[] = [];
  for (const note of [...notes].sort((a, b) => b.w * b.h - a.w * a.h || (a.id < b.id ? -1 : 1))) {
    let placed = note;
    if (grid.collides(rectBounds(note))) {
      const spot = findFreeSpot(grid, note, note, note.id, NODE_GAP / 2);
      placed = { ...note, ...spot };
      moves.push({ id: note.id, ...spot });
    }
    grid.insert(placed);
  }
  return moves;
}

/**
 * PLACE-04: the first free spot on a golden-angle spiral around `anchor`.
 * The start angle comes from the id, so the result is stable and nothing
 * already placed is pushed aside. Falls back to ever wider rings.
 */
export function findFreeSpot(grid: SpatialGrid, anchor: Point, size: { w: number; h: number }, id: string, gap = NODE_GAP): Point {
  const start = (hash32(id) / 2 ** 32) * Math.PI * 2;
  for (let ring = 0; ring < 8; ring++) {
    const step = SPIRAL_STEP * 2 ** ring;
    for (let k = 0; k < CANDIDATES; k++) {
      const r = step * Math.sqrt(k);
      const angle = start + k * GOLDEN_ANGLE;
      const p = { x: anchor.x + r * Math.cos(angle), y: anchor.y + r * Math.sin(angle) };
      if (!grid.collides(rectBounds({ ...p, w: size.w, h: size.h }, gap))) return p;
    }
  }
  // Practically unreachable; still a deterministic, finite position.
  return { x: anchor.x + SPIRAL_STEP * 2 ** 8 * 16 * Math.cos(start), y: anchor.y + SPIRAL_STEP * 2 ** 8 * 16 * Math.sin(start) };
}

const DAY_MS = 86_400_000;

/**
 * Where a note with no position starts looking for space: next to a note it is
 * connected to, otherwise along a slow spiral of time, so that notes from the
 * same days end up near each other without forming rows or columns.
 */
export function timeAnchor(createdAt: string, epochMs: number, id: string): Point {
  const days = Math.max(0, (Date.parse(createdAt) - epochMs) / DAY_MS);
  const angle = days * 0.11;
  const radius = 260 + days * 7;
  // A stable offset keeps a single day from becoming one tight clump.
  const jitter = hash32(id);
  return { x: radius * Math.cos(angle) + ((jitter & 0xff) - 128), y: radius * Math.sin(angle) + (((jitter >>> 8) & 0xff) - 128) };
}

export interface LayoutInput {
  notes: Note[];
  attachmentsByNote: Map<string, Attachment[]>;
  relations: Relation[];
  workspaces: Workspace[];
  nodesByWorkspace: Map<string, WorkspaceNode[]>;
  /** The measured size of a note; without it the size is estimated from the text. */
  noteSize?(note: Note, files: Attachment[]): { w: number; h: number; fitFor?: string };
  /** Ground that is taken without having a placement of its own: the tables of groups. */
  reserved?: Rect[];
}

/** Label size of a workspace name; the label sits at the workspace anchor. */
export const WORKSPACE_LABEL = { w: 200, h: 28 };

/**
 * A workspace is a place in the world (WORK-01): its anchor is the label's top-left,
 * and each card is stored as an offset from it, so moving the place moves its cards.
 */
export function workspaceNodeRect(anchor: Point, node: Pick<WorkspaceNode, 'id' | 'x' | 'y' | 'width' | 'height'>): Rect {
  return { id: `node:${node.id}`, x: anchor.x + node.x + node.width / 2, y: anchor.y + node.y + node.height / 2, w: node.width, h: node.height };
}

/** Rev.2.2 03.3: inner margin of a zone, and the band at its top that holds the title and its role. */
export const ZONE_PAD = 44;
export const ZONE_HEAD = 104;

/**
 * Placements store centres. A Rev.2.2 workshop placement is the whole zone and its cards start
 * below the title band; an older one (variant 'workspace') was only the label, its top-left the anchor.
 */
export const workspaceAnchor = (p: Pick<Placement, 'x' | 'y' | 'w' | 'h' | 'variant'>): Point =>
  p.variant === 'workshop' ? { x: p.x - p.w / 2 + ZONE_PAD, y: p.y - p.h / 2 + ZONE_HEAD } : { x: p.x - p.w / 2, y: p.y - p.h / 2 };

export function extentOf(nodes: Pick<WorkspaceNode, 'x' | 'y' | 'width' | 'height'>[]) {
  let minX = 0;
  let minY = 0;
  let maxX = WORKSPACE_LABEL.w;
  let maxY = WORKSPACE_LABEL.h;
  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.width);
    maxY = Math.max(maxY, n.y + n.height);
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Gives a position to every note that has none, without moving existing
 * placements. Used for the one-time migration and for notes that arrive by
 * sync or from the phone (PLACE-02). Deterministic for the same input.
 * Zones are laid out by `arrangeZones` (Rev.2.2).
 */
export function placeMissing(existing: Placement[], input: LayoutInput, now: string, home?: Point): Placement[] {
  const grid = new SpatialGrid<Rect>([...existing, ...(input.reserved ?? [])]);
  const placed = new Map(existing.map((p) => [p.id, p]));
  // Zones are reserved ground (Rev.2.2 04.3); their cards are already inside them.
  for (const p of existing) {
    if (p.targetType !== 'workspace') continue;
    for (const node of input.nodesByWorkspace.get(p.targetId) ?? []) grid.insert(workspaceNodeRect(workspaceAnchor(p), node));
  }
  const neighbours = new Map<string, string[]>();
  for (const r of input.relations) {
    if (r.status === 'removed') continue;
    neighbours.set(r.sourceNoteId, [...(neighbours.get(r.sourceNoteId) ?? []), r.targetNoteId]);
    neighbours.set(r.targetNoteId, [...(neighbours.get(r.targetNoteId) ?? []), r.sourceNoteId]);
  }
  const notes = input.notes.filter((n) => !n.deletedAt).sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1));
  const epoch = notes.length ? Date.parse(notes[0].createdAt) : 0;
  const added: Placement[] = [];
  const add = (p: Placement) => {
    grid.insert(p);
    placed.set(p.id, p);
    added.push(p);
  };

  for (const note of notes) {
    const id = placementId('memory', note.id);
    if (placed.has(id)) continue;
    const files = input.attachmentsByNote.get(note.id) ?? [];
    const variant = noteVariant(note, files);
    const size = input.noteSize?.(note, files) ?? nodeSize(variant, note.body.slice(0, EXCERPT_CHARS));
    const near = (neighbours.get(note.id) ?? []).map((n) => placed.get(placementId('memory', n))).find(Boolean);
    // The first layout follows time; later arrivals settle near the place the user last recorded at.
    const anchor = near ? { x: near.x, y: near.y } : (home ?? timeAnchor(note.createdAt, epoch, note.id));
    add({ id, targetType: 'memory', targetId: note.id, variant, ...size, ...findFreeSpot(grid, anchor, size, note.id), userMoved: false, updatedAt: now });
  }

  return added;
}

/** Below this lexical overlap a note is not treated as related when choosing where a new one goes. */
export const RELATED_MIN_SCORE = 0.12;
const RELATED_TOP = 3;
const RELATED_CHARS = 400;

/**
 * Rev.2.1 07.2–07.3: the place a new note belongs, as the score-weighted centre
 * of the notes it overlaps with most. Uses only the text (no AI), so it works
 * offline and right after saving. Null when nothing is close enough; the caller
 * then falls back to the current view.
 */
export function relatedAnchor(text: string, others: Iterable<{ id: string; x: number; y: number; text: string }>): { anchor: Point; nearIds: string[] } | null {
  const own = bigrams(text.slice(0, RELATED_CHARS));
  if (!own.size) return null;
  const scored: { id: string; x: number; y: number; score: number }[] = [];
  for (const o of others) {
    const score = jaccard(own, bigrams(o.text.slice(0, RELATED_CHARS)));
    if (score >= RELATED_MIN_SCORE) scored.push({ id: o.id, x: o.x, y: o.y, score });
  }
  const top = scored.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1)).slice(0, RELATED_TOP);
  const total = top.reduce((sum, o) => sum + o.score, 0);
  if (total <= 0) return null;
  return {
    anchor: { x: top.reduce((sum, o) => sum + o.score * o.x, 0) / total, y: top.reduce((sum, o) => sum + o.score * o.y, 0) / total },
    nearIds: top.map((o) => o.id),
  };
}
