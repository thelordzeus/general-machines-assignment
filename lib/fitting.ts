import { combine, contains, grid } from './clipping';
import { bounds, edges, rectangle, ringRegion, signedArea } from './geometry';
import type { Concept, Region, Ring } from './types';

export const aisleWidth = 6;
const bayWidth = 2.4;
const bayDepth = 5;
const initialBayDepth = 3;
const aisleEndClearance = 2;
const depthTolerance = 0.0001;

export const designs = [
  {
    id: 'courtyard', name: 'Courtyard Wing',
    description: 'A C-shaped footprint frames a sheltered garden on three sides.',
    footprint: [[-30, -46], [4, -46], [4, -39], [-21, -39], [-21, -23], [4, -23], [4, -16], [-30, -16]] as Ring,
    center: [-13, -31] as const,
    walk: rectangle(4, -37, 27, -35),
  },
  {
    id: 'garden', name: 'Garden Bar',
    description: 'A compact linear footprint leaves a continuous garden along one side.',
    footprint: rectangle(-26, -43, 11, -28),
    center: [-7.5, -35.5] as const,
    walk: rectangle(11, -35.5, 27, -33.5),
  },
] as const;

export type Design = typeof designs[number];

export interface ParkingLayout {
  lane: Ring | null;
  bays: Ring[];
  paving: Region;
}

export const noParking: ParkingLayout = { lane: null, bays: [], paving: [] };

export function surfaceBayUpperBound(plot: Region) {
  const { top } = bounds(plot.flat(2));
  return 2 * Math.max(0, Math.floor((top - initialBayDepth - aisleEndClearance + depthTolerance) / bayWidth));
}

// The filed arrangement remains the starting option when all its geometry fits.
export function filedParking(design: Design, units: number): ParkingLayout {
  const lane = rectangle(27, -50, 33, 0);
  const bays = Array.from({ length: units }, (_, i) =>
    rectangle(27 - bayDepth, -9 - bayWidth * (i + 1), 27, -9 - bayWidth * i));
  return { lane, bays, paving: combine([lane, ...bays, design.walk, rectangle(22, -50, 36, -44)].map(ringRegion)) };
}

type DepthRange = [start: number, end: number];

// At any depth crossed by a boundary inside the strip, some of its width is
// outside the plot. Between those projected intervals the whole strip has one
// inside/outside state. Yielded aisles and rows are still clipped to certify them.
function clearDepths(plot: Region, left: number, right: number, start: number, end: number): DepthRange[] {
  if (end <= start) return [];
  const snap = (value: number) => Math.round(value * grid) / grid;
  const sides = plot.flatMap((polygon) => polygon.flatMap((ring) => edges(ring.map(([x, y]) => [snap(x), snap(y)]))));
  left = snap(left);
  right = snap(right);
  const blocked: DepthRange[] = [];
  for (const [a, b] of sides) {
    const dx = b[0] - a[0];
    let from = 0;
    let to = 1;
    if (dx === 0) {
      if (a[0] <= left || a[0] >= right) continue;
    } else {
      const first = (left - a[0]) / dx;
      const last = (right - a[0]) / dx;
      from = Math.max(0, Math.min(first, last));
      to = Math.min(1, Math.max(first, last));
      if (from >= to) continue;
    }
    const y0 = snap(a[1] + from * (b[1] - a[1]));
    const y1 = snap(a[1] + to * (b[1] - a[1]));
    const bottom = Math.max(start, Math.min(y0, y1));
    const top = Math.min(end, Math.max(y0, y1));
    if (top >= bottom) blocked.push([bottom, top]);
  }
  blocked.sort((a, b) => a[0] - b[0]);

  function inside(depth: number) {
    const x = (left + right) / 2;
    let filled = false;
    for (const [a, b] of sides) {
      if ((a[1] > depth) !== (b[1] > depth)
        && x < a[0] + (b[0] - a[0]) * (depth - a[1]) / (b[1] - a[1])) filled = !filled;
    }
    return filled;
  }

  const clear: DepthRange[] = [];
  function append(from: number, to: number) {
    const previous = clear.at(-1);
    if (previous && previous[1] === from) previous[1] = to;
    else clear.push([from, to]);
  }
  let cursor = start;
  for (const [bottom, top] of blocked) {
    if (bottom > cursor && inside((cursor + bottom) / 2)) append(cursor, bottom);
    cursor = Math.max(cursor, top);
  }
  if (cursor < end && inside((cursor + end) / 2)) append(cursor, end);
  return clear;
}

