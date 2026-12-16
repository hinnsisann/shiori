import type { Point } from './camera';
import { ZONE_HEAD, ZONE_PAD } from './placement';
import { SpatialGrid, rectBounds, type Rect } from './spatial';

/**
 * A group's table is the ground its notes lie on. It is not stored: it always reaches exactly as
 * far as the notes whose placement names the group, so it grows and shrinks with them.
 */
const TABLE_MIN_W = 480;
/** Space between the notes on a table, and between a table and what lies around it. */
const NOTE_GAP = 24;
export const TABLE_GAP = 48;

/** The table under these notes: their bounds, a margin and the title band. */
export function tableRect(notes: Omit<Rect, 'id'>[]): Omit<Rect, 'id'> | null {
  if (!notes.length) return null;
  const bounds = notes.map((n) => rectBounds(n));
  const left = Math.min(...bounds.map((b) => b.minX)) - ZONE_PAD;
  const top = Math.min(...bounds.map((b) => b.minY)) - ZONE_HEAD;
  const w = Math.max(TABLE_MIN_W, Math.max(...bounds.map((b) => b.maxX)) + ZONE_PAD - left);
  const h = Math.max(...bounds.map((b) => b.maxY)) + ZONE_PAD - top;
  return { x: left + w / 2, y: top + h / 2, w, h };
}

/**
 * Lays `added` in rows from `corner` (the top-left of the contents), each in the first free place
 * among the ones already there, which stay where they are. The table gets about as wide as it is
 * high, never narrower than it was.
 */
export function arrangeOnTable(taken: Rect[], added: Rect[], corner: Point): Rect[] {
  const area = [...taken, ...added].reduce((sum, r) => sum + (r.w + NOTE_GAP) * (r.h + NOTE_GAP), 0);
  const right = Math.max(corner.x + Math.sqrt(area) * 1.3, ...taken.map((r) => r.x + r.w / 2));
  const grid = new SpatialGrid<Rect>(taken);
  return added.map((r) => {
    for (let top = corner.y; ; top += NOTE_GAP) {
      let left = corner.x;
      while (left === corner.x || left + r.w <= right) {
        const spot = { ...r, x: left + r.w / 2, y: top + r.h / 2 };
        const blocking = grid.query(rectBounds(spot, NOTE_GAP - 1));
        if (!blocking.length) {
          grid.insert(spot);
          return spot;
        }
        left = Math.max(...blocking.map((b) => b.x + b.w / 2)) + NOTE_GAP;
      }
    }
  });
}
