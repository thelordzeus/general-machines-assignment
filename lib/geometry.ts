import type { Point, Region, Ring } from './types';

const tolerance = 1e-7;
export const maxCoordinate = 1_000;
export const maxParcelCorners = 256;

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

export function frontageRun(parcel: Ring, selected: number) {
  const count = parcel.length;
  const next = (index: number) => (index + 1) % count;
  const previous = (index: number) => (index + count - 1) % count;
  const origin = parcel[selected];
  const edge = minus(parcel[next(selected)], origin);
  const size = length(edge);
  const edgeIndices = new Set([selected]);
  let first = selected;
  let last = selected;

  if (size > tolerance) {
    const axis = multiply(edge, 1 / size);
    const onLine = (point: Point) => Math.abs(cross(axis, minus(point, origin))) <= 0.0001;
    function continues(index: number) {
      const a = parcel[index];
      const b = parcel[next(index)];
      return !edgeIndices.has(index) && onLine(a) && onLine(b) && dot(minus(b, a), axis) > 0;
    }

    while (continues(previous(first))) {
      first = previous(first);
      edgeIndices.add(first);
    }
    while (continues(next(last))) {
      last = next(last);
      edgeIndices.add(last);
    }
  }

  const line: [Point, Point] = [parcel[first], parcel[next(last)]];
  return { line, edgeIndices };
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
  return {
    left: Math.min(...points.map(([x]) => x)), right: Math.max(...points.map(([x]) => x)),
    bottom: Math.min(...points.map(([, y]) => y)), top: Math.max(...points.map(([, y]) => y)),
  };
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
  const span = 4 * maxCoordinate;
  const tangent: Point = [-normal[1], normal[0]];
  const center = plus(point, multiply(normal, offset));
  const left = plus(center, multiply(tangent, span));
  const right = plus(center, multiply(tangent, -span));
  const depth = multiply(normal, span * 2);
  return ringRegion([left, right, plus(right, depth), plus(left, depth)]);
}