function rowStart(clear: DepthRange[], count: number) {
  if (!count) return 0;
  return clear.find(([start, end]) => end - start + depthTolerance >= count * bayWidth)?.[0];
}

export function frontageOpening(street: Ring, left: number, right: number): Ring {
  function depthAt(x: number) {
    const index = street.findIndex(([position]) => position >= x);
    if (index <= 0) return street[index === 0 ? 0 : street.length - 1][1];
    const [ax, ay] = street[index - 1];
    const [bx, by] = street[index];
    return ay + (by - ay) * (x - ax) / (bx - ax);
  }

  return [[left, depthAt(left)], ...street.filter(([x]) => x > left && x < right), [right, depthAt(right)]];
}

export function parkingAisle(opening: Ring, end: number): Ring {
  return [...opening, [opening[opening.length - 1][0], end], [opening[0][0], end]];
}

// Coordinates in this function run along the frontage and inward from it. Every
// slot shares an edge with one uninterrupted aisle beginning at the drawn edge.
export function parkingLayoutSearch(plot: Region, street: Ring): (units: number) => Generator<ParkingLayout> {
  const width = street[street.length - 1][0] - aisleWidth;
  if (width < -depthTolerance) return function* () {};
  const end = Math.max(0, width);
  const slices = Math.min(30, Math.max(1, Math.ceil(end / 1.8)));
  const offsets = Array.from({ length: slices + 1 }, (_, index) => index * end / slices);
  offsets.sort((a, b) => Math.min(a, end - a) - Math.min(b, end - b));
  const vertices = plot.flat(2);
  const { top: lotDepth } = bounds(vertices);
  // Try parcel-aligned aisle edges as well as regularly spaced offsets. A
  // narrow, offset passage can fall between the regular samples.
  const alignedOffsets = vertices.flatMap(([x]) => [x, x - aisleWidth]).filter((x) => x > 0 && x < end);
  const profiles = new Map<number, { opening: Ring; left: DepthRange[]; right: DepthRange[] } | null>();

  return function* (units) {
    // Prefer single rows, then try splits from most to least balanced.
    const splitCounts = Array.from({ length: units - 1 }, (_, index) => index + 1);
    splitCounts.sort((a, b) => Math.abs(units - 2 * a) - Math.abs(units - 2 * b) || b - a);
    const leftCounts = [units, 0, ...splitCounts];

    for (const x of new Set([...offsets, ...alignedOffsets])) {
      if (!profiles.has(x)) {
        const opening = frontageOpening(street, x, x + aisleWidth);
        const entryDepth = Math.max(...opening.map(([, depth]) => depth));
        const [entry] = clearDepths(plot, x, x + aisleWidth, entryDepth, lotDepth);
        if (!entry || entry[0] > entryDepth + depthTolerance) {
          profiles.set(x, null);
        } else {
          const lastBay = entry[1] - aisleEndClearance;
          profiles.set(x, { opening,
            left: clearDepths(plot, x - bayDepth, x, initialBayDepth, lastBay),
            right: clearDepths(plot, x + aisleWidth, x + aisleWidth + bayDepth, initialBayDepth, lastBay),
          });
        }
      }
      const profile = profiles.get(x);
      if (!profile) continue;
      const { opening, left: leftClear, right: rightClear } = profile;

      for (const left of leftCounts) {
        const right = units - left;
        const leftStart = rowStart(leftClear, left);
        const rightStart = rowStart(rightClear, right);
        if (leftStart === undefined || rightStart === undefined) continue;
        const lastStall = Math.max(leftStart + left * bayWidth, rightStart + right * bayWidth);
        const lane = parkingAisle(opening, lastStall + aisleEndClearance);
        if (!contains(plot, lane)) continue;
        const rows = [[left, x - bayDepth, leftStart], [right, x + aisleWidth, rightStart]];
        const bays: Ring[] = [];
        const paving = [lane];
        for (const [count, start, bayStart] of rows) {
          if (!count) continue;
          const row = rectangle(start, bayStart, start + bayDepth, bayStart + count * bayWidth);
          if (!contains(plot, row)) continue;
          paving.push(row);
          for (let i = 0; i < count; i++) {
            const depth = bayStart + i * bayWidth;
            bays.push(rectangle(start, depth, start + bayDepth, depth + bayWidth));
          }
        }
        if (bays.length === units) yield { lane, bays, paving: combine(paving.map(ringRegion)) };
      }
    }
  };
}

