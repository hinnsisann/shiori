import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationNodeDatum } from 'd3-force';

export interface Point {
  x: number;
  y: number;
}

interface SimNode extends SimulationNodeDatum {
  id: string;
  group: string;
}

/**
 * Force layout run once to a stable state; the result is stored and reused so
 * the network does not keep moving (SYN-02). Nodes already placed stay fixed
 * unless `fixed` is empty (explicit re-layout). Categories pull only weakly, so
 * clusters follow connections rather than categories.
 */
export function layoutNetwork(ids: string[], links: [string, string][], groupOf: (id: string) => string, fixed: Map<string, Point>): Map<string, Point> {
  const groups = [...new Set(ids.map(groupOf))].sort();
  const radius = 60 + Math.sqrt(ids.length) * 6;
  const centers = new Map(groups.map((g, i) => [g, g ? { x: Math.cos((i / groups.length) * 2 * Math.PI) * radius, y: Math.sin((i / groups.length) * 2 * Math.PI) * radius } : { x: 0, y: 0 }]));
  const neighbors = new Map<string, string[]>();
  for (const [a, b] of links) {
    neighbors.set(a, [...(neighbors.get(a) ?? []), b]);
    neighbors.set(b, [...(neighbors.get(b) ?? []), a]);
  }
  const jitter = () => (Math.random() - 0.5) * 60;
  const nodes: SimNode[] = ids.map((id) => {
    const at = fixed.get(id);
    if (at) return { id, group: groupOf(id), x: at.x, y: at.y, fx: at.x, fy: at.y };
    const anchor = (neighbors.get(id) ?? []).map((n) => fixed.get(n)).find(Boolean) ?? centers.get(groupOf(id))!;
    return { id, group: groupOf(id), x: anchor.x + jitter(), y: anchor.y + jitter() };
  });
  const known = new Set(ids);
  const simulation = forceSimulation(nodes)
    .force('link', forceLink<SimNode, { source: string; target: string }>(links.filter(([a, b]) => known.has(a) && known.has(b)).map(([source, target]) => ({ source, target }))).id((d) => d.id).distance(55).strength(0.5))
    .force('charge', forceManyBody().strength(-22).distanceMax(320))
    .force('collide', forceCollide(8))
    .force('x', forceX<SimNode>((d) => centers.get(d.group)!.x).strength(0.015))
    .force('y', forceY<SimNode>((d) => centers.get(d.group)!.y).strength(0.015))
    .stop();
  simulation.tick(ids.length > 3000 ? 120 : 300);
  return new Map(nodes.map((n) => [n.id, { x: n.x!, y: n.y! }]));
}
