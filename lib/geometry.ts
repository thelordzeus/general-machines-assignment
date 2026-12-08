import clipping from 'polygon-clipping';
import type { Point, Region, Ring } from './types';

const tolerance = 1e-7;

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

export function signedArea(ring: Ring) {
  return edges(ring).reduce((sum, [a, b]) => sum + cross(a, b), 0) / 2;
}

export function areaOf(region: Region) {
  return region.reduce((sum, [shell, ...holes]) => {
    return sum + Math.abs(signedArea(shell)) - holes.reduce((area, hole) => area + Math.abs(signedArea(hole)), 0);
  }, 0);
}

export function intersect(a: Region, b: Region): Region {
  return a.length && b.length ? clipping.intersection(a, b) : [];
}

export function subtract(a: Region, b: Region): Region {
  return a.length && b.length ? clipping.difference(a, b) : a;
}

export function combine(regions: Region[]): Region {
  const parts = regions.filter((region) => region.length);
  return parts.length ? clipping.union(parts[0], ...parts.slice(1)) : [];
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
    if (length(minus(a, b)) < 0.2) return false;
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
  const span = 2_000;
  const tangent: Point = [-normal[1], normal[0]];
  const center = plus(point, multiply(normal, offset));
  const left = plus(center, multiply(tangent, span));
  const right = plus(center, multiply(tangent, -span));
  const depth = multiply(normal, span * 2);
  return ringRegion([left, right, plus(right, depth), plus(left, depth)]);
}

export function segmentInRectangle(a: Point, b: Point, minimum: Point, maximum: Point) {
  const delta = minus(b, a);
  let start = 0;
  let end = 1;
  for (const i of [0, 1] as const) {
    if (Math.abs(delta[i]) < tolerance) {
      if (a[i] < minimum[i] || a[i] > maximum[i]) return 0;
    } else {
      const t1 = (minimum[i] - a[i]) / delta[i];
      const t2 = (maximum[i] - a[i]) / delta[i];
      start = Math.max(start, Math.min(t1, t2));
      end = Math.min(end, Math.max(t1, t2));
    }
  }
  return Math.max(0, end - start) * length(delta);
}
