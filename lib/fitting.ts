import { combine, contains } from './clipping';
import { bounds, edges, rectangle, ringRegion, signedArea } from './geometry';
import type { Concept, Region, Ring } from './types';

export const aisleWidth = 6;
const bayWidth = 2.4;
const bayDepth = 5;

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

// The filed arrangement remains the starting option when all its geometry fits.
export function filedParking(design: Design, units: number): ParkingLayout {
  const lane = rectangle(27, -50, 33, 0);
  const bays = Array.from({ length: units }, (_, i) =>
    rectangle(27 - bayDepth, -9 - bayWidth * (i + 1), 27, -9 - bayWidth * i));
  return { lane, bays, paving: combine([lane, ...bays, design.walk, rectangle(22, -50, 36, -44)].map(ringRegion)) };
}

// Coordinates in this function run along the frontage and inward from it. Every
// slot shares an edge with one uninterrupted aisle beginning at depth zero.
export function* parkingLayouts(plot: Region, frontage: number, units: number): Generator<ParkingLayout> {
  const width = frontage - aisleWidth;
  if (width < -0.0001) return;
  const end = Math.max(0, width);
  const slices = Math.min(30, Math.max(1, Math.ceil(end / 1.8)));
  const offsets = Array.from({ length: slices + 1 }, (_, index) => index * end / slices);
  offsets.sort((a, b) => Math.min(a, end - a) - Math.min(b, end - b));
  const bayStart = 3;
  const arrangements = [[units, 0], [0, units], [Math.ceil(units / 2), Math.floor(units / 2)]];

  for (const x of offsets) {
    for (const [left, right] of arrangements) {
      const lane = rectangle(x, 0, x + aisleWidth, bayStart + Math.max(left, right) * bayWidth + 2);
      if (!contains(plot, lane)) continue;
      const rows = [[left, x - bayDepth], [right, x + aisleWidth]];
      const bays: Ring[] = [];
      for (const [count, start] of rows) {
        if (!count || !contains(plot, rectangle(start, bayStart, start + bayDepth, bayStart + count * bayWidth))) continue;
        for (let i = 0; i < count; i++) {
          const depth = bayStart + i * bayWidth;
          bays.push(rectangle(start, depth, start + bayDepth, depth + bayWidth));
        }
      }
      if (bays.length === units) yield { lane, bays, paving: combine([lane, ...bays].map(ringRegion)) };
    }
  }
}

type Box = ReturnType<typeof bounds>;

// A scanline histogram finds large interior boxes with bounded work even on
// concave plots. The exact polygon check below certifies each proposed plate.
function interiorBoxes(region: Region, minimum: number): Box[] {
  const rings = region.flat();
  if (!rings.length) return [];
  const { left, right, bottom, top } = bounds(rings.flat());
  const width = right - left;
  const depth = top - bottom;
  if (width < 2.7 || depth < 2.7 || width * depth < minimum) return [];
  const step = Math.max(0.65, width / 112, depth / 112);
  const columns = Math.ceil(width / step);
  const rows = Math.ceil(depth / step);
  const dx = width / columns;
  const dy = depth / rows;
  const sides = rings.flatMap(edges);
  const histogram = new Array<number>(columns).fill(0);
  const candidates: { box: Box; area: number }[] = [];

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
        const box = {
          left: left + (start + 0.4) * dx, right: left + (column - 0.4) * dx,
          bottom: bottom + (row + 1 - bar.height + 0.4) * dy, top: bottom + (row + 0.6) * dy,
        };
        const area = (box.right - box.left) * (box.top - box.bottom);
        if (area >= minimum && box.right - box.left >= 2.7 && box.top - box.bottom >= 2.7) candidates.push({ box, area });
      }
      if (height > (stack.at(-1)?.height ?? 0)) stack.push({ start, height });
    }
  }

  candidates.sort((a, b) => b.area - a.area);
  return candidates.slice(0, 90).map(({ box }) => box);
}

function shapedPlate(box: Box, id: Concept['id'], target: number): Ring {
  const width = box.right - box.left;
  const depth = box.top - box.bottom;
  const courtyard = id === 'courtyard';
  const notchWidth = 0.56;
  const notchDepth = 0.54;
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

export function fitPlates(available: Region, minimum: number, maximum: number, scale: number) {
  if (maximum < minimum) return [];
  const boxes = interiorBoxes(available, minimum);
  return designs.flatMap((design) => {
    const target = Math.min(maximum, Math.max(minimum + 0.02, Math.abs(signedArea(design.footprint)) * scale ** 2));
    let best: Ring | null = null;
    let bestArea = 0;
    for (const box of boxes) {
      const plate = shapedPlate(box, design.id, target);
      const area = Math.abs(signedArea(plate));
      if (area < minimum || area <= bestArea || !contains(available, plate)) continue;
      best = plate;
      bestArea = area;
      if (area >= target - 0.01) break;
    }
    return best ? [{ design, footprint: best }] : [];
  });
}
