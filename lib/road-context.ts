import type { Point, Ring } from './types';

// The BMA centreline extract splits connected streets at shared vertices.
// Three or more outgoing links indicate a mapped junction, not a curb line.
export function mappedRoadJunctions(lines: Ring[]): Point[] {
  const nodes = new Map<string, { point: Point; links: Set<string> }>();
  for (const line of lines) {
    const keys = line.map(([x, y]) => `${x},${y}`);
    for (const [index, point] of line.entries()) {
      const key = keys[index];
      const node = nodes.get(key) ?? { point, links: new Set<string>() };
      for (const neighbor of [keys[index - 1], keys[index + 1]]) {
        if (neighbor !== undefined && neighbor !== key) node.links.add(neighbor);
      }
      nodes.set(key, node);
    }
  }
  return [...nodes.values()].filter(({ links }) => links.size >= 3).map(({ point }) => point);
}