export function* parkingLayouts(plot: Region, street: Ring, units: number): Generator<ParkingLayout> {
  yield* parkingLayoutSearch(plot, street)(units);
}

type Box = ReturnType<typeof bounds>;

// Sample each available region once. The same scanline rectangles can be
// ranked at different margins and then checked against the exact polygon.
function interiorBoxSearch(region: Region, minimum: number): (cellInset: number) => Box[] {
  const rings = region.flat();
  if (!rings.length) return () => [];
  const { left, right, bottom, top } = bounds(rings.flat());
  const width = right - left;
  const depth = top - bottom;
  if (width < 2.7 || depth < 2.7 || width * depth < minimum) return () => [];
  // Exact component bounds preserve narrow and small plates that the sampled
  // boxes below can lose to their grid margin. Every plate is still checked
  // against the actual available polygon before it can be offered.
  const componentBoxes = region.map(([shell]) => bounds(shell)).filter((box) =>
    box.right - box.left >= 2.7 && box.top - box.bottom >= 2.7
    && (box.right - box.left) * (box.top - box.bottom) >= minimum);
  const step = Math.max(0.65, width / 112, depth / 112);
  const columns = Math.ceil(width / step);
  const rows = Math.ceil(depth / step);
  const dx = width / columns;
  const dy = depth / rows;
  const sides = rings.flatMap(edges);
  const histogram = new Array<number>(columns).fill(0);
  const samples: { start: number; end: number; bottom: number; top: number }[] = [];

  for (let row = 0; row < rows; row++) {
    const y = bottom + (row + 0.5) * dy;
    const cuts: number[] = [];
    for (const [a, b] of sides) {
      if ((a[1] > y) !== (b[1] > y)) cuts.push(a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]));
    }
    cuts.sort((a, b) => a - b);
    let interval = 0;
    for (let column = 0; column < columns; column++) {
      const x = left + (column + 0.5) * dx;
      while (interval < cuts.length && x > cuts[interval + 1]) interval += 2;
      histogram[column] = x >= cuts[interval] && x <= cuts[interval + 1] ? histogram[column] + 1 : 0;
    }

    const stack: { start: number; height: number }[] = [];
    for (let column = 0; column <= columns; column++) {
      const height = histogram[column] ?? 0;
      let start = column;
      while (stack.length && stack.at(-1)!.height > height) {
        const bar = stack.pop()!;
        start = bar.start;
        const sampledWidth = (column - start) * dx;
        const sampledDepth = bar.height * dy;
        if (sampledWidth >= 2.7 - depthTolerance && sampledDepth >= 2.7 - depthTolerance
          && sampledWidth * sampledDepth >= minimum - depthTolerance) {
          samples.push({ start, end: column, bottom: row + 1 - bar.height, top: row + 1 });
        }
      }
      if (height > (stack.at(-1)?.height ?? 0)) stack.push({ start, height });
    }
  }

  return (cellInset) => {
    const candidates: { box: Box; area: number }[] = [];
    for (const sample of samples) {
      const box = {
        left: left + (sample.start + cellInset) * dx,
        right: left + (sample.end - cellInset) * dx,
        bottom: bottom + (sample.bottom + cellInset) * dy,
        top: bottom + (sample.top - cellInset) * dy,
      };
      const w = box.right - box.left;
      const d = box.top - box.bottom;
      if (w >= 2.7 && d >= 2.7 && w * d >= minimum) candidates.push({ box, area: w * d });
    }
    candidates.sort((a, b) => b.area - a.area);
    return [...componentBoxes, ...candidates.slice(0, 90).map(({ box }) => box)];
  };
}

