import { useEffect, useRef } from 'react';
import type { CameraStore } from './cameraStore';
import type { World } from './useWorld';

const W = 180;
const H = 120;

/**
 * SPEC_STUDIO 2-3: where one is in the whole space. Every note is a dot, the workshops and the
 * harbor are outlines, and the frame is what the screen shows. A click moves the camera there;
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
    const draw = () => {
      const { cam, size } = store;
      const view = { minX: cam.cx - size.width / 2 / cam.z, maxX: cam.cx + size.width / 2 / cam.z, minY: cam.cy - size.height / 2 / cam.z, maxY: cam.cy + size.height / 2 / cam.z };
      let minX = view.minX;
      let maxX = view.maxX;
      let minY = view.minY;
      let maxY = view.maxY;
      for (const it of items) {
        minX = Math.min(minX, it.x - it.w / 2);
        maxX = Math.max(maxX, it.x + it.w / 2);
        minY = Math.min(minY, it.y - it.h / 2);
        maxY = Math.max(maxY, it.y + it.h / 2);
      }
      const k = Math.min((W - 8) / (maxX - minX || 1), (H - 8) / (maxY - minY || 1));
      const ox = (W - (maxX - minX) * k) / 2 - minX * k;
      const oy = (H - (maxY - minY) * k) / 2 - minY * k;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, W, H);
      for (const it of items) {
        if (it.kind === 'workspace' || it.kind === 'harbor') {
          ctx.strokeStyle = '#a3a3a3';
          ctx.strokeRect(ox + (it.x - it.w / 2) * k, oy + (it.y - it.h / 2) * k, it.w * k, it.h * k);
        } else if (it.kind === 'memory' || it.kind === 'concept') {
          ctx.fillStyle = it.kind === 'concept' ? '#222222' : '#737373';
          ctx.fillRect(ox + it.x * k - 1, oy + it.y * k - 1, 2, 2);
        }
      }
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
