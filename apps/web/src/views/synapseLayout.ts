import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from 'd3-force';
import type { SimulationLinkDatum, SimulationNodeDatum } from 'd3-force';
import { hash32 } from '@shiori/core';

export interface LayoutNode extends SimulationNodeDatum {
  id: string;
  degree: number;
}

/**
 * Places every note so that related ones drift together and unrelated ones stay apart on their
 * own. Starting points come from the ids, so the same graph always gives the same picture; it is
 * an aid to exploring, not a map of categories (SPEC_STUDIO 3-2).
 */
export function synapseLayout(ids: string[], links: [string, string, number][], previous?: Map<string, { x: number; y: number }>): Map<string, { x: number; y: number; degree: number }> {
  const degree = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const [a, b] of links) {
    degree.set(a, (degree.get(a) ?? 0) + 1);
    degree.set(b, (degree.get(b) ?? 0) + 1);
  }
  const radius = 40 * Math.sqrt(ids.length + 1);
  const nodes: LayoutNode[] = ids.map((id) => {
    const h = hash32(id);
    const angle = ((h % 3600) / 3600) * Math.PI * 2;
    const r = radius * (0.3 + ((h >>> 12) % 1000) / 1400);
    // A note already on screen starts where it was, so a new link nudges the picture instead of redrawing it.
    const was = previous?.get(id);
    return { id, degree: degree.get(id) ?? 0, x: was?.x ?? Math.cos(angle) * r, y: was?.y ?? Math.sin(angle) * r };
  });
  const known = new Set(ids);
  const edges: (SimulationLinkDatum<LayoutNode> & { weight: number })[] = links.filter(([a, b]) => known.has(a) && known.has(b) && a !== b).map(([source, target, weight]) => ({ source, target, weight }));
  const warm = !!previous?.size;
  forceSimulation(nodes)
    .alpha(warm ? 0.15 : 1)
    .force('link', forceLink<LayoutNode, SimulationLinkDatum<LayoutNode> & { weight: number }>(edges).id((n) => n.id).distance(70).strength((l) => 0.25 + 0.5 * l.weight))
    .force('charge', forceManyBody<LayoutNode>().strength(-60))
    .force('collide', forceCollide<LayoutNode>(14))
    .force('x', forceX<LayoutNode>(0).strength(0.03))
    .force('y', forceY<LayoutNode>(0).strength(0.03))
    .stop()
    .tick(warm ? 60 : 300);
  return new Map(nodes.map((n) => [n.id, { x: n.x ?? 0, y: n.y ?? 0, degree: n.degree }]));
}