function shapedPlate(box: Box, id: Concept['id'], target: number, minimum: number): Ring {
  const width = box.right - box.left;
  const depth = box.top - box.bottom;
  const courtyard = id === 'courtyard';
  const notchWidth = 0.56;
  // Tight lots can retain a C-shaped option with a shallower courtyard.
  const notchDepth = courtyard && width * depth * (1 - notchWidth * 0.54) < minimum
    ? Math.max(0.15, Math.min(0.54, (1 - (minimum + 0.02) / (width * depth)) / notchWidth)) : 0.54;
  const rectangleArea = Math.min(width * depth, target / (courtyard ? 1 - notchWidth * notchDepth : 1));
  const ratio = courtyard ? 1.15 : width >= depth ? 2.25 : 1 / 2.25;
  const proposedWidth = Math.min(width, Math.sqrt(rectangleArea * ratio));
  const h = Math.min(depth, rectangleArea / proposedWidth);
  const w = rectangleArea / h;
  const x = box.left + (width - w) / 2;
  const y = box.bottom + (depth - h) / 2;
  if (!courtyard) return rectangle(x, y, x + w, y + h);
  const wing = (1 - notchDepth) / 2 * h;
  const back = x + (1 - notchWidth) * w;
  return [[x, y], [x + w, y], [x + w, y + wing], [back, y + wing],
    [back, y + h - wing], [x + w, y + h - wing], [x + w, y + h], [x, y + h]];
}

function bestPlate(available: Region, boxes: Box[], id: Concept['id'], minimum: number, target: number) {
  let best: Ring | null = null;
  let bestArea = 0;
  for (const box of boxes) {
    const plate = shapedPlate(box, id, target, minimum);
    const area = Math.abs(signedArea(plate));
    if (area < minimum || area <= bestArea || !contains(available, plate)) continue;
    best = plate;
    bestArea = area;
    if (area >= target - 0.01) break;
  }
  return best;
}

export function fitPlates(available: Region, minimum: number, maximum: number, scale: number) {
  if (maximum < minimum) return [];
  // Keep the usual inset first. Full cells recover tight rectangles, and a
  // light inset can fit where a taper crosses the edges of those cells.
  const cellInsets = [0.4, 0, 0.08];
  const boxesByInset: Box[][] = [];
  const boxes = interiorBoxSearch(available, minimum);
  return designs.flatMap((design) => {
    const target = Math.min(maximum, Math.max(minimum + 0.02, Math.abs(signedArea(design.footprint)) * scale ** 2));
    for (const [index, inset] of cellInsets.entries()) {
      const candidates = boxesByInset[index] ??= boxes(inset);
      const footprint = bestPlate(available, candidates, design.id, minimum, target);
      if (footprint) return [{ design, footprint }];
    }
    return [];
  });
}

export function fitCondoPlate(available: Region, minimum: number, maximum: number, accepts: (plate: Ring) => boolean) {
  if (maximum < minimum) return null;
  let best: Ring | null = null;
  let bestArea = minimum - 0.001;
  const boxes = interiorBoxSearch(available, minimum);
  for (const inset of [0.4, 0, 0.08]) {
    for (const box of boxes(inset)) {
      // Try the road-facing end first. The second position leaves depth for
      // an on-site front court when the direct street-facing test does not fit.
      for (const bottom of new Set([box.bottom, Math.max(box.bottom, 12)])) {
        const depth = box.top - bottom;
        if (depth < 2.7) continue;
        const width = box.right - box.left;
        const plateArea = Math.min(maximum, width * depth);
        if (plateArea < minimum || plateArea <= bestArea) continue;
        const h = Math.min(depth, Math.max(plateArea / width, Math.sqrt(plateArea / 1.15)));
        const w = plateArea / h;
        const x = box.left + (width - w) / 2;
        const plate = rectangle(x, bottom, x + w, bottom + h);
        if (!accepts(plate) || !contains(available, plate)) continue;
        best = plate;
        bestArea = plateArea;
        if (plateArea >= maximum - 0.01) return best;
      }
    }
  }
  return best;
}
