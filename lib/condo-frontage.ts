import { areaTolerance, intersect, subtract } from './clipping';
import { aisleWidth, frontageOpening, parkingAisle } from './fitting';
import { areaOf, bounds, edges, length, minus, rectangle, ringRegion } from './geometry';
import type { Region, Ring } from './types';

// Length comparisons allow for coordinate transform roundoff, below the clipping grid.
const roundoff = 1e-7;
export const courtDepth = 12;
type Box = ReturnType<typeof bounds>;

export type CondoFrontage =
  | { kind: 'street'; distance: number; facing: number; minimum: number }
  | { kind: 'court'; depth: number; length: number; minimum: number; water?: { courtArea: number; approachArea: number } };

function overlap(firstStart: number, firstEnd: number, secondStart: number, secondEnd: number) {
  return Math.min(firstEnd, secondEnd) - Math.max(firstStart, secondStart);
}

// Project the obstructions across the 12 m depth, keeping the clear span around the lane.
function clearCourtSpan(plot: Region, bays: Box[], plate: Box, lane: Box): [number, number] | null {
  const start = plate.bottom - courtDepth;
  let left = Math.min(plate.left, lane.left);
  let right = Math.max(plate.right, lane.right);
  function trim(blockLeft: number, blockRight: number) {
    if (blockRight <= lane.left + roundoff) left = Math.max(left, blockRight);
    else if (blockLeft >= lane.right - roundoff) right = Math.min(right, blockLeft);
    else return false;
    return true;
  }

  for (const bay of bays) {
    if (overlap(start, plate.bottom, bay.bottom, bay.top) > roundoff && !trim(bay.left, bay.right)) return null;
  }
  const strip = ringRegion(rectangle(left, start, right, plate.bottom));
  for (const [outside] of subtract(strip, plot)) {
    const obstruction = bounds(outside);
    if (!trim(obstruction.left, obstruction.right)) return null;
  }
  return [left, right];
}

// The connected run stops at the first parcel edge or bay intrusion across the strip.
function clearStripLength(plot: Region, bays: Box[], left: number, right: number, start: number, end: number) {
  let stop = end;
  for (const bay of bays) {
    if (overlap(left, right, bay.left, bay.right) > roundoff && overlap(start, stop, bay.bottom, bay.top) > roundoff) {
      stop = Math.max(start, bay.bottom);
    }
  }
  if (stop - start <= roundoff) return 0;
  const strip = ringRegion(rectangle(left, start, right, stop));
  for (const [outside] of subtract(strip, plot)) stop = Math.min(stop, bounds(outside).bottom);
  return Math.max(0, stop - start);
}

export function condoFrontage(
  plate: Ring, plot: Region, accessLane: Ring, bays: Box[], street: Ring, mappedWater: Region = [],
): CondoFrontage | null {
  const frontageStart = street[0][0];
  const frontageEnd = street[street.length - 1][0];
  const plateBounds = bounds(plate);
  const { left, right, bottom } = plateBounds;
  const width = right - left;
  const walls = edges(plate);
  const perimeter = walls.reduce((sum, [a, b]) => sum + length(minus(b, a)), 0);
  const frontWalls = walls.filter(([a, b]) => Math.abs(a[1] - bottom) <= roundoff && Math.abs(b[1] - bottom) <= roundoff);
  const facing = frontWalls.reduce((longest, [[a], [b]]) => Math.max(longest,
    overlap(Math.min(a, b), Math.max(a, b), frontageStart, frontageEnd)), 0);
  if (bottom <= 20 && facing > perimeter / 8) {
    return { kind: 'street', distance: bottom, facing, minimum: perimeter / 8 };
  }

  const lane = bounds(accessLane);
  const courtStart = bottom - courtDepth;
  const minimum = perimeter / 6;
  if (lane.top < courtStart - roundoff || lane.left < frontageStart - roundoff || lane.right > frontageEnd + roundoff
    || lane.right - lane.left < aisleWidth - roundoff) return null;
  // The court model needs a continuous front wall across the plate, including on an indented plate.
  if (!frontWalls.some(([[a], [b]]) => Math.abs(Math.abs(a - b) - width) <= roundoff)) return null;

  const span = clearCourtSpan(plot, bays, plateBounds, lane);
  if (!span) return null;
  const [courtLeft, courtRight] = span;
  const countedGround = mappedWater.length ? ringRegion(rectangle(courtLeft, courtStart, courtRight, bottom)) : [];
  let courtLength = overlap(courtLeft, courtRight, left, right);
  if (courtLength <= roundoff) return null;
  if (courtLength < minimum - roundoff) {
    // A side strip counts only through a clear corner of the same depth as the front court.
    function adjoiningLength(from: number, to: number, side: number) {
      const wall = walls.find(([a, b]) => Math.abs(a[0] - side) <= roundoff && Math.abs(b[0] - side) <= roundoff
        && Math.abs(Math.min(a[1], b[1]) - bottom) <= roundoff);
      if (!wall) return 0;
      const end = Math.max(wall[0][1], wall[1][1]);
      const clear = clearStripLength(plot, bays, from, to, courtStart, end);
      if (countedGround.length && clear > courtDepth + roundoff) {
        countedGround.push([rectangle(from, courtStart, to, courtStart + clear)]);
      }
      return Math.max(0, clear - courtDepth);
    }
    if (courtLeft <= left + roundoff) courtLength += adjoiningLength(left - courtDepth, left, left);
    if (courtRight >= right - roundoff) courtLength += adjoiningLength(right, right + courtDepth, right);
    if (courtLength < minimum - roundoff) return null;
  }

  const opening = frontageOpening(street, lane.left, lane.right);
  if (opening.some(([, depth]) => lane.top <= depth + roundoff)) return null;
  const requiredAisle = ringRegion(parkingAisle(opening, lane.top));
  if (subtract(requiredAisle, ringRegion(accessLane)).length || subtract(requiredAisle, plot).length) return null;
  if (bays.some((bay) => overlap(lane.left, lane.right, bay.left, bay.right) > roundoff
    && overlap(lane.bottom, lane.top, bay.bottom, bay.top) > roundoff)) return null;

  const access = { kind: 'court', depth: courtDepth, length: courtLength, minimum } as const;
  if (!countedGround.length) return access;
  // The court needs the aisle only as far as its entrance. The driveway and
  // aisle check considers the rest separately.
  const approach = courtStart > lane.bottom
    ? intersect(requiredAisle, ringRegion(rectangle(lane.left, lane.bottom, lane.right, courtStart))) : [];
  const courtArea = areaOf(intersect(countedGround, mappedWater));
  const approachArea = areaOf(intersect(approach, mappedWater));
  return courtArea > areaTolerance || approachArea > areaTolerance ? { ...access, water: { courtArea, approachArea } } : access;
}
