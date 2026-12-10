/**
 * World coordinates (WORLD-01..04). Positions are stored in world units (WU,
 * CSS px at z = 1) and never depend on the screen, the zoom or the pixel ratio.
 */
export interface Camera {
  /** World point shown at the centre of the screen. */
  cx: number;
  cy: number;
  z: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Axis-aligned world rectangle. */
export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export const MIN_ZOOM = 0.03;
export const MAX_ZOOM = 4;
export const ORIGIN: Camera = { cx: 0, cy: 0, z: 1 };

export const isCoord = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

export function isCamera(value: unknown): value is Camera {
  const c = value as Camera | null;
  return !!c && isCoord(c.cx) && isCoord(c.cy) && isCoord(c.z) && c.z > 0;
}

export function toScreen(cam: Camera, size: Size, x: number, y: number): Point {
  return { x: (x - cam.cx) * cam.z + size.width / 2, y: (y - cam.cy) * cam.z + size.height / 2 };
}

export function toWorld(cam: Camera, size: Size, sx: number, sy: number): Point {
  return { x: (sx - size.width / 2) / cam.z + cam.cx, y: (sy - size.height / 2) / cam.z + cam.cy };
}

export function panBy(cam: Camera, dx: number, dy: number): Camera {
  return { cx: cam.cx - dx / cam.z, cy: cam.cy - dy / cam.z, z: cam.z };
}

/** Zooms to `z` while the world point under the screen point (sx, sy) stays put. */
export function zoomAt(cam: Camera, size: Size, sx: number, sy: number, z: number, min = MIN_ZOOM, max = MAX_ZOOM): Camera {
  const next = Math.min(max, Math.max(min, z));
  const anchor = toWorld(cam, size, sx, sy);
  return { cx: anchor.x - (sx - size.width / 2) / next, cy: anchor.y - (sy - size.height / 2) / next, z: next };
}

/** Wheel delta in CSS px, whatever unit the device reported (WheelEvent.deltaMode). */
export function wheelPixels(delta: number, deltaMode: number, pageHeight: number): number {
  return deltaMode === 1 ? delta * 16 : deltaMode === 2 ? delta * pageHeight : delta;
}

export const wheelZoomFactor = (pixels: number) => Math.exp(-pixels * 0.002);

export function boundsOf(rects: Iterable<{ x: number; y: number; w: number; h: number }>): Bounds | null {
  let b: Bounds | null = null;
  for (const r of rects) {
    const minX = r.x - r.w / 2;
    const minY = r.y - r.h / 2;
    const maxX = r.x + r.w / 2;
    const maxY = r.y + r.h / 2;
    if (!b) b = { minX, minY, maxX, maxY };
    else {
      b.minX = Math.min(b.minX, minX);
      b.minY = Math.min(b.minY, minY);
      b.maxX = Math.max(b.maxX, maxX);
      b.maxY = Math.max(b.maxY, maxY);
    }
  }
  return b;
}

/**
 * WORLD-04: shows `bounds` with an 80 px margin (less on a small screen).
 * Nothing at all gives the origin; a single small item is never magnified past 1.
 * The result may be below MIN_ZOOM, so the caller widens its lower limit to it.
 */
export function fitCamera(bounds: Bounds | null, size: Size, margin = 80): Camera {
  if (!bounds) return ORIGIN;
  const m = Math.min(margin, size.width / 8, size.height / 8);
  const w = Math.max(1, bounds.maxX - bounds.minX);
  const h = Math.max(1, bounds.maxY - bounds.minY);
  const z = Math.min(1, (size.width - 2 * m) / w, (size.height - 2 * m) / h);
  return { cx: (bounds.minX + bounds.maxX) / 2, cy: (bounds.minY + bounds.maxY) / 2, z: Math.max(z, 1e-4) };
}

/** World rectangle on screen, grown by `marginPx` screen pixels on every side. */
export function viewBounds(cam: Camera, size: Size, marginPx = 0): Bounds {
  const a = toWorld(cam, size, -marginPx, -marginPx);
  const b = toWorld(cam, size, size.width + marginPx, size.height + marginPx);
  return { minX: a.x, minY: a.y, maxX: b.x, maxY: b.y };
}

/** Eases from one camera to another; zoom is interpolated geometrically so it feels even at every scale. */
export function interpolateCamera(from: Camera, to: Camera, t: number): Camera {
  const z = from.z * (to.z / from.z) ** t;
  return { cx: from.cx + (to.cx - from.cx) * t, cy: from.cy + (to.cy - from.cy) * t, z };
}
