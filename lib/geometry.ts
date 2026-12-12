import type { Point, Region, Ring } from './types';

const tolerance = 1e-7;
export const maxCoordinate = 1_000;
export const maxParcelCorners = 256;
export const minParcelEdgeLength = 0.2;
export const editorCoordinateScale = 100;

export const plus = ([ax, ay]: Point, [bx, by]: Point): Point => [ax + bx, ay + by];
export const minus = ([ax, ay]: Point, [bx, by]: Point): Point => [ax - bx, ay - by];
export const multiply = ([x, y]: Point, k: number): Point => [x * k, y * k];
export const dot = ([ax, ay]: Point, [bx, by]: Point) => ax * bx + ay * by;
export const cross = ([ax, ay]: Point, [bx, by]: Point) => ax * by - ay * bx;
export const length = ([x, y]: Point) => Math.hypot(x, y);
export const ringRegion = (ring: Ring): Region => [[ring]];

export function edges(ring: Ring): [Point, Point][] {
  return ring.map((point, i) => [point, ring[(i + 1) % ring.length]]);
}

export function hasMinimumEdgeLength(a: Point, b: Point) {
  // Subtracting shifted coordinates can round a nominal 0.20 m edge down.
  return length(minus(a, b)) >= minParcelEdgeLength - tolerance;
}

export function insertParcelCorner(parcel: Ring, frontage: number, selected: number) {
  if (parcel.length >= maxParcelCorners) return null;
  // Keep the frontage intact by splitting the following edge instead.
  const edge = selected === frontage ? (selected + 1) % parcel.length : selected;
  const a = parcel[edge];
  const b = parcel[(edge + 1) % parcel.length];
  const midpoint = multiply(plus(a, b), 0.5);
  if (!hasMinimumEdgeLength(a, midpoint) || !hasMinimumEdgeLength(midpoint, b)) return null;

  const vertex = edge + 1;
  return {
    parcel: [...parcel.slice(0, vertex), midpoint, ...parcel.slice(vertex)],
    frontage: frontage > edge ? frontage + 1 : frontage,
    vertex,
  };
}

export function frontageRun(parcel: Ring, selected: number) {
  const count = parcel.length;
  const next = (index: number) => (index + 1) % count;
  const previous = (index: number) => (index + count - 1) % count;
  // Both chord endpoints and intermediate clicks may be rounded in two axes.
  const roundingTolerance = Math.SQRT2 / editorCoordinateScale + 0.0001;
  let first = selected;
  let last = next(selected);

  function isStraight(from: number, to: number) {
    const start = parcel[from];
    const span = minus(parcel[to], start);
    const size = length(span);
    if (size <= tolerance) return false;
    const axis = multiply(span, 1 / size);
    let advance = 0;
    // Fit each candidate run against its whole chord so a short segment's
    // rounding error does not change the bearing of the rest of the side.
    for (let i = next(from); i !== to; i = next(i)) {
      const offset = minus(parcel[i], start);
      const distance = dot(offset, axis);
      if (distance <= advance || distance >= size || Math.abs(cross(axis, offset)) > roundingTolerance) return false;
      advance = distance;
    }
    return true;
  }

  while (previous(first) !== last && isStraight(previous(first), last)) first = previous(first);
  while (next(last) !== first && isStraight(first, next(last))) last = next(last);

  const edgeIndices = new Set<number>();
  const points: Ring = [];
  for (let i = first; i !== last; i = next(i)) {
    edgeIndices.add(i);
    points.push(parcel[i]);
  }
  points.push(parcel[last]);
  const line: [Point, Point] = [parcel[first], parcel[last]];
  return { line, points, edgeIndices };
}

export function signedArea(ring: Ring) {
  return edges(ring).reduce((sum, [a, b]) => sum + cross(a, b), 0) / 2;
}

