import { useEffect, useRef } from 'react';
import { bookmarkColor } from '@shiori/core';
import type { CameraStore } from './cameraStore';
import type { World } from './useWorld';

const W = 180;
const H = 120;

/**
 * SPEC_STUDIO 2-3: where one is in the whole space. Every note is a dot, the workshops
 * are outlines, a note with a 栞 is a larger dot in its colour, and the frame is what the screen shows. A click moves the camera there;
 * nothing in the world moves.
 */
export function Minimap({ world, store }: { world: World; store: CameraStore }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const map = useRef({ ox: 0, oy: 0, k: 1 });

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = W * dpr;
    c.height = H * dpr;
    const ctx = c.getContext('2d')!;
    const items = [...world.items.values()].filter((it) => it.kind !== 'card');
    let minItemX = Infinity;
    let maxItemX = -Infinity;
    let minItemY = Infinity;
    let maxItemY = -Infinity;
    for (const it of items) {
      minItemX = Math.min(minItemX, it.x - it.w / 2);
      maxItemX = Math.max(maxItemX, it.x + it.w / 2);
      minItemY = Math.min(minItemY, it.y - it.h / 2);
      maxItemY = Math.max(maxItemY, it.y + it.h / 2);
    }
    // While moving, only the frame changes; the dots are drawn again when the scale does.
    const dots = document.createElement('canvas');
    dots.width = c.width;
    dots.height = c.height;
    const dotsCtx = dots.getContext('2d')!;
    let drawnFor = '';
    const draw = () => {
      const { cam, size } = store;
      const view = { minX: cam.cx - size.width / 2 / cam.z, maxX: cam.cx + size.width / 2 / cam.z, minY: cam.cy - size.height / 2 / cam.z, maxY: cam.cy + size.height / 2 / cam.z };
      const minX = Math.min(view.minX, minItemX);
      const maxX = Math.max(view.maxX, maxItemX);
      const minY = Math.min(view.minY, minItemY);
      const maxY = Math.max(view.maxY, maxItemY);
      const k = Math.min((W - 8) / (maxX - minX || 1), (H - 8) / (maxY - minY || 1));
      const ox = (W - (maxX - minX) * k) / 2 - minX * k;
      const oy = (H - (maxY - minY) * k) / 2 - minY * k;
      const scale = `${ox},${oy},${k}`;
      if (scale !== drawnFor) {
        drawnFor = scale;
        dotsCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        dotsCtx.fillStyle = '#ffffff';
        dotsCtx.fillRect(0, 0, W, H);
        for (const it of items) {
          if (it.kind === 'workspace' || it.kind === 'table') {
            dotsCtx.strokeStyle = '#a3a3a3';
            dotsCtx.strokeRect(ox + (it.x - it.w / 2) * k, oy + (it.y - it.h / 2) * k, it.w * k, it.h * k);
          } else if (it.kind === 'memory' && !world.bookmarks.has(it.targetId)) {
            dotsCtx.fillStyle = '#737373';
            dotsCtx.fillRect(ox + it.x * k - 1, oy + it.y * k - 1, 2, 2);
          }
        }
        for (const b of world.bookmarks.values()) {
          const it = world.items.get(`memory:${b.targetId}`);
          if (!it) continue;
          dotsCtx.fillStyle = bookmarkColor(b)[2];
          dotsCtx.fillRect(ox + it.x * k - 2.5, oy + it.y * k - 2.5, 5, 5);
        }
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(dots, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.strokeStyle = '#222222';
      ctx.lineWidth = 1;
      ctx.strokeRect(ox + view.minX * k, oy + view.minY * k, (view.maxX - view.minX) * k, (view.maxY - view.minY) * k);
      map.current = { ox, oy, k };
    };
    draw();
    return store.subscribe(draw);
  }, [world, store]);

  return (
    <canvas
      ref={canvas}
      className="minimap ui"
      style={{ width: W, height: H }}
      role="img"
      aria-label="全体の中の現在の位置。クリックするとそこへ移動します"
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const { ox, oy, k } = map.current;
        store.animateTo({ cx: (e.clientX - r.left - ox) / k, cy: (e.clientY - r.top - oy) / k, z: store.cam.z });
      }}
    />
  );
}
