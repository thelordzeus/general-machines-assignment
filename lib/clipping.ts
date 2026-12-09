import { Clipper, ClipperOffset, ClipType, EndType, JoinType, JS, PolyFillType, PolyTree, PolyType } from 'clipper-lib';
import type { Path, Paths } from 'clipper-lib';
import { areaOf, ringRegion, signedArea } from './geometry';
import type { Region, Ring } from './types';

// A 0.1 mm grid keeps coincident vertices and edges consistent through boolean operations.
export const grid = 10_000;
export const areaTolerance = 0.005;

function paths(region: Region): Paths {
  return region.flatMap((polygon) => polygon.map((ring, index) => {
    const path = ring.map(([x, y]) => ({ X: Math.round(x * grid), Y: Math.round(y * grid) }));
    return (signedArea(ring) > 0) === (index === 0) ? path : path.reverse();
  }));
}

function ring(path: Path): Ring {
  return path.map(({ X, Y }) => [X / grid, Y / grid]);
}

function region(tree: PolyTree): Region {
  return JS.PolyTreeToExPolygons(tree).map(({ outer, holes }) => [ring(outer), ...holes.map(ring)]);
}

function clip(operation: ClipType, subject: Region, mask: Region = []): Region {
  const engine = new Clipper();
  engine.StrictlySimple = true;
  if (!engine.AddPaths(paths(subject), PolyType.ptSubject, true)) return [];
  if (mask.length) engine.AddPaths(paths(mask), PolyType.ptClip, true);
  const solution = new PolyTree();
  if (!engine.Execute(operation, solution, PolyFillType.pftNonZero, PolyFillType.pftNonZero)) {
    throw new Error('Polygon clipping did not finish');
  }
  return region(solution);
}

export function intersect(a: Region, b: Region): Region {
  return a.length && b.length ? clip(ClipType.ctIntersection, a, b) : [];
}

export function subtract(a: Region, b: Region): Region {
  return a.length && b.length ? clip(ClipType.ctDifference, a, b) : a;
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