export function areaOf(region: Region) {
  return region.reduce((sum, [shell, ...holes]) => {
    return sum + Math.abs(signedArea(shell)) - holes.reduce((area, hole) => area + Math.abs(signedArea(hole)), 0);
  }, 0);
}

export function bounds(points: Ring) {
  let left = Infinity;
  let right = -Infinity;
  let bottom = Infinity;
  let top = -Infinity;
  for (const [x, y] of points) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    bottom = Math.min(bottom, y);
    top = Math.max(top, y);
  }
  return { left, right, bottom, top };
}

export function rectangle(left: number, bottom: number, right: number, top: number): Ring {
  return [[left, top], [right, top], [right, bottom], [left, bottom]];
}

export function pointToSegment(point: Point, a: Point, b: Point) {
  const ab = minus(b, a);
  const squaredLength = dot(ab, ab);
  const fraction = squaredLength ? Math.max(0, Math.min(1, dot(minus(point, a), ab) / squaredLength)) : 0;
  return length(minus(point, plus(a, multiply(ab, fraction))));
}

function segmentsCross(a: Point, b: Point, c: Point, d: Point) {
  const ab = minus(b, a);
  const cd = minus(d, c);
  const q = minus(c, a);
  const determinant = cross(ab, cd);
  if (Math.abs(determinant) < tolerance) {
    return [pointToSegment(a, c, d), pointToSegment(b, c, d), pointToSegment(c, a, b), pointToSegment(d, a, b)]
      .some((distance) => distance < tolerance);
  }
  const t = cross(q, cd) / determinant;
  const u = cross(q, ab) / determinant;
  return t >= -tolerance && t <= 1 + tolerance && u >= -tolerance && u <= 1 + tolerance;
}

export function isSimpleParcel(ring: Ring) {
  const sides = edges(ring);
  return Math.abs(signedArea(ring)) >= 25 && sides.every(([a, b], i) => {
    if (!hasMinimumEdgeLength(a, b)) return false;
    const previous = ring[(i - 1 + ring.length) % ring.length];
    const incoming = minus(a, previous);
    const outgoing = minus(b, a);
    if (Math.abs(cross(incoming, outgoing)) < tolerance && dot(incoming, outgoing) < 0) return false;
    return !sides.slice(i + 2).some(([c, d], j) => {
      if (i === 0 && j + i + 2 === sides.length - 1) return false;
      return segmentsCross(a, b, c, d);
    });
  });
}

export function segmentClearance(a: Point, b: Point, c: Point, d: Point) {
  if (segmentsCross(a, b, c, d)) return 0;
  return Math.min(pointToSegment(a, c, d), pointToSegment(b, c, d), pointToSegment(c, a, b), pointToSegment(d, a, b));
}

// A margin below one centimetre at the largest radius used here, with the arc
// vertices outside the true circle so the preview remains conservative.
export function setbackBuffer(a: Point, b: Point, distance: number): Region {
  const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const segments = 24;
  const step = Math.PI / segments;
  const radius = distance / Math.cos(step / 2);

  const endcap = (center: Point, start: number) => Array.from({ length: segments + 1 }, (_, i): Point => {
    const heading = start + i * step;
    return plus(center, [Math.cos(heading) * radius, Math.sin(heading) * radius]);
  });

  return ringRegion([
    ...endcap(b, angle - Math.PI / 2),
    ...endcap(a, angle + Math.PI / 2),
  ]);
}

export function halfPlane(point: Point, normal: Point, offset: number): Region {
  // Larger than the full coordinate domain accepted by the scenario API.
  const span = 4 * maxCoordinate;
  const tangent: Point = [-normal[1], normal[0]];
  const center = plus(point, multiply(normal, offset));
  const left = plus(center, multiply(tangent, span));
  const right = plus(center, multiply(tangent, -span));
  const depth = multiply(normal, span * 2);
  return ringRegion([left, right, plus(right, depth), plus(left, depth)]);
}
