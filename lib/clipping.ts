import { Clipper, ClipperOffset, ClipType, EndType, JoinType, JS, PolyFillType, PolyTree, PolyType } from 'clipper-lib';
import type { IntPoint, Path, Paths } from 'clipper-lib';
import { areaOf, ringRegion, signedArea } from './geometry';
import type { Region, Ring } from './types';

// A 0.1 mm grid keeps coincident vertices and edges consistent through boolean operations.
export const grid = 10_000;
export const areaTolerance = 0.005;

function paths(region: Region, scale = grid): Paths {
  return region.flatMap((polygon) => polygon.map((ring, index) => {
    const path = ring.map(([x, y]) => ({ X: Math.round(x * scale), Y: Math.round(y * scale) }));
    return (signedArea(ring) > 0) === (index === 0) ? path : path.reverse();
  }));
}

function region(tree: PolyTree, scale = grid): Region {
  const ring = (path: Path): Ring => path.map(({ X, Y }) => [X / scale, Y / scale]);
  return JS.PolyTreeToExPolygons(tree).map(({ outer, holes }) => [ring(outer), ...holes.map(ring)]);
}

function clip(operation: ClipType, subject: Region, mask: Region = [], scale = grid): Region {
  const engine = new Clipper();
  engine.StrictlySimple = true;
  if (!engine.AddPaths(paths(subject, scale), PolyType.ptSubject, true)) return [];
  if (mask.length) engine.AddPaths(paths(mask, scale), PolyType.ptClip, true);
  const solution = new PolyTree();
  if (!engine.Execute(operation, solution, PolyFillType.pftNonZero, PolyFillType.pftNonZero)) {
    throw new Error('Polygon clipping did not finish');
  }
  return region(solution, scale);
}

export function intersect(a: Region, b: Region): Region {
  return a.length && b.length ? clip(ClipType.ctIntersection, a, b) : [];
}

export function subtract(a: Region, b: Region): Region {
  return a.length && b.length ? clip(ClipType.ctDifference, a, b) : a;
}

function orientation(a: IntPoint, b: IntPoint, c: IntPoint) {
  return (b.X - a.X) * (c.Y - a.Y) - (b.Y - a.Y) * (c.X - a.X);
}

function hasPositiveOverlap(a: number, b: number, c: number, d: number) {
  return Math.max(Math.min(a, b), Math.min(c, d)) < Math.min(Math.max(a, b), Math.max(c, d));
}

function hasInvalidEdges(rings: Paths) {
  const sides = rings.flatMap((path) => path.map((point, index) => [point, path[(index + 1) % path.length]] as const));
  for (const [index, [a, b]] of sides.entries()) {
    for (let next = index + 1; next < sides.length; next++) {
      const [c, d] = sides[next];
      const first = orientation(a, b, c);
      const second = orientation(a, b, d);
      if (first * second < 0 && orientation(c, d, a) * orientation(c, d, b) < 0) return true;
      // Rings can meet at a point. A shared segment requires refinement.
      if (first === 0 && second === 0 && (hasPositiveOverlap(a.X, b.X, c.X, d.X) || hasPositiveOverlap(a.Y, b.Y, c.Y, d.Y))) return true;
    }
  }
  return false;
}

export function subtractPlanting(ground: Region, occupied: Region): Region {
  const planting = subtract(ground, occupied);
  const polygons = planting.map((polygon) => paths([polygon]));
  const escapedHole = polygons.some(([shell, ...holes]) => holes.some((hole) =>
    hole.some((point) => Clipper.PointInPolygon(point, shell) === 0)));
  // Rounding an angled entrance can leave its cutout crossing or sharing a
  // shell edge. Recompute the difference from the original masks.
  return escapedHole || hasInvalidEdges(polygons.flat())
    ? clip(ClipType.ctDifference, ground, occupied, grid * 1_000) : planting;
}

export function combine(regions: Region[]): Region {
  return clip(ClipType.ctUnion, regions.flat());
}

export function contains(region: Region, footprint: Ring) {
  return region.length > 0 && areaOf(subtract(ringRegion(footprint), region)) <= areaTolerance;
}

export function expand(shape: Region, distance: number): Region {
  const offset = new ClipperOffset();
  offset.AddPaths(paths(shape), JoinType.jtMiter, EndType.etClosedPolygon);
  const solution = new PolyTree();
  offset.Execute(solution, distance * grid);
  return region(solution);
}
