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

export interface ParkingLayoutWithReach extends ParkingLayout {
  lane: Ring;
  aisleEndLimit: number;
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
const snap = (value: number) => Math.round(value * grid) / grid;

function stripSides(region: Region, horizontal = false) {
  return region.flatMap((polygon) => polygon.flatMap((ring) => edges(
    ring.map(([x, y]) => horizontal ? [snap(y), snap(x)] : [snap(x), snap(y)]),
  )));
}

// At any depth crossed by a boundary inside the strip, some of its width is
// outside the plot. Between those projected intervals the whole strip has one
// inside/outside state. Yielded aisles and rows are still clipped to certify them.
function clearSpans(sides: ReturnType<typeof stripSides>, left: number, right: number, start: number, end: number): DepthRange[] {
  if (end <= start) return [];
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

function laterRowStarts(clear: DepthRange[], count: number, start: number, latestEnd: number, targetEnd: number) {
  if (!count) return [0];
  const length = count * bayWidth;
  const ranges = clear
    .map(([low, high]) => [low, Math.min(high, latestEnd) - length])
    .filter(([low, high]) => low <= high + depthTolerance);
  if (!ranges.length) return [];

  const first = ranges[0];
  const last = ranges[ranges.length - 1];
  // Keep an early layout and sample the first and last usable reaches. The
  // target end clears as much frontage as possible while reserving planting.
  const starts = new Set([start]);
  for (const [low, high] of [first, last]) {
    const target = Math.max(low, Math.min(high, targetEnd - length));
    for (const depth of [target, (low + target) / 2, low, high]) {
      if (depth >= low) starts.add(depth);
    }
  }
  return [...starts];
}

function* rowStartPairs(left: number[], right: number[], later: boolean) {
  if (!left.length || !right.length) return;
  if (!later) {
    yield [left[0], right[0]];
    return;
  }
  for (const start of left.slice(1)) yield [start, right[0]];
  for (const start of right.slice(1)) yield [left[0], start];
  if (left.length > 1 && right.length > 1) yield [left[1], right[1]];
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
type PavingBudget = { maximum: number; target: number };

function preferRightEdge(vertices: Ring, frontageLength: number) {
  const order = ([ax, ay]: Ring[number], [bx, by]: Ring[number]) => ax - bx || ay - by;
  const forward = vertices.map(([x, y]): Ring[number] => [snap(x), snap(y)]).sort(order);
  const reflected = vertices.map(([x, y]): Ring[number] => [snap(frontageLength - x), snap(y)]).sort(order);
  for (const [index, point] of forward.entries()) {
    const difference = order(point, reflected[index]);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

export function parkingLayoutSearch(plot: Region, street: Ring): (units: number, budget?: PavingBudget) => Generator<ParkingLayoutWithReach> {
  const frontageLength = street[street.length - 1][0];
  const width = frontageLength - aisleWidth;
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
  const allOffsets = [...new Set([...offsets, ...alignedOffsets])];
  const sides = stripSides(plot);
  const profiles = new Map<number, { opening: Ring; aisleEndLimit: number; left: DepthRange[]; right: DepthRange[] } | null>();
  let recoveryOrder: { fromRight: boolean; offsets: number[] } | undefined;

  return function* (units, budget) {
    if (budget && !recoveryOrder) {
      // Mirroring the parcel must mirror the order in which the bounded
      // recovery pass spends its trials on aisle offsets and row splits.
      const fromRight = preferRightEdge(vertices, frontageLength);
      const distanceFromEdge = (x: number) => snap(Math.min(x, end - x));
      const ordered = [...allOffsets].sort((a, b) =>
        distanceFromEdge(a) - distanceFromEdge(b) || (fromRight ? b - a : a - b));
      recoveryOrder = { fromRight, offsets: ordered };
    }
    const fromRight = budget && recoveryOrder?.fromRight;
    const trialOffsets = budget ? recoveryOrder!.offsets : allOffsets;
    // Prefer single rows, then try splits from most to least balanced.
    const splitCounts = Array.from({ length: units - 1 }, (_, index) => index + 1);
    splitCounts.sort((a, b) => Math.abs(units - 2 * a) - Math.abs(units - 2 * b) || b - a);
    const leftCounts = [units, 0, ...splitCounts];

    for (const x of trialOffsets) {
      if (!profiles.has(x)) {
        const opening = frontageOpening(street, x, x + aisleWidth);
        const entryDepth = Math.max(...opening.map(([, depth]) => depth));
        const [entry] = clearSpans(sides, x, x + aisleWidth, entryDepth, lotDepth);
        if (!entry || entry[0] > entryDepth + depthTolerance) {
          profiles.set(x, null);
        } else {
          const lastBay = entry[1] - aisleEndClearance;
          profiles.set(x, { opening, aisleEndLimit: entry[1],
            left: clearSpans(sides, x - bayDepth, x, initialBayDepth, lastBay),
            right: clearSpans(sides, x + aisleWidth, x + aisleWidth + bayDepth, initialBayDepth, lastBay),
          });
        }
      }
      const profile = profiles.get(x);
      if (!profile) continue;
      const { opening, left: leftClear, right: rightClear } = profile;
      const rowArea = units * bayDepth * bayWidth;
      // Signed area between the frontage opening and the origin depth.
      const entranceArea = budget ? opening.reduce((sum, [ax, ay], index) => {
        const [bx, by] = opening[index + 1] ?? [ax, ay];
        return sum + (bx - ax) * (ay + by) / 2;
      }, 0) : 0;
      const endWithPaving = (area: number) => (area - rowArea + entranceArea) / aisleWidth - aisleEndClearance;

      for (const count of leftCounts) {
        const left = fromRight ? units - count : count;
        const right = units - left;
        const leftStart = rowStart(leftClear, left);
        const rightStart = rowStart(rightClear, right);
        if (leftStart === undefined || rightStart === undefined) continue;
        const latestEnd = budget ? endWithPaving(budget.maximum) : Infinity;
        const targetEnd = budget ? endWithPaving(budget.target) : Infinity;
        const leftStarts = budget ? laterRowStarts(leftClear, left, leftStart, latestEnd, targetEnd) : [leftStart];
        const rightStarts = budget ? laterRowStarts(rightClear, right, rightStart, latestEnd, targetEnd) : [rightStart];
        const starts = fromRight ? rowStartPairs(rightStarts, leftStarts, true) : rowStartPairs(leftStarts, rightStarts, !!budget);
        for (const pair of starts) {
          const [leftDepth, rightDepth] = fromRight ? [pair[1], pair[0]] : pair;
          const lastStall = Math.max(leftDepth + left * bayWidth, rightDepth + right * bayWidth);
          const lane = parkingAisle(opening, lastStall + aisleEndClearance);
          if (!contains(plot, lane)) continue;
          const rows = [[left, x - bayDepth, leftDepth], [right, x + aisleWidth, rightDepth]];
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
          if (bays.length === units) yield { lane, bays, paving: combine(paving.map(ringRegion)), aisleEndLimit: profile.aisleEndLimit };
        }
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

function shapedPlate(box: Box, id: Concept['id'], target: number, minimum: number, roadward: boolean): Ring {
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
  const y = roadward ? box.bottom : box.bottom + (depth - h) / 2;
  if (!courtyard) return rectangle(x, y, x + w, y + h);
  const wing = (1 - notchDepth) / 2 * h;
  const back = x + (1 - notchWidth) * w;
  return [[x, y], [x + w, y], [x + w, y + wing], [back, y + wing],
    [back, y + h - wing], [x + w, y + h - wing], [x + w, y + h], [x, y + h]];
}

function bestPlate(
  available: Region, boxes: Box[], id: Concept['id'], minimum: number, target: number,
  acceptsRoadward?: (plate: Ring) => boolean, limitAtFront?: (depth: number) => number, alignedFronts: number[] = [],
) {
  let best: Ring | null = null;
  let bestArea = 0;
  for (const box of boxes) {
    const fronts = limitAtFront
      ? [box.bottom, ...alignedFronts.filter((front) => front > box.bottom && front <= box.top - 2.7)]
      : [box.bottom];
    for (const bottom of fronts) {
      const cap = Math.min(target, limitAtFront?.(bottom) ?? target);
      if (cap < minimum || cap <= bestArea) continue;
      // A court can serve a smaller plate when its clear length limits the full target.
      const targets = limitAtFront ? [cap, Math.min(cap, minimum + 0.02)] : [cap];
      for (const areaTarget of targets) {
        const plate = shapedPlate(bottom === box.bottom ? box : { ...box, bottom }, id, areaTarget, minimum, acceptsRoadward !== undefined);
        const area = Math.abs(signedArea(plate));
        if (area < minimum || area <= bestArea || (acceptsRoadward && !acceptsRoadward(plate)) || !contains(available, plate)) continue;
        best = plate;
        bestArea = area;
        if (area >= target - 0.01) return best;
      }
    }
  }
  return best;
}

export function fitPlates(
  available: Region, minimum: number, maximum: number, scale: number, acceptsRoadward?: (plate: Ring) => boolean,
  limitAtFront?: (depth: number) => number,
) {
  if (maximum < minimum) return [];
  // Keep the usual inset first. Full cells recover tight rectangles, and a
  // light inset can fit where a taper crosses the edges of those cells.
  const cellInsets = [0.4, 0, 0.08];
  const boxesByInset: Box[][] = [];
  const boxes = interiorBoxSearch(available, minimum);
  const alignedFronts = limitAtFront ? alignedPlateFronts(available) : [];
  return designs.flatMap((design) => {
    const target = Math.min(maximum, Math.max(minimum + 0.02, Math.abs(signedArea(design.footprint)) * scale ** 2));
    for (const [index, inset] of cellInsets.entries()) {
      const candidates = boxesByInset[index] ??= boxes(inset);
      const footprint = bestPlate(available, candidates, design.id, minimum, target, acceptsRoadward, limitAtFront, alignedFronts);
      if (footprint) return [{ design, footprint }];
    }
    return [];
  });
}

// A sampled box can start just before the clear side of a setback step.
// Include a few of the longest edges parallel to the frontage within a grid step.
function alignedPlateFronts(available: Region) {
  return [...new Set(available.flat().flatMap(edges)
    .filter(([a, b]) => Math.abs(Math.round(a[1] * grid) - Math.round(b[1] * grid)) <= 1)
    .sort(([a, b], [c, d]) => Math.abs(d[0] - c[0]) - Math.abs(b[0] - a[0]))
    .map(([a, b]) => Math.max(a[1], b[1])))].slice(0, 6);
}

function clearCondoAisle({ left, right, bottom, top }: Box, lane: Box) {
  const roundoff = 1e-8;
  if (right <= lane.left + roundoff || left >= lane.right - roundoff
    || top <= lane.bottom + roundoff || bottom >= lane.top - roundoff) {
    return rectangle(left, bottom, right, top);
  }

  // A paving edge can round inward during clipping. Trim a sub-grid collision
  // back to the outward grid line so the raw aisle and plate also stay clear.
  const cuts = [
    { overlap: right - lane.left, plate: () => rectangle(left, bottom, Math.floor(lane.left * grid) / grid, top) },
    { overlap: lane.right - left, plate: () => rectangle(Math.ceil(lane.right * grid) / grid, bottom, right, top) },
    { overlap: top - lane.bottom, plate: () => rectangle(left, bottom, right, Math.floor(lane.bottom * grid) / grid) },
    { overlap: lane.top - bottom, plate: () => rectangle(left, Math.ceil(lane.top * grid) / grid, right, top) },
  ];
  const closest = cuts.reduce((best, cut) => cut.overlap < best.overlap ? cut : best);
  return closest.overlap <= depthTolerance ? closest.plate() : null;
}

export function fitCondoPlate(
  available: Region, minimum: number, maximum: number, lane: Box, accepts: (plate: Ring) => boolean,
  limitAtFront?: (depth: number) => number,
) {
  if (maximum < minimum) return null;
  let best: Ring | null = null;
  let bestArea = minimum - 0.001;
  const boxes = interiorBoxSearch(available, minimum);
  const alignedFronts = limitAtFront ? alignedPlateFronts(available) : [];
  for (const inset of [0.4, 0, 0.08]) {
    for (const box of boxes(inset)) {
      // Try the road-facing end first. The second position leaves depth for
      // an on-site front court when the direct street-facing test does not fit.
      const fronts = [box.bottom, Math.max(box.bottom, 12)];
      if (alignedFronts.length) fronts.push(...alignedFronts.filter((front) => front > box.bottom && front < box.top));
      for (const bottom of new Set(fronts)) {
        const depth = box.top - bottom;
        if (depth < 2.7) continue;
        const width = box.right - box.left;
        const plateArea = Math.min(maximum, width * depth, limitAtFront?.(bottom) ?? maximum);
        if (plateArea < minimum || plateArea <= bestArea) continue;
        const h = Math.min(depth, Math.max(plateArea / width, Math.sqrt(plateArea / 1.15)));
        const w = plateArea / h;
        const x = box.left + (width - w) / 2;
        const plate = clearCondoAisle({ left: x, bottom, right: x + w, top: bottom + h }, lane);
        if (!plate || !accepts(plate) || !contains(available, plate)) continue;
        const fittedArea = Math.abs(signedArea(plate));
        if (fittedArea < minimum || fittedArea <= bestArea) continue;
        best = plate;
        bestArea = fittedArea;
        if (fittedArea >= maximum - 0.01) return best;
      }
    }
  }
  return best;
}

function depthSamples(low: number, high: number, events: number[]) {
  if (low > high) return [];
  const interior = [...new Set(events.filter((depth) => depth > low && depth < high))].sort((a, b) => a - b);
  // Always cover the ends of a reach and limit work on finely segmented sites.
  const sampleCount = Math.min(interior.length, 6);
  const samples = Array.from({ length: sampleCount }, (_, index) =>
    interior[Math.floor(index * interior.length / sampleCount)]);
  return [...new Set([low, ...samples, high])];
}

export function fitCondoPlateNearStreet(
  available: Region, minimum: number, maximum: number, lane: Box, frontageLength: number, accepts: (plate: Ring) => boolean,
) {
  const vertices = available.flat(2);
  if (!vertices.length || maximum < minimum) return null;
  const { left, right, bottom: front, top } = bounds(vertices);
  const sides = stripSides(available, true);
  const depths = vertices.map(([, depth]) => depth);
  const minSide = 2.7;
  const minDepth = Math.max(minSide, minimum / (right - left));
  let best: Ring | null = null;
  let bestArea = 0;

  // A connected building region can narrow beside a parking row. Project
  // clear horizontal spans through each trial depth, then translate the plate
  // within its span to maximize the portion facing the frontage.
  for (const bottom of depthSamples(front, Math.min(20, top - minDepth), depths)) {
    for (const [from, to] of clearSpans(sides, bottom, bottom + minDepth, left, right)) {
      const width = to - from;
      const shortest = Math.max(minDepth, minimum / width);
      // Even with the whole width facing the road, the street test requires
      // the depth to be less than three times the width.
      const longest = Math.min(top - bottom, 3 * width, maximum / minSide);
      const preferred = [Math.sqrt(maximum / 1.15), Math.sqrt(maximum * 1.15), maximum / width];
      const heights = depthSamples(shortest, longest, depths.map((depth) => depth - bottom));
      for (const height of new Set([...preferred.filter((value) => value >= shortest && value <= longest), ...heights])) {
        for (const [start, end] of clearSpans(sides, bottom, bottom + height, from, to)) {
          const w = Math.min(end - start, maximum / height);
          const plateArea = w * height;
          if (w < minSide || plateArea < minimum || plateArea <= bestArea) continue;
          const x = Math.max(start, Math.min(end - w, (frontageLength - w) / 2));
          const plate = clearCondoAisle({ left: x, bottom, right: x + w, top: bottom + height }, lane);
          if (!plate || !accepts(plate) || !contains(available, plate)) continue;
          const fittedArea = Math.abs(signedArea(plate));
          if (fittedArea < minimum || fittedArea <= bestArea) continue;
          best = plate;
          bestArea = fittedArea;
          if (bestArea >= maximum - 0.01) return best;
        }
      }
    }
  }
  return best;
}
