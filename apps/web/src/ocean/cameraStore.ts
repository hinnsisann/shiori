import { MAX_ZOOM, MIN_ZOOM, ORIGIN, interpolateCamera, isCamera, zoomAt } from '@shiori/core';
import type { Camera, Size } from '@shiori/core';

export interface ViewEntry {
  cam: Camera;
  focusId: string | null;
}

const HISTORY_LIMIT = 50;
/** 08.4: 180–450 ms depending on how far the view travels on screen. */
const ANIMATE_MIN_MS = 180;
/** Rev.2.2 05.4: far moves take up to 600 ms; any input stops them. */
const ANIMATE_MAX_MS = 600;

/**
 * The camera lives outside React (WORLD-03): pans and zooms update the canvas
 * and the node layer's transform directly, and React re-renders only when the
 * level of detail or the set of visible nodes changes.
 */
export class CameraStore {
  cam: Camera = ORIGIN;
  size: Size = { width: 1, height: 1 };
  /** Lowered when the whole world needs a smaller zoom to fit (WORLD-04). */
  minZoom = MIN_ZOOM;
  /** Views before automatic moves and big jumps, for Esc / back (WORLD-05). */
  readonly history: ViewEntry[] = [];
  private listeners = new Set<() => void>();
  private frame = 0;
  private animation = 0;

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  private emit() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      for (const l of this.listeners) l();
    });
  }

  set(cam: Camera) {
    if (!isCamera(cam)) return;
    this.cam = { cx: cam.cx, cy: cam.cy, z: Math.min(MAX_ZOOM, Math.max(this.minZoom, cam.z)) };
    this.emit();
  }

  /** Any direct input stops an automatic move at once (WORLD-06). */
  stop() {
    cancelAnimationFrame(this.animation);
    this.animation = 0;
  }

  resize(size: Size) {
    this.size = size;
    this.emit();
  }

  zoomAt(sx: number, sy: number, z: number) {
    this.stop();
    this.set(zoomAt(this.cam, this.size, sx, sy, z, this.minZoom, MAX_ZOOM));
  }

  remember(focusId: string | null) {
    const last = this.history.at(-1);
    if (last && last.cam.cx === this.cam.cx && last.cam.cy === this.cam.cy && last.cam.z === this.cam.z) return;
    this.history.push({ cam: this.cam, focusId });
    if (this.history.length > HISTORY_LIMIT) this.history.shift();
  }

  back(): ViewEntry | undefined {
    const entry = this.history.pop();
    if (entry) this.animateTo(entry.cam);
    return entry;
  }

  /** True while an eased move is running. */
  get moving(): boolean {
    return this.animation !== 0;
  }

  /** Eased move, instant under reduced motion. Only for moves the user asked for. */
  animateTo(target: Camera) {
    this.stop();
    const from = this.cam;
    const to = { ...target, z: Math.min(MAX_ZOOM, Math.max(this.minZoom, target.z)) };
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return this.set(to);
    const travelPx = Math.hypot(to.cx - from.cx, to.cy - from.cy) * Math.min(from.z, to.z) + Math.abs(Math.log2(to.z / from.z)) * 400;
    const duration = Math.min(ANIMATE_MAX_MS, ANIMATE_MIN_MS + travelPx * 0.15);
    const started = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - started) / duration);
      this.set(interpolateCamera(from, to, 1 - (1 - t) ** 3));
      this.animation = t < 1 ? requestAnimationFrame(step) : 0;
    };
    this.animation = requestAnimationFrame(step);
  }
}
