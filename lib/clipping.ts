import { Clipper, ClipperOffset, ClipType, EndType, JoinType, JS, PolyFillType, PolyTree, PolyType } from 'clipper-lib';
import type { Path, Paths } from 'clipper-lib';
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

export function subtractPlanting(ground: Region, occupied: Region): Region {
  const planting = subtract(ground, occupied);
  const holeOutsideShell = planting.some((polygon) => {
    if (polygon.length < 2) return false;
    const [shell, ...holes] = paths([polygon]);
    return holes.some((hole) => hole.some((point) => Clipper.PointInPolygon(point, shell) === 0));
  });
  // Rounding an angled entrance can turn its cutout into a hole that crosses
  // the plot edge. Reclip from the input geometry on a finer grid in that case.
  return holeOutsideShell ? clip(ClipType.ctDifference, ground, occupied, grid * 1_000) : planting;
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
