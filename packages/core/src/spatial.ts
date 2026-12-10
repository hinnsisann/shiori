import type { Bounds } from './camera';

/** A placed item: centre position and base size in world units. */
export interface Rect {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

const CELL = 512;

export function rectBounds(r: Omit<Rect, 'id'>, pad = 0): Bounds {
  return { minX: r.x - r.w / 2 - pad, minY: r.y - r.h / 2 - pad, maxX: r.x + r.w / 2 + pad, maxY: r.y + r.h / 2 + pad };
}

export const overlaps = (a: Bounds, b: Bounds) => a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;

/**
 * Uniform grid over world space (LOD-02). Lookups for the viewport and for
 * collision checks touch only the cells they cover, so cost follows what is
 * on screen, not the total number of notes.
 */
export class SpatialGrid<T extends Rect = Rect> {
  private cells = new Map<string, Set<T>>();
  private items = new Map<string, T>();

  constructor(items: Iterable<T> = []) {
    for (const item of items) this.insert(item);
  }

  get size() {
    return this.items.size;
  }

  get(id: string): T | undefined {
    return this.items.get(id);
  }

  values(): IterableIterator<T> {
    return this.items.values();
  }

  private *keys(b: Bounds) {
    const x0 = Math.floor(b.minX / CELL);
    const x1 = Math.floor(b.maxX / CELL);
    const y0 = Math.floor(b.minY / CELL);
    const y1 = Math.floor(b.maxY / CELL);
    // A pathological rectangle must not stall the UI by touching millions of cells.
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 40_000) throw new RangeError('rect too large for the grid');
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) yield `${x},${y}`;
  }

  insert(item: T) {
    this.remove(item.id);
    this.items.set(item.id, item);
    for (const key of this.keys(rectBounds(item))) {
      let cell = this.cells.get(key);
      if (!cell) this.cells.set(key, (cell = new Set()));
      cell.add(item);
    }
  }

  remove(id: string) {
    const item = this.items.get(id);
    if (!item) return;
    this.items.delete(id);
    for (const key of this.keys(rectBounds(item))) {
      const cell = this.cells.get(key);
      cell?.delete(item);
      if (cell && !cell.size) this.cells.delete(key);
    }
  }

  /** Items whose rectangle intersects `b`. */
  query(b: Bounds): T[] {
    // A view wider than the grid can usefully cover is answered by a full scan.
    const cellCount = ((b.maxX - b.minX) / CELL + 1) * ((b.maxY - b.minY) / CELL + 1);
    if (cellCount > this.cells.size) return [...this.items.values()].filter((item) => overlaps(rectBounds(item), b));
    const found = new Set<T>();
    for (const key of this.keys(b)) for (const item of this.cells.get(key) ?? []) if (overlaps(rectBounds(item), b)) found.add(item);
    return [...found];
  }

  collides(b: Bounds, ignore?: string): boolean {
    for (const key of this.keys(b)) for (const item of this.cells.get(key) ?? []) if (item.id !== ignore && overlaps(rectBounds(item), b)) return true;
    return false;
  }
}
