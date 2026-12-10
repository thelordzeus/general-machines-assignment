import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import clipping from 'clipper-lib';

const baseUrl = process.argv[2] ?? 'http://127.0.0.1:3000';
const endpoint = new URL('/api/evaluate', baseUrl);
const common = { frontage: 0, roadWidth: 6, use: 'apartments', storeys: 3, floorHeight: 3.6, scale: 1 };
const house = { use: 'house', storeys: 2, floorHeight: 3.3 };
const rectangle = [[-42, 0], [42, 0], [42, -64], [-42, -64]];
const splitFrontage = [...Array.from({ length: 22 }, (_, i) => [-42 + i * 4, 0]), [42, -64], [-42, -64]];
const bentFrontage = [[-42, 0], [-38, 0], [-4, -8], [42, -8], [42, -64], [-42, -64]];
const angle = 12.7 * Math.PI / 180;
const roundedDiagonal = ([x, y]) => [x * Math.cos(angle) - (y + 32) * Math.sin(angle),
  x * Math.sin(angle) + (y + 32) * Math.cos(angle) - 32].map((value) => Math.round(value * 100) / 100);
const diagonal = rectangle.map(roundedDiagonal);
const wetParcel = [[-52, -65], [3, -65], [3, -115], [-52, -115]];
const wetCourtLot = [[-5, 0], [5, 0], [5, -28], [20, -28], [20, -83], [-45, -83], [-45, -28], [-5, -28]];
const wetApproachLot = [[-23, -34], [-17, -34], [-17, -56], [10, -56], [10, -100], [-50, -100], [-50, -56], [-23, -56]];
const roundedPlantingLot = [[-48.01, -10.02], [33.94, 8.45], [48.01, -53.98], [-33.94, -72.45]];
const splitDiagonal = splitFrontage.map(roundedDiagonal);
const diagonalBend = [[-42, 0], [-38, 0], [-34, -0.12], [42, -2.4], [42, -64], [-42, -64]].map(roundedDiagonal);
const narrowEntrance = [[-4, 0], [4, 0], [4, -10], [42, -10], [42, -58], [-42, -58], [-42, -10], [-4, -10]];
const offsetEntrance = [[-4, 0], [4, 0], [4, -3], [3.5, -3], [3.5, -11], [42, -11], [42, -60],
  [-42, -60], [-42, -11], [-2.5, -11], [-2.5, -3], [-4, -3]];
// Deed 3128 shifted 70 m east in the app's local grid.
const shiftedDeed = [[28.065, 0], [111.935, 0], [109.95, -20.24616036], [108.96, -33.72666955],
  [107.8, -48.06050411], [106.62, -63.99940306], [97.5, -64.58860391], [80.8, -65.37081884],
  [64.1, -65.09653568], [59.6, -64.47685892], [24.1, -63.84702353]];
const filedDeed = [[-41.935, 0], [41.935, 0], [39.95, -20.246160363926865], [38.96, -33.72666954753497],
  [37.8, -48.06050410523733], [36.62, -63.999403057069365], [27.5, -64.58860391061063], [10.8, -65.3708188368637],
  [-5.9, -65.09653568090484], [-10.4, -64.47685892114592], [-45.9, -63.84702352598111]];
const mirroredCondoLots = [
  [[5, 0], [-5, 0], [-5, -12], [-17, -12], [-17, -57], [36, -57], [36, -12], [5, -12]],
  wetCourtLot,
  [[8, 0], [-8, 0], [-8, -24], [-29, -24], [-29, -78], [18, -78], [18, -24], [8, -24]],
  [[8, 0], [-8, 0], [-8, -22], [-43, -22], [-43, -81], [16, -81], [16, -22], [8, -22]],
  [[-8, 0], [8, 0], [8, -28], [20, -28], [20, -83], [-45, -83], [-45, -28], [-8, -28]],
];
const notch = [[-42, 6], [42, 6], [42, 1], [25, 1], [25, -1], [42, -1], [42, -64], [-42, -64]];
const notchedCondoLot = [[-10.5, 0], [10.5, 0], [10.5, -23], [3.5, -23], [3.5, -26], [10.5, -26], [10.5, -33], [-10.5, -33]];
const delayedParkingLot = [[-7.9, 0], [7.9, 0], [7.9, -60], [-7.9, -60]];
const shortParkingLot = [[-7.9, 0], [7.9, 0], [7.9, -1], [28, -1], [28, -6], [7.9, -6], [7.9, -49],
  [-7.9, -49], [-7.9, -6], [-28, -6], [-28, -1], [-7.9, -1]];
const complexCondoLot = [[-42, 0], [42, 0], ...Array.from({ length: 254 }, (_, i) =>
  [42 - 84 * i / 253, -64 + 3 * Math.sin(i * 2.31)])];
const brokenDrive = [[-42, 0], [42, 0], [42, -2], [25, -2], [25, -4], [42, -4], [42, -64], [-42, -64]];
const narrowNeck = [[-10, 0], [10, 0], [10, -2], [2, -2], [2, -8], [20, -8], [20, -45], [-20, -45], [-20, -8], [-2, -8], [-2, -2], [-10, -2]];
const precision = 10_000;
const tolerance = 0.025;

const ringArea = (ring) => Math.abs(ring.reduce((sum, [x, y], i) => {
  const [nextX, nextY] = ring[(i + 1) % ring.length];
  return sum + x * nextY - y * nextX;
}, 0) / 2);
const regionArea = (region) => region.reduce((sum, [outer, ...holes]) =>
  sum + ringArea(outer) - holes.reduce((total, ring) => total + ringArea(ring), 0), 0);

function clippedArea(subject, clip, operation, coordinateScale = precision) {
  function paths(region) {
    return region.flatMap((polygon) => polygon.map((ring, i) => {
      const path = ring.map(([x, y]) => ({ X: Math.round(x * coordinateScale), Y: Math.round(y * coordinateScale) }));
      return clipping.Clipper.Orientation(path) === (i === 0) ? path : path.reverse();
    }));
  }
  const engine = new clipping.Clipper();
  engine.AddPaths(paths(subject), clipping.PolyType.ptSubject, true);
  engine.AddPaths(paths(clip), clipping.PolyType.ptClip, true);
  const result = [];
  engine.Execute(operation, result, clipping.PolyFillType.pftNonZero, clipping.PolyFillType.pftNonZero);
  return Math.abs(result.reduce((sum, path) => sum + clipping.Clipper.Area(path), 0)) / coordinateScale ** 2;
}

const difference = (a, b) => clippedArea(a, b, clipping.ClipType.ctDifference);
const overlap = (a, b) => clippedArea(a, b, clipping.ClipType.ctIntersection);
const closeTo = (value, expected, message) => assert.ok(Math.abs(value - expected) < tolerance, `${message}: ${value} vs ${expected}`);
const rectangleRegion = (left, bottom, right, top) => [[[[left, top], [right, top], [right, bottom], [left, bottom]]]];

function verifyPlantingRings(region) {
  const orientation = ([ax, ay], [bx, by], [x, y]) => (bx - ax) * (y - ay) - (by - ay) * (x - ax);
  const opposite = (a, b) => a > 1e-9 && b < -1e-9 || b > 1e-9 && a < -1e-9;
  for (const polygon of region) {
    const sides = polygon.flatMap((ring) => ring.map((point, index) => [point, ring[(index + 1) % ring.length]]));
    for (const [i, [a, b]] of sides.entries()) {
      for (const [c, d] of sides.slice(i + 1)) {
        const first = orientation(a, b, c);
        const second = orientation(a, b, d);
        assert.ok(!(opposite(first, second) && opposite(orientation(c, d, a), orientation(c, d, b))),
          'Planting edges do not cross within or between rings');
        if (Math.abs(first) < 1e-9 && Math.abs(second) < 1e-9) {
          const axis = Math.abs(a[0] - b[0]) > Math.abs(a[1] - b[1]) ? 0 : 1;
          const start = Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis]));
          const end = Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis]));
          assert.ok(end - start < 1e-9, 'Planting edges do not share a positive-length segment');
        }
      }
    }
  }
}

function verifyPlantingGeometry(concept, water) {
  for (const planting of [concept.planting, concept.allowance.planting, concept.explanation.examplePlanting]) {
    verifyPlantingRings(planting);
    assert.ok(overlap(planting, water) < 0.005, 'Mapped water never counts toward planting');
  }
}

function distanceToSegment([x, y], [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const position = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx ** 2 + dy ** 2)));
  return Math.hypot(x - ax - position * dx, y - ay - position * dy);
}

async function scenario(name, parcel, edits, assertResult, expectedHttp = 200) {
  const input = { parcel, ...common, ...edits };
  const start = performance.now();
  const response = await fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input), signal: AbortSignal.timeout(10_000),
  });
  assert.equal(response.status, expectedHttp, name);
  const data = await response.json();
  assertResult(data, input);
  console.log(`${name}: HTTP ${response.status}, ${Math.round(performance.now() - start)} ms`);
  return data;
}

function verifyFits(result, input, expectedDesigns = ['courtyard', 'garden']) {
  assert.equal(result.status, 'ready');
  assert.equal(result.fullAllowance.status, 'unresolved');
  assert.equal(result.fullAllowance.floorArea, null);
  assert.equal(result.fullAllowance.height, null);
  assert.deepEqual(result.concepts.map(({ id }) => id), expectedDesigns);
  assert.ok(Math.abs(result.openSpaceCoverageLimit - result.area * 0.7) < tolerance);
  const plot = [[input.parcel]];
  for (const concept of result.concepts) {
    const mass = concept.allowance;
    const plate = [[concept.footprint]];
    assert.equal(mass.region.length, 1, 'Example volume is connected');
    assert.ok(difference(mass.region, plot) < tolerance, 'Envelope stays inside plot');
    assert.ok(difference(mass.region, result.setbackRegion) < tolerance, 'Envelope stays within setback and height limits');
    assert.ok(difference(plate, mass.region) < tolerance, 'Concept stays inside its envelope');
    assert.ok(overlap(mass.region, concept.paving) < tolerance, 'Envelope misses paved access');
    assert.ok(Math.abs(regionArea(mass.region) - mass.footprintArea) < tolerance);
    assert.ok(Math.abs(concept.floorArea - ringArea(concept.footprint) * input.storeys) < tolerance);
    assert.ok(Math.abs(mass.floorArea - mass.footprintArea * input.storeys) < tolerance);
    assert.ok(mass.floorArea <= result.maxFloorArea + tolerance);
    assert.ok(mass.floorArea <= result.profileFloorArea + tolerance);
    assert.ok(mass.footprintArea <= result.openSpaceCoverageLimit + tolerance);
    assert.ok(mass.openArea >= Math.max(result.area * 0.3, mass.floorArea * 0.06, mass.footprintArea * 0.3) - tolerance);
    if (regionArea(mass.planting) < mass.openArea * 0.5 - tolerance) {
      assert.ok(result.siteReview.waterOverlapArea > 0, 'A dry fit meets the planting minimum');
      assert.match(concept.checks.find(({ id, status }) => id === 'plant' && status === 'review')?.value ?? '', /mapped water excluded/);
    }
    assert.ok(overlap(mass.planting, [...mass.region, ...concept.paving]) < tolerance);
    assert.ok(Math.abs(result.area - mass.footprintArea - mass.openArea) < tolerance);
    assert.ok(concept.checks.some(({ id, status }) => id === 'survey' && status === 'review'));
    assert.ok(concept.checks.some(({ id, status }) => id === 'full-allowance' && status === 'review'));
    assert.ok(concept.checks.every(({ status }) => status !== 'fail'));
    const egress = concept.checks.find(({ id }) => id === 'fire-egress');
    const frontage = concept.checks.find(({ id }) => id === 'front-court');
    if (input.use === 'apartments' && input.storeys === 4) {
      assert.equal(egress?.status, 'review', 'Four-storey apartments leave fire-egress design for review');
      assert.ok(egress.sources.some(({ label, href }) => /55 §27/.test(label) && href.endsWith('#page=6')));
      assert.match(egress.requirement, /fire-resistant.*unobstructed/i);
      assert.ok(frontage?.status === 'pass' || frontage?.status === 'review', 'Four-storey apartments qualify on frontage geometry');
    } else {
      assert.equal(frontage, undefined, 'The study does not apply §52(6) to houses or Compact apartments up to three storeys');
      assert.equal(egress, undefined, 'The study does not model a separate roof-deck program for the three-storey §27 trigger');
    }
    for (const [tests, plate, gfa] of [
      [concept.openSpaceTests, concept.footprintArea, concept.floorArea],
      [mass.openSpaceTests, mass.footprintArea, mass.floorArea],
    ]) {
      assert.deepEqual(tests.map(({ id }) => id), ['lot', 'gfa', 'largest-floor']);
      const required = [result.area * 0.3, gfa * 0.06, plate * 0.3];
      for (const [index, test] of tests.entries()) {
        closeTo(test.requiredArea, required[index], `Open-space ${test.id} calculation`);
        closeTo(test.requiredArea, test.ratio * test.basisArea, `Open-space ${test.id} basis`);
        assert.equal(test.governs, Math.max(...required) - required[index] <= 0.005);
        assert.ok(test.source.href && test.source.label, 'Each open-space calculation has a source');
      }
      assert.match(tests[0].source.href, /bangkok-building-ordinance-2001\.pdf#page=15$/);
      assert.match(tests[1].source.href, /bangkok-plan-2013\.pdf#page=29$/);
      assert.match(tests[2].source.href, /1792382006_7336\.pdf#page=6$/);
    }
    const [x0, y0] = result.road.near[0];
    const [nx, ny] = result.road.inward;
    for (const [x, y] of mass.region.flat(2)) {
      const depth = (x - x0) * nx + (y - y0) * ny;
      assert.ok(depth >= result.frontSetback - tolerance);
      assert.ok(mass.height <= 2 * (input.roadWidth + depth) + tolerance);
    }
    if (input.use === 'apartments') {
      assert.equal(concept.parking.length, concept.units);
      const lane = [[concept.accessLane]];
      assert.ok(difference(lane, plot) < tolerance, 'Entire driveway fits, including the entrance');
      const across = concept.accessLane.map(([x, y]) => -(x - x0) * ny + (y - y0) * nx);
      assert.ok(Math.abs(Math.max(...across) - Math.min(...across) - 6) < tolerance);
      assert.ok(concept.units < 15 || input.roadWidth >= 6);
      assert.ok(difference(lane, concept.paving) < tolerance, 'Driveway is continuously paved');
      assert.ok(concept.parking.every((bay) => Math.abs(ringArea(bay) - 12) < tolerance));
    }
  }
  assert.ok(Math.abs(result.buildableArea - regionArea(result.envelope.flatMap(({ region }) => region))) < tolerance);
}

function verifyTallerCondo(result, input) {
  const taller = result.tallerCondo;
  assert.equal(taller.status, 'ready');
  assert.deepEqual(taller.concepts.map(({ id }) => id), ['taller-condo']);
  const [condo] = taller.concepts;
  const plot = [[input.parcel]];
  const footprint = [[condo.footprint]];
  const mass = condo.allowance;
  closeTo(taller.area, ringArea(input.parcel), 'Taller Condo preserves the input plot area');
  assert.ok(Number.isInteger(condo.storeys) && condo.storeys >= 5 && condo.storeys <= 8);
  assert.ok(condo.height < 23 && condo.floorArea > (condo.height >= 15 ? 1_000 : 2_000));
  closeTo(condo.footprintArea, regionArea(footprint), 'Taller Condo floor plate matches its outline');
  closeTo(condo.floorArea, regionArea(footprint) * condo.storeys, 'Taller Condo floors reconcile to gross area');
  closeTo(condo.far, condo.floorArea / taller.area, 'Taller Condo scheme FAR');
  assert.ok(difference(footprint, taller.setbackRegion) < tolerance);
  assert.ok(difference(footprint, plot) < tolerance && overlap(footprint, condo.paving) < tolerance);
  assert.ok(difference(condo.paving, plot) < tolerance, 'Taller Condo paving stays inside the plot');
  assert.ok(difference([[condo.accessLane]], plot) < tolerance);
  assert.ok(difference([[condo.accessLane]], condo.paving) < tolerance, 'Taller Condo aisle is continuously paved');
  assert.ok(condo.parking.length >= Math.ceil(condo.floorArea / 120));
  assert.ok(condo.parking.length < 15 || input.roadWidth >= 6);
  for (const [index, bay] of condo.parking.entries()) {
    assert.ok(difference([[bay]], plot) < tolerance && Math.abs(ringArea(bay) - 12) < tolerance);
    assert.ok(difference([[bay]], condo.paving) < tolerance, 'Every Taller Condo bay is paved');
    assert.ok(overlap([[bay]], [[condo.accessLane], ...condo.parking.slice(0, index).map((other) => [other])]) < tolerance,
      'Taller Condo bays do not overlap the aisle or each other');
  }
  closeTo(condo.plantedArea, regionArea(condo.planting), 'Taller Condo planting matches its reported area');
  closeTo(regionArea(mass.region), mass.footprintArea, 'Taller Condo allowance plate matches its outline');
  closeTo(mass.floorArea, mass.footprintArea * condo.storeys, 'Taller Condo allowance floors reconcile');
  closeTo(mass.height, condo.height, 'Taller Condo allowance uses the selected roof height');
  assert.ok(difference(footprint, mass.region) < tolerance, 'Taller Condo stays inside its allowance');
  assert.ok(difference(mass.region, taller.setbackRegion) < tolerance);
  assert.ok(overlap(mass.region, condo.paving) < tolerance);
  for (const [geometry, volume] of [[footprint, condo], [mass.region, mass]]) {
    assert.ok(volume.floorArea <= taller.maxFloorArea + tolerance, 'Taller Condo stays within scheme FAR');
    assert.ok(volume.floorArea <= taller.profileFloorArea + tolerance, 'Taller Condo stays below the extra-large study cap');
    assert.ok(volume.footprintArea <= taller.openSpaceCoverageLimit + tolerance);
    closeTo(volume.openArea, taller.area - regionArea(geometry), 'Taller Condo building and open areas reconcile');
    assert.ok(volume.openArea >= Math.max(taller.area * 0.3, volume.floorArea * 0.06, volume.footprintArea * 0.3) - tolerance);
    if (regionArea(volume.planting) < volume.openArea * 0.5 - tolerance) {
      assert.ok(taller.siteReview.waterOverlapArea > 0, 'A dry fit meets the planting minimum');
      assert.match(condo.checks.find(({ id, status }) => id === 'plant' && status === 'review')?.value ?? '', /mapped water excluded/);
    }
    assert.ok(difference(volume.planting, plot) < tolerance);
    assert.ok(overlap(volume.planting, [...geometry, ...condo.paving]) < tolerance);
    const required = [taller.area * 0.3, volume.floorArea * 0.06, volume.footprintArea * 0.3];
    assert.deepEqual(volume.openSpaceTests.map(({ id }) => id), ['lot', 'gfa', 'largest-floor']);
    for (const [index, test] of volume.openSpaceTests.entries()) {
      closeTo(test.requiredArea, required[index], `Taller Condo open-space ${test.id} calculation`);
      assert.equal(test.governs, Math.max(...required) - required[index] <= 0.005);
    }
  }
  const [nearX, nearY] = taller.road.near[0];
  const [nx, ny] = taller.road.inward;
  const across = condo.accessLane.map(([x, y]) => -(x - nearX) * ny + (y - nearY) * nx);
  closeTo(Math.max(...across) - Math.min(...across), 6, 'Taller Condo retains a six-metre aisle');
  for (const [x, y] of condo.footprint) {
    assert.ok(condo.height <= 2 * (input.roadWidth + (x - nearX) * nx + (y - nearY) * ny) + tolerance);
  }
  assert.ok(condo.checks.every(({ status }) => status !== 'fail'));
  for (const id of ['fire-egress', 'fire-systems', 'parking-design', 'survey', 'environmental-review']) {
    assert.equal(condo.checks.find((item) => item.id === id)?.status, 'review');
  }
  assert.ok(condo.checks.some(({ id, value }) => id === 'building-class' && value.startsWith('Large building')));
  return condo;
}

function furthestClearBoundary(start, end, clear) {
  if (clear(end)) return end;
  for (let i = 0; i < 24; i++) {
    const middle = (start + end) / 2;
    if (clear(middle)) start = middle;
    else end = middle;
  }
  return start;
}

function verifyFlagLotFrontage(result, input, courtStatus = 'pass') {
  const condo = verifyTallerCondo(result, input);
  // These mirrored fixtures share a horizontal road and extend toward negative y.
  const xs = condo.footprint.map(([x]) => x);
  const frontageY = input.parcel[0][1];
  const depths = condo.footprint.map(([, y]) => frontageY - y);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const front = Math.min(...depths);
  const back = Math.max(...depths);
  const width = right - left;
  const perimeter = 2 * (width + back - front);
  const frontageCheck = condo.checks.find(({ id }) => id === 'front-court');
  if (frontageCheck.label === 'Street-facing façade') {
    assert.equal(frontageCheck.status, 'pass');
    const ends = input.parcel.slice(0, 2).map(([x]) => x);
    const facing = Math.min(right, Math.max(...ends)) - Math.max(left, Math.min(...ends));
    assert.ok(front <= 20 + tolerance && facing > perimeter / 8 - tolerance);
  } else {
    assert.equal(frontageCheck.label, 'Connected front court');
    assert.equal(frontageCheck.status, courtStatus);
    const laneX = condo.accessLane.map(([x]) => x);
    const laneLeft = Math.min(...laneX);
    const laneRight = Math.max(...laneX);
    assert.ok(laneRight - laneLeft >= 6 - 1e-7 && frontageY - Math.min(...condo.accessLane.map(([, y]) => y)) >= front - 12 - 1e-7);
    const stalls = condo.parking.map((bay) => [bay]);
    function clear(from, to, end = front) {
      const court = rectangleRegion(from, frontageY - end, to, frontageY - front + 12);
      return difference(court, [[input.parcel]]) < 1e-7 && overlap(court, stalls) < 1e-7;
    }
    assert.ok(clear(laneLeft, laneRight), 'The full lane width enters the clear court');
    const courtLeft = furthestClearBoundary(laneLeft, Math.min(left, laneLeft), (x) => clear(x, laneRight));
    const courtRight = furthestClearBoundary(laneRight, Math.max(right, laneRight), (x) => clear(laneLeft, x));
    let length = Math.min(right, courtRight) - Math.max(left, courtLeft);
    assert.ok(length > 0, 'The court reaches the frontage of the block');
    if (length + tolerance < perimeter / 6) {
      if (courtLeft <= left + 1 / precision) length += furthestClearBoundary(front, back, (depth) => clear(left - 12, left, depth)) - front;
      if (courtRight >= right - 1 / precision) length += furthestClearBoundary(front, back, (depth) => clear(right, right + 12, depth)) - front;
    }
    assert.ok(length + tolerance >= perimeter / 6, 'The connected clear length reaches one sixth of the perimeter');
  }
  return condo;
}

function verifyNoConcept(result, buildableArea) {
  assert.equal(result.status, 'no-fit');
  assert.deepEqual(result.concepts, []);
  assert.deepEqual(result.envelope, []);
  assert.equal(result.buildableArea, buildableArea);
}

const normal = await scenario('Rectangle control and all volume budgets', rectangle, {}, verifyFits);
await scenario('84 m frontage drawn as 4 m segments', splitFrontage, { frontage: 10 }, (result, input) => {
  verifyFits(result, input);
  assert.equal(result.frontageLength, 84);
  assert.deepEqual(result.road.near, [rectangle[0], rectangle[1]]);
  assert.ok(Math.abs(result.buildableArea - normal.buildableArea) < tolerance);
});
const reversedFrontage = [...splitFrontage.slice(9), ...splitFrontage.slice(0, 9)].reverse();
await scenario('Split frontage across the ring seam with reversed winding', reversedFrontage, { frontage: reversedFrontage.length - 1 }, (result, input) => {
  verifyFits(result, input);
  assert.equal(result.frontageLength, 84);
  assert.deepEqual(result.road.near, [rectangle[1], rectangle[0]]);
  assert.ok(Math.abs(result.buildableArea - normal.buildableArea) < tolerance);
});
await scenario('A bend ends the selected frontage', bentFrontage, {}, (result) => {
  assert.equal(result.frontageLength, 4);
  assert.equal(result.status, 'no-fit');
  assert.deepEqual(result.concepts, []);
});

const diagonalControl = await scenario('Rounded diagonal with a single frontage segment', diagonal, {}, verifyFits);
function verifyDiagonalRun(result, input) {
  verifyFits(result, input);
  assert.ok(Math.abs(result.frontageLength - diagonalControl.frontageLength) < 0.00001);
  assert.ok(Math.abs(result.area - ringArea(input.parcel)) < 0.00001, 'Preserves the input plot');
  const [x0, y0] = result.road.near[0];
  const [nx, ny] = result.road.inward;
  const street = splitDiagonal.slice(0, 22);
  for (const { accessLane } of result.concepts) {
    const opening = accessLane.filter(([x, y]) => Math.abs((x - x0) * nx + (y - y0) * ny) < 0.015);
    assert.ok(opening.length >= 3, 'The driveway follows the drawn frontage');
    for (const point of opening) {
      const distance = Math.min(...street.slice(1).map((end, index) => distanceToSegment(point, street[index], end)));
      assert.ok(distance < 0.0002, 'The entire entrance starts at the original boundary');
    }
  }
}

await scenario('Rounded diagonal split into 4 m frontage segments', splitDiagonal, {}, verifyDiagonalRun);
await scenario('Rounded diagonal run with reversed winding and selection at the seam',
  [...splitDiagonal.slice(9), ...splitDiagonal.slice(0, 9)].reverse(), { frontage: splitDiagonal.length - 1 }, verifyDiagonalRun);
await scenario('Real diagonal bend beyond drawing precision', diagonalBend, {}, (result) => {
  assert.ok(result.frontageLength > 3.98 && result.frontageLength < 4.02);
  assert.equal(result.status, 'no-fit');
});

function verifyDeepParking(result, input, shoulderDepth) {
  verifyFits(result, input);
  assert.equal(result.frontageLength, 8);
  for (const { accessLane, parking } of result.concepts) {
    assert.equal(parking.length, 12);
    const xs = accessLane.map(([x]) => x);
    const ys = accessLane.map(([, y]) => y);
    assert.ok(Math.abs(Math.max(...ys)) < tolerance, 'The aisle begins at the street');
    assert.ok(Math.min(...xs) >= -4 - tolerance && Math.max(...xs) <= 4 + tolerance, 'The aisle fits the entrance');
    for (const bay of parking) {
      assert.ok(Math.max(...bay.map(([, y]) => y)) <= -shoulderDepth + tolerance, 'All bays are behind the entrance');
      assert.ok(Math.min(...bay.map(([, y]) => y)) >= Math.min(...ys) - tolerance, 'The aisle reaches every bay');
    }
  }
}

await scenario('8 m entrance with 12 bays behind the opening', narrowEntrance, {}, (result, input) => verifyDeepParking(result, input, 10));
await scenario('Offset 6 m passage inside an 8 m entrance', offsetEntrance, {}, (result, input) => {
  verifyDeepParking(result, input, 11);
  for (const { accessLane } of result.concepts) {
    assert.ok(Math.abs(Math.min(...accessLane.map(([x]) => x)) + 2.5) < tolerance);
  }
});

function verifyAsymmetricParking(result, input, expectedLeft) {
  verifyFits(result, input);
  assert.equal(result.frontageLength, 6);
  const [left, right] = input.parcel.slice(0, 2).map(([x]) => x).sort((a, b) => a - b);
  const plot = [[input.parcel]];
  for (const { accessLane, parking, paving, floorArea, units } of result.concepts) {
    assert.equal(units, 3);
    assert.ok(floorArea >= 60 * units, 'Each parked unit has at least 60 m² of GFA');
    const laneDepths = accessLane.map(([, y]) => y);
    const laneEnd = Math.min(...laneDepths);
    closeTo(Math.max(...laneDepths), 0, 'Aisle starts at the frontage');
    assert.ok(laneEnd >= -10 - tolerance, 'Aisle stops before the parcel narrows');
    const leftBays = parking.filter((bay) => Math.abs(Math.max(...bay.map(([x]) => x)) - left) < tolerance);
    assert.equal(leftBays.length, expectedLeft);
    assert.equal(parking.length - leftBays.length, units - expectedLeft);
    for (const [i, bay] of parking.entries()) {
      const xs = bay.map(([x]) => x);
      const ys = bay.map(([, y]) => y);
      if (!leftBays.includes(bay)) closeTo(Math.min(...xs), right, 'Right bay shares an edge with the aisle');
      closeTo(Math.max(...xs) - Math.min(...xs), 5, 'Perpendicular bay depth');
      closeTo(Math.max(...ys) - Math.min(...ys), 2.4, 'Bay width along the aisle');
      assert.ok(Math.min(...ys) >= laneEnd + 2 - tolerance, 'Aisle reaches past the entire bay');
      assert.ok(difference([[bay]], plot) < tolerance, 'Bay stays inside the parcel');
      assert.ok(difference([[bay]], paving) < tolerance, 'Bay is paved');
      assert.ok(overlap([[bay]], [[accessLane], ...parking.slice(0, i).map((other) => [other])]) < tolerance,
        'Bay does not overlap the aisle or other bays');
    }
  }
}

const asymmetricParking = [[-10, 0], [-4, 0], [-4, -2], [25, -2], [25, -34], [-4, -34],
  [-4, -10], [-10, -10], [-10, -5.5], [-15, -5.5], [-15, -2], [-10, -2]];
for (const mirror of [1, -1]) {
  await scenario(`Asymmetric parking with ${mirror === 1 ? 'one left and two right' : 'two left and one right'} bays`,
    asymmetricParking.map(([x, y]) => [x * mirror, y]), {}, (result, input) => {
      verifyAsymmetricParking(result, input, mirror === 1 ? 1 : 2);
      closeTo(result.area, 1_005.5, 'Mirroring preserves the plot area');
      for (const { accessLane, parking, units } of result.concepts) {
        assert.equal(units, 3);
        const laneLeft = Math.min(...accessLane.map(([x]) => x));
        const leftBays = parking.filter((bay) => Math.max(...bay.map(([x]) => x)) <= laneLeft + tolerance).length;
        assert.equal(leftBays, mirror === 1 ? 1 : 2);
        assert.ok(parking.every((bay) => difference([[bay]], [[input.parcel]]) < tolerance));
      }
    });
}

function verifyHouseWitnesses(result, input, witnesses) {
  verifyFits(result, input);
  assert.ok(result.buildableArea > 0 && result.envelope.length > 0);
  for (const footprint of [...witnesses, ...result.concepts.map((concept) => concept.footprint)]) {
    assert.ok(ringArea(footprint) >= 30, 'A usable house floor plate reaches 30 m²');
    assert.ok(difference([[footprint]], result.setbackRegion) < tolerance, 'The plate fits the exact geometric ground');
    for (const point of footprint) {
      const clearance = Math.min(...input.parcel.slice(1).map((start, i) =>
        distanceToSegment(point, start, input.parcel[(i + 2) % input.parcel.length])));
      assert.ok(clearance >= result.privateSetback - tolerance, 'Private-edge clearance is measured independently');
    }
  }
}

await scenario('12 by 8 m house retains the fitting courtyard', [[-6, 0], [6, 0], [6, -8], [-6, -8]], house,
  (result, input) => {
    verifyHouseWitnesses(result, input, [
      [[-3.9, -5.9], [3.9, -5.9], [3.9, -4.566], [-0.468, -4.566],
        [-0.468, -1.434], [3.9, -1.434], [3.9, -0.1], [-3.9, -0.1]],
    ]);
    assert.equal(result.siteReview.waterNearby, false);
    for (const { checks } of result.concepts) {
      assert.ok(!checks.some(({ id }) => id === 'water-overlap'), 'Distant dry ground has no water-specific claim');
      const scope = checks.find(({ id }) => id === 'scope');
      assert.equal(scope.source, '#study-scope');
      assert.match(scope.requirement, /discretionary/);
    }
  });
await scenario('7 by 30 m house retains both narrow fitting designs', [[-3.5, 0], [3.5, 0], [3.5, -30], [-3.5, -30]], house,
  (result, input) => verifyHouseWitnesses(result, input, [
    [[-1.4, -8], [1.4, -8], [1.4, -20], [-1.4, -20]],
    [[-1.4, -25], [1.4, -25], [1.4, -20.86], [-0.168, -20.86],
      [-0.168, -11.14], [1.4, -11.14], [1.4, -7], [-1.4, -7]],
  ]));
await scenario('9 by 12 m house retains the fitting courtyard', [[-4.5, 0], [4.5, 0], [4.5, -12], [-4.5, -12]], house,
  (result, input) => verifyHouseWitnesses(result, input, [
    [[-2.4, -9.8], [2.4, -9.8], [2.4, -7.592], [-0.288, -7.592],
      [-0.288, -2.408], [2.4, -2.408], [2.4, -0.2], [-2.4, -0.2]],
  ]));
await scenario('9 by 9 m house retains a shallow courtyard and fitting bar', [[-4.5, 0], [4.5, 0], [4.5, -9], [-4.5, -9]], house, (result, input) => {
  verifyHouseWitnesses(result, input, []);
  const courtyard = result.concepts.find(({ id }) => id === 'courtyard').footprint;
  assert.equal(courtyard.length, 8, 'The compact option retains its C-shaped notch');
  const courtyardBounds = [[Math.min(...courtyard.map(([x]) => x)), Math.min(...courtyard.map(([, y]) => y))],
    [Math.max(...courtyard.map(([x]) => x)), Math.max(...courtyard.map(([, y]) => y))]];
  assert.ok((courtyardBounds[1][0] - courtyardBounds[0][0]) * (courtyardBounds[1][1] - courtyardBounds[0][1]) - ringArea(courtyard) > 1,
    'The courtyard is visibly distinct from a solid bar');
});
await scenario('Deed 3128 shifted 70 m east', shiftedDeed, {}, (result, input) => {
  verifyFits(result, input);
  assert.equal(result.mode, 'scenario');
  assert.ok(Math.abs(result.area - 5_364) < tolerance);
  assert.ok(Math.abs(result.openSpaceCoverageLimit - 3_754.8) < tolerance);
});
await scenario('2,000 m² concave L', [[20, 0], [65, 0], [65, -55], [39, -55], [39, -30], [20, -30]], {}, verifyFits);
await scenario('1,230 m² concave L', [[-23, 0], [23, 0], [23, -16], [3, -16], [3, -35], [-23, -35]], {}, verifyFits);
await scenario('Original concave crash', notch, {}, verifyFits);
await scenario('Shifted concave crash', notch.map(([x, y]) => [x, y === 6 ? 5 : y]), {}, verifyFits);
await scenario('Former disconnected driveway', brokenDrive, {}, (result, input) => {
  verifyFits(result, input);
  const oldRoute = [[[[27, 0], [33, 0], [33, -50], [27, -50]]]];
  assert.ok(difference(oldRoute, [[brokenDrive]]) > 11.9, 'The old lane crossed the 2 m gap');
  for (const concept of result.concepts) assert.notDeepEqual([[concept.accessLane]], oldRoute);
});

await scenario('Blocked access with no continuous 6 m route', narrowNeck, {}, (result) => {
  assert.equal(result.status, 'no-fit');
  assert.deepEqual(result.concepts, []);
  assert.deepEqual(result.envelope, []);
  assert.equal(result.buildableArea, null, 'A failed concept search does not assert zero allowable ground');
  assert.ok(regionArea(result.setbackRegion) > 0, 'Geometric setback ground survives a failed parking search');
});

const houseInputs = { use: 'house', storeys: 2, floorHeight: 3.3 };
const houseParcel = (width, depth) => [[-width / 2, 0], [width / 2, 0], [width / 2, -depth], [-width / 2, -depth]];
function verifyHouseFits(result, input, expectedDesigns) {
  verifyFits(result, input, expectedDesigns);
  assert.ok(result.buildableArea > 0);
  for (const { footprint } of result.concepts) assert.ok(ringArea(footprint) >= 30, 'House plate reaches 30 m²');
}

await scenario('Rounded diagonal 7 × 30 m house', houseParcel(7, 30).map(roundedDiagonal), houseInputs, verifyHouseFits);

for (const [name, width, depth] of [['Below minimum plate area', 8, 8], ['Below minimum span', 6.6, 24]]) {
  await scenario(name, houseParcel(width, depth), houseInputs, (result) => {
    verifyNoConcept(result, null);
    assert.ok(result.explanation.geometricArea > 0, 'Geometric ground survives the missing fit');
    closeTo(regionArea(result.setbackRegion), result.explanation.geometricArea, 'Retained setback and height area');
  });
}
await scenario('House with no area after setbacks', houseParcel(3, 12), houseInputs, (result) => {
  verifyNoConcept(result, 0);
  assert.deepEqual(result.setbackRegion, []);
  assert.equal(result.explanation.geometricArea, 0);
});

await scenario('Mapped water overlap requires review', wetParcel,
  { use: 'house', storeys: 2, floorHeight: 3.3 }, (result, input) => {
    verifyFits(result, input);
    assert.equal(result.siteReview.mapCoverage, 'complete');
    assert.ok(Math.abs(result.siteReview.waterOverlapArea - 1_795.96) < tolerance);
    assert.ok(Math.abs(regionArea(result.siteReview.waterOverlap) - result.siteReview.waterOverlapArea) < tolerance);
    assert.ok(result.concepts.every(({ checks }) => checks.some(({ id, status }) => id === 'water-overlap' && status === 'review')));
    for (const concept of result.concepts) {
      closeTo(concept.plantedArea, 954.04, 'House planting excludes mapped water');
      assert.equal(concept.checks.find(({ id }) => id === 'plant').status, 'review');
    }
  });

await scenario('Mapped water crosses the Taller Condo footprint, bays, aisle and unpaved ground', wetParcel, {}, (result, input) => {
  const condo = verifyTallerCondo(result, input);
  const water = result.tallerCondo.siteReview.waterOverlap;
  const bayOverlap = condo.parking.map((bay) => overlap([[bay]], water));
  assert.equal(condo.parking.length, 36);
  assert.equal(bayOverlap.filter((size) => size > tolerance).length, 24);
  assert.equal(bayOverlap.filter((size) => 12 - size < tolerance).length, 17);
  closeTo(bayOverlap.reduce((total, size) => total + size, 0), 212.29, 'Bay area on mapped water');
  closeTo(overlap([[condo.footprint]], water), 532.10, 'Footprint area on mapped water');
  closeTo(overlap([[condo.accessLane]], water), 192.42, 'Aisle area on mapped water');
  closeTo(condo.openArea * 0.5, 1_105.02, 'Planting requirement before site verification');
  closeTo(condo.plantedArea, 629.67, 'Planted area excludes mapped water');
  verifyPlantingGeometry(condo, water);
  const checks = Object.fromEntries(condo.checks.map((check) => [check.id, check]));
  for (const id of ['water-overlap', 'parking', 'access', 'plant']) assert.equal(checks[id].status, 'review', id);
  assert.match(checks.parking.value, /12 of 36 modeled bays on dry ground.*212\.29 m²/);
  assert.match(checks.access.value, /192\.42 m².*mapped water/);
  assert.match(checks.plant.value, /629\.67 m² dry.*859\.16 m² mapped water excluded/);
  assert.match(checks['water-overlap'].requirement, /legal boundary/);
  assert.equal(checks['front-court'].label, 'Street-facing façade');
  assert.equal(checks['front-court'].status, 'pass');
});

for (const [name, parcel] of [
  ['Rounded frontage cuts valid Taller Condo planting at the mapped pond', roundedPlantingLot],
  ['Rounded frontage cuts valid Taller Condo planting on dry ground', roundedPlantingLot.map(([x, y]) => [x, y + 20])],
]) {
  await scenario(name, parcel, {}, (result, input) => {
    const condo = verifyTallerCondo(result, input);
    const { road, setbackRegion, siteReview } = result.tallerCondo;
    const water = siteReview.waterOverlap;
    closeTo(condo.floorArea, 5_759.76, 'Clipping preserves the rounded lot fit');
    assert.equal(condo.parking.length, 48);
    const [[roadX, roadY]] = road.near;
    const [nx, ny] = road.inward;
    const frontDepth = Math.min(...condo.footprint.map(([x, y]) => (x - roadX) * nx + (y - roadY) * ny));
    assert.ok(condo.height <= 2 * (input.roadWidth + frontDepth) + 1e-9, 'Raw roof stays within the modeled street plane');
    assert.ok(clippedArea([[condo.footprint]], setbackRegion, clipping.ClipType.ctDifference, 1_000_000) < 1e-6,
      'Raw rounded plate stays inside the reported setback region');
    assert.ok(overlap(condo.paving, [[condo.footprint]]) < 0.005);
    verifyPlantingGeometry(condo, water);
  });
}

await scenario('Nearby water without overlap requires a boundary and setback review',
  [[-40, -57], [-10, -57], [-10, -69.7], [-40, -69.7]], house, (result, input) => {
    verifyFits(result, input);
    assert.equal(result.siteReview.waterOverlapArea, 0);
    assert.equal(result.siteReview.waterNearby, true);
    assert.ok(result.siteReview.waterDistance > 0 && result.siteReview.waterDistance <= 12);
    for (const { checks } of result.concepts) {
      const water = checks.find(({ id }) => id === 'water-overlap');
      assert.equal(water.status, 'review');
      assert.match(water.requirement, /3 m, 6 m or 12 m/);
      assert.ok(!water.sources.some(({ href }) => href.includes('onep-46447')), 'A custom plot does not inherit the filed pond evidence');
      const planning = checks.find(({ id }) => id === 'full-allowance');
      assert.ok(!planning.sources.some(({ href }) => href === '/sources/onep-8980-planning.pdf'), 'Planning letter applies to the filed site');
      assert.ok(water.sources.some(({ label, href }) => /§42/.test(label) && /#page=8$/.test(href)));
    }
  });

await scenario('In-zone plot outside the BMA context extract', [[675, 520], [725, 520], [725, 486], [675, 486]], {}, (result, input) => {
  verifyFits(result, input);
  assert.equal(result.siteReview.mapCoverage, 'outside');
  assert.ok(result.concepts.every(({ checks }) => checks.some(({ id, status }) => id === 'map-coverage' && status === 'review')));
});

await scenario('Plot partly outside the BMA context extract', [[110, -20], [180, -20], [180, -55], [110, -55]], {}, (result, input) => {
  verifyFits(result, input);
  assert.equal(result.siteReview.mapCoverage, 'partial');
});

await scenario('Flag lot retains setback and height limits with no parking fit',
  [[-2.9, 0], [2.9, 0], [2.9, -18], [22, -18], [22, -50], [-30, -50], [-30, -18], [-2.9, -18]], {}, (result) => {
    assert.equal(result.status, 'no-fit');
    assert.deepEqual(result.concepts, []);
    assert.deepEqual(result.envelope, []);
    assert.equal(result.buildableArea, null);
    assert.equal(result.fullAllowance.status, 'unresolved');
    assert.ok(Math.abs(regionArea(result.setbackRegion) - 1_198.46) < tolerance);
    assert.equal(result.frontSetback, 3);
    assert.equal(result.privateSetback, 3);
    assert.ok(result.heightLimit >= 10.8);
    closeTo(result.explanation.geometricArea, 1_198.46, 'Retained outline area');
    assert.equal(result.explanation.rules['private-setback'].status, 'shapes');
    assert.equal(result.explanation.rules.far.status, 'unavailable');
    assert.equal(result.explanation.rules.far.example.used, null);
    assert.match(result.message, /continuous 6 m parking aisle/);
    assert.equal(result.tallerCondo.status, 'no-fit');
    assert.deepEqual(result.tallerCondo.concepts, []);
    assert.ok(result.tallerCondo.explanation.geometricArea > 0);
    assert.match(result.tallerCondo.message, /6 m drive aisle/);
  });

function verifyOutside(result) {
  assert.equal(result.status, 'outside-zone');
  for (const key of ['maxFloorArea', 'profileFloorArea', 'openSpaceCoverageLimit', 'frontSetback', 'privateSetback', 'buildableArea', 'heightLimit']) {
    assert.equal(result[key], null, key);
  }
  assert.deepEqual(result.concepts, []);
  assert.deepEqual(result.envelope, []);
  assert.equal(result.explanation, null);
  assert.equal(result.tallerCondo.status, 'outside-zone');
  assert.deepEqual(result.tallerCondo.envelope, []);
}

await scenario('Wholly outside Yo.7-10', [[300, 300], [340, 300], [340, 260], [300, 260]], {}, verifyOutside);
await scenario('Crosses Yo.7-10 boundary', [[-350, 0], [42, 0], [42, -64], [-350, -64]], {}, verifyOutside);

function verifyCompactStreetFacade(concept, input) {
  const frontage = concept.checks.find(({ id }) => id === 'front-court');
  assert.equal(frontage.label, 'Street-facing façade');
  assert.equal(frontage.status, 'pass');
  assert.match(frontage.source, /bangkok-building-ordinance-2001\.pdf#page=16$/);
  const [[firstX, roadY], [lastX]] = input.parcel;
  for (const ring of [concept.footprint, concept.allowance.region[0][0]]) {
    const frontY = Math.max(...ring.map(([, y]) => y));
    const frontX = ring.filter(([, y]) => Math.abs(y - frontY) < 1e-7).map(([x]) => x);
    const left = Math.max(Math.min(firstX, lastX), Math.min(...frontX));
    const right = Math.min(Math.max(firstX, lastX), Math.max(...frontX));
    const perimeter = ring.reduce((length, [x, y], i) => {
      const [nextX, nextY] = ring[(i + 1) % ring.length];
      return length + Math.hypot(nextX - x, nextY - y);
    }, 0);
    assert.ok(roadY - frontY <= 20 && right - left > perimeter / 8, 'The concept and example each meet the §53 distance and façade length');
  }
}

await scenario('Four-storey cap changes the 3D mass', rectangle, { storeys: 4 }, (result, input) => {
  verifyFits(result, input);
  assert.ok(result.buildableArea < normal.buildableArea);
  assert.equal(result.envelope[0].height, 14.4);
  verifyCompactStreetFacade(result.concepts[0], input);
});

const deepCompactLot = [[-40, 90], [40, 90], [40, -60], [-40, -60]];
for (const mirror of [1, -1]) {
  await scenario(`Four-storey Compact fits roadward on a deep parcel${mirror === -1 ? ' (reflected)' : ''}`,
    deepCompactLot.map(([x, y]) => [mirror * x, y]), { storeys: 4 }, (result, input) => {
      verifyFits(result, input);
      for (const concept of result.concepts) {
        verifyCompactStreetFacade(concept, input);
        verifyPlantingGeometry(concept, result.siteReview.waterOverlap);
        assert.equal(concept.parking.length, 16);
        closeTo(concept.floorArea, 1_999.87, 'The roadward plate retains the study floor area');
        const parking = [concept.accessLane, ...concept.parking].map((ring) => [ring]);
        assert.equal(clippedArea([[concept.footprint]], parking, clipping.ClipType.ctIntersection, 1_000_000), 0,
          'The roadward plate stays clear of the actual aisle and bays');
      }
    });
}

for (const mirror of [1, -1]) {
  const angle = 0.179;
  const parcel = deepCompactLot.map(([x, y]) => [mirror * x * Math.cos(angle) - y * Math.sin(angle),
    mirror * x * Math.sin(angle) + y * Math.cos(angle)]);
  await scenario(`Rotated four-storey Compact has valid planting${mirror === -1 ? ' (reflected)' : ''}`,
    parcel, { storeys: 4 }, (result, input) => {
      verifyFits(result, input);
      assert.equal(result.siteReview.waterOverlapArea, 0);
      for (const concept of result.concepts) {
        assert.equal(concept.parking.length, 16);
        closeTo(concept.floorArea, 1_999.87, 'The rotated roadward plate retains its floor area');
        verifyPlantingGeometry(concept, result.siteReview.waterOverlap);
        const example = concept.explanation.examplePlanting;
        for (const planting of [concept.planting, example]) {
          assert.ok(Math.abs(regionArea(planting) - 11_047.6325) < 0.005, 'Planting matches the independently measured dry area');
          assert.equal(planting.flatMap(([, ...holes]) => holes).length, 1, 'The enclosed building hole is preserved');
        }
        const parking = [...concept.paving, ...[concept.accessLane, ...concept.parking].map((ring) => [ring])];
        for (const [planting, mass] of [[concept.planting, [[concept.footprint]]],
          [example, concept.allowance.region], [concept.allowance.planting, concept.allowance.region]]) {
          assert.ok(clippedArea(planting, [...parking, ...mass], clipping.ClipType.ctIntersection, 1_000_000) < 0.005,
            'Planting excludes the actual parking and building masks');
        }
      }
    });
}

await scenario('15+ bays on a 5.999 m approach', rectangle, { storeys: 4, roadWidth: 5.999 }, (result, input) => {
  verifyFits(result, input);
  assert.ok(result.concepts.every(({ units }) => units < 15));
});
await scenario('15+ bays allowed at 6.00 m', rectangle, { storeys: 4, roadWidth: 6 }, (result, input) => {
  verifyFits(result, input);
  assert.ok(result.concepts.every(({ units }) => units >= 15));
  assert.ok(result.concepts.every(({ checks }) => checks.some(({ id, status }) => id === 'road-continuation' && status === 'review')));
});
await scenario('Filed 15+ bay route retains its documented evidence', filedDeed, { storeys: 4 }, (result, input) => {
  verifyFits(result, input);
  for (const { checks, units } of result.concepts) {
    assert.equal(units, 16);
    const route = checks.find(({ id }) => id === 'road-continuation');
    assert.equal(route.status, 'pass');
    assert.ok(route.sources.some(({ href }) => /bangkok-building-ordinance-2001\.pdf#page=29$/.test(href)));
    assert.ok(route.sources.some(({ href }) => /onep-8980-frontage\.pdf$/.test(href)));
  }
});
await scenario('Edited 6.10 m road requires public-road continuation review', filedDeed, { storeys: 4, roadWidth: 6.1 }, (result, input) => {
  verifyFits(result, input);
  for (const { checks, units } of result.concepts) {
    assert.equal(units, 16);
    assert.equal(checks.find(({ id }) => id === 'road-continuation').status, 'review');
  }
});
await scenario('A 5.90 m road uses fewer than 15 bays', filedDeed, { storeys: 4, roadWidth: 5.9 }, (result, input) => {
  verifyFits(result, input);
  assert.ok(result.concepts.every(({ units, checks }) => units < 15 && !checks.some(({ id }) => id === 'road-continuation')));
});
await scenario('Width-dependent setback', rectangle, { roadWidth: 8 }, (result, input) => {
  verifyFits(result, input);
  assert.equal(result.frontSetback, 2);
});
await scenario('Reversed ring at the same frontage', [rectangle[1], rectangle[0], rectangle[3], rectangle[2]], {}, (result, input) => {
  verifyFits(result, input);
  assert.equal(result.area, normal.area);
  assert.ok(Math.abs(result.buildableArea - normal.buildableArea) < tolerance);
});
await scenario('Unsupported house height', rectangle, { use: 'house', storeys: 2, floorHeight: 4.5 }, (result) => {
  assert.equal(result.status, 'outside-profile');
  assert.equal(result.concepts.length, 0);
  assert.equal(result.envelope.length, 0);
});
await scenario('65-corner plot is accepted', Array.from({ length: 65 }, (_, i) => {
  const angle = i * Math.PI * 2 / 65;
  return [30 * Math.cos(angle), 30 * Math.sin(angle) - 34];
}), {}, (result) => assert.notEqual(result.status, 'outside-zone'));

for (const frontage of [-1, rectangle.length]) {
  await scenario(`Out-of-range frontage index ${frontage}`, rectangle, { frontage }, (result) => {
    assert.deepEqual(result, { error: 'Frontage index is out of range for this plot.' });
  }, 422);
}

function verifyMinimumEdge(result) {
  assert.equal(result.status, 'ready');
  assert.equal(result.area, 400);
  assert.equal(result.frontageLength, 20);
}

await scenario('Nominal 0.20 m edge', [[0, 0], [0.2, 0], [20, 0], [20, -20], [0, -20]], {}, verifyMinimumEdge);
await scenario('Nominal 0.20 m edge shifted 10 m west',
  [[-10, 0], [-9.8, 0], [10, 0], [10, -20], [-10, -20]], {}, verifyMinimumEdge);

const verifyOutlineError = (result) => assert.deepEqual(result, {
  error: 'Draw a plot with distinct corners, no crossing edges and at least 25 m².',
});
await scenario('Shifted 0.199999 m edge', [[-10, 0], [-9.800001, 0], [10, 0], [10, -20], [-10, -20]], {}, verifyOutlineError, 422);
await scenario('Repeated corner', [[0, 0], [0, 0], [20, 0], [20, -20], [0, -20]], {}, verifyOutlineError, 422);
await scenario('Crossing edges', [[-20, 0], [20, -32], [-20, -32], [20, 0]], {}, verifyOutlineError, 422);
await scenario('Out-of-range width', rectangle, { roadWidth: 41 }, (result) => assert.ok(result.error), 422);
await scenario('Missing frontage edge has a specific validation error', rectangle, { frontage: rectangle.length },
  (result) => assert.match(result.error, /frontage/i), 422);
for (const shift of [0, -10]) {
  await scenario(`A 0.20 m edge is accepted after translating ${shift} m`,
    [[0, 0], [0.2, 0], [20, 0], [20, -20], [0, -20]].map(([x, y]) => [x + shift, y]), {}, verifyFits);
}
await scenario('A genuinely short 0.19 m edge is still rejected',
  [[-10, 0], [-9.81, 0], [10, 0], [10, -20], [-10, -20]], {}, (result) => assert.ok(result.error), 422);

function verifyRuleGeometry(result, input) {
  const shape = result.explanation;
  const [x0, y0] = result.road.near[0];
  const [nx, ny] = result.road.inward;
  const depth = ([x, y]) => (x - x0) * nx + (y - y0) * ny;
  const plot = [[input.parcel]];
  closeTo(regionArea(result.setbackRegion), shape.geometricArea, 'Measured outline area');
  assert.equal(shape.selectedHeight, input.floorHeight * input.storeys);
  for (const strip of [shape.streetStrip, shape.privateStrip]) {
    assert.ok(difference(strip, plot) < tolerance, 'A setback strip only shades ground on the plot');
    assert.ok(overlap(strip, result.setbackRegion) < tolerance, 'Cleared strips leave the buildable ground');
  }
  closeTo(Math.max(...shape.streetStrip.flat(2).map(depth)), result.frontSetback, 'Shaded front strip depth');
  for (const [x, y, height] of shape.heightPlane) {
    closeTo(height, 2 * (input.roadWidth + depth([x, y])), 'Height-plane vertex follows the solver slope');
  }
  for (const vertex of shape.heightPlane.slice(0, 2)) {
    closeTo(depth(vertex), depth(result.road.far[0]), 'Plane starts at modeled opposite road edge');
    assert.equal(vertex[2], 0);
  }
  for (const vertex of shape.heightCut) closeTo(vertex[2], shape.selectedHeight, 'Height-plane crossline is at roof height');
}

const filedRules = await scenario('Filed example geometry, governing plate, GFA and rule margins', filedDeed, {}, (result, input) => {
  verifyFits(result, input);
  verifyRuleGeometry(result, input);
  assert.equal(result.mode, 'filed');
  closeTo(result.explanation.geometricArea, 4_514.63, 'Filed setback and height outline');
  closeTo(result.openSpaceCoverageLimit, 3_754.8, 'Open-space footprint cap');
  closeTo(result.concepts[0].allowance.footprintArea, 666.64, 'Default example floor plate');
  closeTo(result.concepts[0].allowance.floorArea, 1_999.92, 'Default example gross floor area');
  assert.deepEqual(result.concepts.map(({ floorArea, storeys }) => [floorArea, storeys]), [[1_860, 3], [1_665, 3]]);
  for (const concept of result.concepts) verifyPlantingGeometry(concept, result.siteReview.waterOverlap);
  const condo = verifyTallerCondo(result, input);
  assert.equal(condo.storeys, 8);
  assert.equal(condo.height, 22.95);
  verifyPlantingGeometry(condo, result.tallerCondo.siteReview.waterOverlap);
  assert.ok(condo.floorArea > 2_000);
  closeTo(condo.plantedArea, 3_624.03, 'Filed planting area stays dry');
  for (const id of ['parking', 'access', 'plant']) assert.equal(condo.checks.find((item) => item.id === id).status, 'pass');
  const streetHeight = condo.explanation.rules['street-height'].concept;
  assert.ok(Math.abs(streetHeight.limit - 22.95) < 1e-9);
  assert.equal(streetHeight.used, 22.95);
  assert.equal(streetHeight.margin, 0);
  assert.ok(Math.abs(streetHeight.limit - 23.15 + 0.2) < 1e-9, 'A 23.15 m highest point at the same edge exceeds the plane');
  const heightCheck = condo.checks.find(({ id }) => id === 'height');
  assert.equal(heightCheck.status, 'pass');
  assert.equal(heightCheck.label, 'Modeled street height plane');
  assert.match(heightCheck.value, /22\.95 m modeled roof deck/);
  assert.match(heightCheck.requirement, /22\.95 m modeled limit.*0 m modeled margin.*Survey and road alignment/);
  for (const concept of [...result.concepts, condo]) {
    const survey = concept.checks.find(({ id }) => id === 'survey');
    assert.equal(survey.status, 'review');
    assert.match(survey.requirement, /actual road level and the highest building points.*§49/);
    assert.ok(survey.sources.some(({ label, href }) => label.includes('§5(7)') && href.endsWith('#page=1')));
    const planning = concept.checks.find(({ id }) => id === 'full-allowance');
    assert.equal(planning.status, 'review');
    assert.match(planning.requirement, /filed two-block condo could proceed with up to 10,000 m² per block/);
    assert.ok(planning.sources.some(({ href }) => href === '/sources/onep-8980-planning.pdf'));
  }
  const specialBuilding = condo.checks.find(({ id }) => id === 'special-building');
  assert.equal(specialBuilding.status, 'review');
  assert.match(specialBuilding.requirement, /more than 15 m from road level to the highest point/);
  assert.ok(specialBuilding.sources.some(({ label, href }) => label.includes('§7') && href.endsWith('#page=7')));
  assert.equal(condo.checks.find(({ id }) => id === 'fire-alarm').status, 'review');
  assert.equal(condo.checks.find(({ id }) => id === 'road-continuation').status, 'pass');
  const bridge = condo.checks.find(({ id }) => id === 'bridge-approach');
  assert.equal(bridge?.status, 'review');
  assert.match(bridge.requirement, /at least 50 m from its end/);
  assert.ok(bridge.sources.some(({ label, href }) => label.includes('§91') && href.endsWith('#page=29')));
  const ordinance = '/sources/bangkok-building-ordinance-2001.pdf';
  const checkFor = (id) => condo.checks.find((check) => check.id === id);
  assert.deepEqual({
    aisle: checkFor('access').source,
    junction: checkFor('junction-clearance').source,
    continuation: checkFor('road-continuation').source,
    layout: condo.explanation.rules.layout.sources.filter(({ label }) => /§52|§53/.test(label)),
    environmental: checkFor('environmental-review').source,
    alarm: checkFor('fire-alarm').source,
    largerUse: checkFor('full-allowance').sources?.find(({ label }) => label.includes('§14(11)'))?.href,
  }, {
    aisle: `${ordinance}#page=28`,
    junction: `${ordinance}#page=29`,
    continuation: `${ordinance}#page=29`,
    layout: [
      { label: 'Bangkok ordinance §52(6)', href: `${ordinance}#page=15` },
      { label: 'Bangkok ordinance §53', href: `${ordinance}#page=16` },
    ],
    environmental: 'https://www.onep.go.th/wp-content/uploads/2024/01/2567-01-05-p240-mnre-announcement.pdf#page=24',
    alarm: 'https://www.baanwan.go.th/www/file/law/file7.41.pdf#page=2',
    largerUse: '/sources/bangkok-plan-2013.pdf#page=27',
  }, 'Filed condo cites the governing PDF pages');
  assert.match(result.tallerCondo.fullAllowance.explanation, /§14\(11\).*over 10,000 m².*at least 30 m.*within 500 m/);
  for (const concept of result.concepts) {
    const explanation = concept.explanation;
    const rules = explanation.rules;
    assert.deepEqual(explanation.governs, ['study-limit']);
    assert.equal(rules['street-setback'].status, 'shapes');
    assert.equal(rules['private-setback'].status, 'shapes');
    assert.equal(rules['street-height'].status, 'headroom');
    assert.equal(rules['study-limit'].status, 'governs');
    assert.equal(rules.far.status, 'headroom');
    assert.equal(rules['open-space'].status, 'headroom');
    closeTo(explanation.footprintLimit, 1_999.99 / 3, 'Governing theoretical plate cap');
    closeTo(rules['open-space'].footprintLimit, 3_754.8, 'Rule budget is the open-space coverage cap');
    for (const [basis, mass, open, planting] of [
      ['example', concept.allowance, explanation.exampleOpenGround, explanation.examplePlanting],
      ['concept', concept, explanation.openGround, concept.planting],
    ]) {
      closeTo(rules.far[basis].limit, 26_820, 'FAR cap in gross floor area');
      closeTo(rules.far[basis].used, mass.floorArea, 'FAR uses the floor area of the chosen basis');
      closeTo(rules.far[basis].margin, 26_820 - mass.floorArea, 'Remaining FAR headroom');
      closeTo(rules['study-limit'][basis].margin, 1_999.99 - mass.floorArea, 'Remaining study headroom');
      const view = explanation.heightViews[basis];
      const [roof, ceiling] = view.clearance;
      closeTo(roof[2], mass.height, 'Height marker starts at the roof');
      closeTo(ceiling[2], rules['street-height'][basis].limit, 'Height marker ends on the plane');
      closeTo(ceiling[2] - roof[2], rules['street-height'][basis].margin, 'Height marker measures the margin');
      closeTo(ceiling[2], 2 * (input.roadWidth - ceiling[1]), 'Height marker follows the geometry at the filed frontage');
      assert.ok(view.plane[2][2] + tolerance >= ceiling[2], 'Shown plane reaches the height marker');
      closeTo(rules['open-space'][basis].limit, 1_609.2, 'Required open ground');
      closeTo(rules['open-space'][basis].used, regionArea(open), 'Highlight matches provided open ground');
      closeTo(rules['open-space'][basis].margin, regionArea(open) - 1_609.2, 'Open ground surplus');
      closeTo(rules.planting[basis].limit, regionArea(open) / 2, 'Planting requirement follows provided open ground');
      closeTo(rules.planting[basis].used, regionArea(planting), 'Highlight matches plantable area');
      closeTo(rules.planting[basis].margin, regionArea(planting) - regionArea(open) / 2, 'Planting surplus');
      assert.ok(difference(planting, open) < tolerance && overlap(planting, concept.paving) < tolerance);
    }
  }
});

await scenario('Compact 14.999 m deck keeps the modeled §55 tier and flags the highest point',
  [[-30, -5], [30, -5], [30, -55], [-30, -55]],
  { roadWidth: 10, storeys: 4, floorHeight: 14.999 / 4 }, (result, input) => {
    verifyFits(result, input);
    assert.equal(result.frontSetback, 1);
    assert.equal(result.profileFloorArea, 1_999.99);
    assert.equal(result.explanation.selectedHeight, 14.999);
    for (const { checks } of result.concepts) {
      const highestPoint = checks.find(({ id }) => id === 'special-building');
      assert.equal(highestPoint.status, 'review');
      assert.match(highestPoint.value, /14\.999 m modeled roof deck/);
    }
    const frontage = result.concepts[0].checks.find(({ id }) => id === 'front');
    assert.equal(frontage.status, 'review');
    assert.match(frontage.requirement, /§55.*2 m.*above 15 m/);
  });

await scenario('Filed 8 m scenario moves both the clearance line and height-plane base', filedDeed, { roadWidth: 8 }, (result, input) => {
  verifyFits(result, input);
  verifyRuleGeometry(result, input);
  assert.equal(result.mode, 'scenario');
  assert.equal(result.frontSetback, 2);
  assert.equal(result.concepts[0].explanation.rules['street-setback'].example.limit, 2);
  assert.ok(regionArea(result.explanation.streetStrip) < regionArea(filedRules.explanation.streetStrip));
  assert.ok(result.explanation.geometricArea > filedRules.explanation.geometricArea);
  for (const { checks } of result.concepts) {
    assert.equal(checks.find(({ id }) => id === 'survey').value, 'Plan-derived parcel, scenario 8 m road');
  }
  const condo = verifyTallerCondo(result, input);
  assert.equal(result.tallerCondo.frontSetback, 2);
  assert.equal(condo.checks.find(({ id }) => id === 'road-continuation').status, 'review');
  assert.notDeepEqual(result.tallerCondo.road.far, filedRules.tallerCondo.road.far);
});

await scenario('Taller Condo below 6 m fits only a layout with fewer than 15 bays', filedDeed, { roadWidth: 5.9 }, (result, input) => {
  const condo = verifyTallerCondo(result, input);
  assert.ok(condo.floorArea > 1_000 && condo.floorArea <= 14 * 120);
  assert.equal(condo.parking.length, 14);
  assert.equal(condo.units, null);
  assert.equal(condo.checks.find(({ id }) => id === 'access').status, 'pass');
  const route = condo.checks.find(({ id }) => id === 'road-continuation');
  assert.equal(route?.status, 'review');
  assert.match(route.value, /Conditional.*5\.9 m/);
  assert.match(route.requirement, /15 or more bays.*at least 6 m.*wider public road/);
});

await scenario('Taller Condo refits a redrawn L without moving the original site data',
  [[20, 0], [65, 0], [65, -55], [39, -55], [39, -30], [20, -30]], {}, (result, input) => {
    const condo = verifyTallerCondo(result, input);
    assert.equal(result.tallerCondo.mode, 'scenario');
    assert.notDeepEqual(condo.footprint, filedRules.tallerCondo.concepts[0].footprint);
    assert.equal(result.concepts.length, 2);
  });

for (const [name, parcel] of [
  ['Taller Condo finds eight storeys on the 21 by 33 m notched parcel', notchedCondoLot],
  ['Taller Condo finds eight storeys on the reflected notched parcel', notchedCondoLot.map(([x, y]) => [-x, y])],
]) {
  await scenario(name, parcel, {}, (result, input) => {
    const condo = verifyFlagLotFrontage(result, input);
    assert.equal(condo.storeys, 8);
    closeTo(condo.height, 22.95, 'Notched parcel reaches the target roof height');
    assert.ok(condo.floorArea >= 1_079.76 - tolerance, 'The search recovers at least the independently verified feasible area');
    assert.ok(condo.parking.length >= 9);
  });
}

const complexEvaluation = scenario('Supported 256-corner parcel recalculates all three alternatives', complexCondoLot, {}, (result, input) => {
  assert.equal(input.parcel.length, 256);
  verifyFits(result, input);
  const condo = verifyFlagLotFrontage(result, input);
  assert.equal(condo.storeys, 8);
});

async function verifyConcurrentRequests() {
  // Give the complex POST a head start before probing the same server.
  await delay(65);
  const start = performance.now();
  const health = fetch(new URL('/api/health', endpoint), { signal: AbortSignal.timeout(10_000) }).then(async (response) => {
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });
  });
  const filed = scenario('Filed evaluation during 256-corner evaluation', filedDeed, {}, (result) => {
    assert.deepEqual(result, filedRules);
  });
  await Promise.all([health, filed]);
  const elapsed = performance.now() - start;
  assert.ok(elapsed < 500, `Health and filed evaluation took ${Math.round(elapsed)} ms during the 256-corner evaluation`);
}

// A local budget measures server scheduling independently of deployment latency.
const localServer = ['127.0.0.1', '[::1]', 'localhost'].includes(endpoint.hostname);
await Promise.all([complexEvaluation, localServer ? verifyConcurrentRequests() : Promise.resolve()]);

for (const [index, parcel] of mirroredCondoLots.entries()) {
  const priorArea = [1_319.79, 2_159.79, 2_519.76, 3_359.76, 3_239.76][index];
  const wetCourt = parcel === wetCourtLot;
  const restored = await scenario(`Taller Condo finds the previously missed layout on flag lot ${index + 1}`, parcel, {}, (result, input) => {
    const condo = verifyFlagLotFrontage(result, input, wetCourt ? 'review' : 'pass');
    assert.ok(condo.floorArea >= priorArea - tolerance, 'The recovered flag-lot fit retains at least its prior gross area');
    if (wetCourt) {
      const water = result.tallerCondo.siteReview.waterOverlap;
      const [left, right] = [Math.min(...condo.footprint.map(([x]) => x)), Math.max(...condo.accessLane.map(([x]) => x))];
      const front = Math.max(...condo.footprint.map(([, y]) => y));
      const court = (from) => rectangleRegion(from, front, right, front + 12);
      const laneLeft = Math.min(...condo.accessLane.map(([x]) => x));
      const dryLeft = furthestClearBoundary(laneLeft, left, (from) => overlap(court(from), water) < 1e-7);
      assert.equal(condo.storeys, 8);
      assert.equal(condo.parking.length, 30);
      closeTo(condo.floorArea, 3_599.76, 'Keep the modeled layout available for review');
      closeTo(overlap(court(left), water), 22.422316, 'Mapped water inside the counted full-depth court');
      closeTo(right - dryLeft, 13.246848, 'The full-depth dry court connected to the lane');
      const check = condo.checks.find(({ id }) => id === 'front-court');
      assert.match(check.value, /22\.42 m² of the court/);
      assert.match(check.requirement, /20\.465 m.*surveyed water boundary/);
      for (const id of ['access', 'parking']) assert.equal(condo.checks.find((check) => check.id === id).status, 'pass');
    }
  });
  const mirrored = parcel.map(([x, y]) => [-x, y]);
  await scenario(`Taller Condo retains the height, size and parking on mirrored flag lot ${index + 1}`, mirrored, {}, (result, input) => {
    const condo = verifyFlagLotFrontage(result, input);
    const expected = restored.tallerCondo.concepts[0];
    assert.equal(condo.storeys, expected.storeys);
    assert.equal(condo.parking.length, expected.parking.length);
    closeTo(condo.floorArea, expected.floorArea, 'Mirroring preserves gross floor area');
    if (wetCourt) {
      assert.ok(result.tallerCondo.siteReview.waterOverlapArea > 150, 'Water elsewhere on the reflected parcel does not affect the court');
      assert.match(condo.checks.find(({ id }) => id === 'front-court').value, /12 m deep · 42\.61 m long/);
    }
  });
}

await scenario('Dry translation preserves the 41.276 m connected front court', wetCourtLot.map(([x, y]) => [x, y + 25]), {}, (result, input) => {
  const condo = verifyFlagLotFrontage(result, input);
  assert.equal(result.tallerCondo.siteReview.waterOverlapArea, 0);
  closeTo(condo.floorArea, 3_599.76, 'Dry translation keeps the same floor area');
  assert.match(condo.checks.find(({ id }) => id === 'front-court').value, /12 m deep · 41\.276 m long/);
});

await scenario('Mapped water interrupts the road-to-court approach', wetApproachLot, {}, (result, input) => {
  const condo = verifyFlagLotFrontage(result, input, 'review');
  const water = result.tallerCondo.siteReview.waterOverlap;
  const courtStart = Math.max(...condo.footprint.map(([, y]) => y)) + 12;
  const approach = rectangleRegion(-23, courtStart, -17, -34);
  closeTo(overlap(approach, water), 41.143808, 'Water before the court starts');
  closeTo(overlap([[condo.accessLane]], water), 111.194228, 'Water along the entire parking aisle');
  closeTo(overlap(rectangleRegion(-23, -72, -17, -71), water), 6, 'Mapped water covers the full six-metre approach');
  const court = condo.checks.find(({ id }) => id === 'front-court');
  assert.match(court.value, /205\.07 m² of the court and 41\.14 m² of the road-to-court approach/);
  assert.match(court.requirement, /16\.963 m.*surveyed water boundary/);
  assert.equal(condo.checks.find(({ id }) => id === 'access').status, 'review');
});

await scenario('East-shifted court and approach remain dry on a partly wet plot', wetApproachLot.map(([x, y]) => [x + 40, y]), {}, (result, input) => {
  const condo = verifyFlagLotFrontage(result, input);
  const { waterOverlapArea, waterOverlap } = result.tallerCondo.siteReview;
  closeTo(waterOverlapArea, 118.53736, 'The shifted plot still has mapped water');
  assert.equal(overlap([[condo.accessLane]], waterOverlap), 0);
  assert.equal(condo.checks.find(({ id }) => id === 'access').status, 'pass');
  assert.match(condo.checks.find(({ id }) => id === 'front-court').value, /12 m deep · 24\.839 m long/);
});

await scenario('Four-storey Compact leaves modeled courts on mapped water for review', wetApproachLot, { storeys: 4 }, (result, input) => {
  verifyFits(result, input);
  assert.ok(result.siteReview.waterOverlapArea > 0);
  for (const { checks } of result.concepts) {
    const court = checks.find(({ id }) => id === 'front-court');
    assert.equal(court.label, 'Connected front court');
    assert.equal(court.status, 'review');
    assert.match(court.value, /Mapped water overlaps .* of the court/);
    assert.ok(court.sources.some(({ label }) => label === 'Mapped water, BMA basemap'));
  }
});

for (const sign of [1, -1]) {
  await scenario(`Delayed parking row on a 15.8 m frontage${sign === -1 ? ' (reflected)' : ''}`,
    delayedParkingLot.map(([x, y]) => [sign * x, y]), {}, (result, input) => {
      const condo = verifyFlagLotFrontage(result, input);
      assert.equal(condo.storeys, 8);
      assert.equal(condo.height, 22.95);
      assert.ok(condo.floorArea >= 1_007.68 - tolerance, 'The fitted plate retains at least the area of the delayed-row witness');
      const deepestBay = Math.min(...condo.parking.flat().map(([, y]) => y));
      const aisleEnd = Math.min(...condo.accessLane.map(([, y]) => y));
      assert.ok(deepestBay - aisleEnd >= 2 - tolerance, 'The continuous aisle includes the two-metre tail');
    });
}

await scenario('A shorter parcel seats a parking row beyond the street-facing plate', shortParkingLot, {}, (result, input) => {
  const condo = verifyFlagLotFrontage(result, input);
  assert.equal(condo.storeys, 8);
  assert.ok(condo.floorArea >= 1_007.68 - tolerance);
  const rowStarts = new Map();
  for (const bay of condo.parking) {
    const x = Math.min(...bay.map(([x]) => x));
    const depth = Math.min(...bay.map(([, y]) => -y));
    rowStarts.set(x, Math.min(rowStarts.get(x) ?? Infinity, depth));
  }
  assert.ok(Math.max(...rowStarts.values()) >= 24.4 - tolerance);
});

await scenario('Taller Condo mass clears the raw aisle on a 28 by 30 m plot',
  [[-14, 0], [14, 0], [14, -30], [-14, -30]], {}, (result, input) => {
    const condo = verifyFlagLotFrontage(result, input);
    const commonSpan = (axis) => {
      const plate = condo.footprint.map((point) => point[axis]);
      const aisle = condo.accessLane.map((point) => point[axis]);
      return Math.max(0, Math.min(Math.max(...plate), Math.max(...aisle)) - Math.max(Math.min(...plate), Math.min(...aisle)));
    };
    assert.ok(commonSpan(0) * commonSpan(1) < 1e-9, 'The raw plate and aisle must have zero overlap before clipping');
  });

await scenario('A driveway 5 m from a mapped junction needs survey review',
  filedDeed.map(([x, y]) => [x + 40, y]), {}, (result, input) => {
    verifyFits(result, input);
    const condo = verifyTallerCondo(result, input);
    const junction = condo.checks.find(({ id }) => id === 'junction-clearance');
    assert.equal(junction.status, 'review');
    assert.match(junction.requirement, /at least 20 m.*start of the curb curve or corner/);
    assert.ok(junction.sources.some(({ label, href }) => label.includes('§89') && href.endsWith('#page=29')));
    assert.equal(condo.checks.find(({ id }) => id === 'access').status, 'pass');
    assert.equal(condo.checks.find(({ id }) => id === 'bridge-approach')?.status, 'review');
    assert.equal(condo.checks.find(({ id }) => id === 'road-continuation').status, 'review');
    const opening = condo.accessLane.slice(0, -2);
    const entranceX = (opening[0][0] + opening.at(-1)[0]) / 2;
    const mappedDistance = Math.hypot(entranceX - 59.042, 3.55);
    assert.ok(mappedDistance > 4.8 && mappedDistance < 5.2);
    assert.match(junction.value, /^About 5 m to the nearest mapped junction$/);
  });

await scenario('Filed four-storey examples keep their checked court footprints and GFA cap', filedDeed, { storeys: 4 }, (result, input) => {
  verifyFits(result, input);
  verifyRuleGeometry(result, input);
  assert.equal(result.explanation.selectedHeight, 14.4);
  assert.deepEqual(result.concepts[0].explanation.governs, ['study-limit']);
  assert.equal(result.profileFloorArea, 1_999.99);
  for (const concept of result.concepts) {
    const court = concept.checks.find(({ id }) => id === 'front-court');
    assert.equal(court.label, 'Connected front court');
    assert.equal(court.status, 'pass');
    assert.deepEqual(concept.allowance.region, [[concept.footprint]], 'The example keeps the actual court-qualified plate');
    closeTo(concept.allowance.floorArea, 1_999.87, 'The checked four-storey gross floor area');
  }
});

await scenario('Street setback and the height plane can both shape the outline', filedDeed, { storeys: 4, floorHeight: 4.5 }, (result, input) => {
  verifyFits(result, input);
  verifyRuleGeometry(result, input);
  const rules = result.concepts[0].explanation.rules;
  assert.equal(rules['street-setback'].status, 'shapes');
  assert.equal(rules['street-height'].status, 'shapes');
  assert.deepEqual(result.concepts[0].explanation.governs, ['study-limit']);
});

await scenario('Three storeys below 8 m cite the national street-setback trigger', filedDeed,
  { floorHeight: 2.6, scale: 0.6 }, (result, input) => {
    verifyFits(result, input);
    assert.equal(result.frontSetback, 3);
    for (const { checks, explanation } of result.concepts) {
      assert.ok(explanation.rules['street-setback'].sources.some(({ label, href }) => /§41/.test(label) && /#page=8$/.test(href)));
      const scope = checks.find(({ id }) => id === 'scope');
      assert.match(scope.source, /bangkok-building-ordinance-2001\.pdf#page=6$/);
      assert.ok(scope.sources.some(({ href }) => /#page=7$/.test(href)));
    }
  });
for (const floorHeight of [3.75, 3.76]) {
  await scenario(`All-around street-setback citation at ${floorHeight * 4} m roof`, filedDeed,
    { storeys: 4, roadWidth: 10, floorHeight }, (result, input) => {
      verifyFits(result, input);
      assert.equal(result.frontSetback, floorHeight === 3.75 ? 1 : 2);
      for (const { explanation } of result.concepts) {
        assert.ok(explanation.rules['street-setback'].sources.some(({ label, href }) => /§55/.test(label) && /#page=16$/.test(href)));
      }
    });
}
for (const floorHeight of [3.7, 3.8]) {
  await scenario(`Study threshold at ${floorHeight * 4} m keeps full allowance unresolved`, filedDeed,
    { storeys: 4, floorHeight }, (result, input) => {
      verifyFits(result, input);
      assert.equal(result.profileFloorArea, floorHeight === 3.7 ? 1_999.99 : 1_000);
      assert.equal(result.maxFloorArea, 26_820);
      assert.match(result.fullAllowance.explanation, /classification|class/i);
    });
}

await scenario('Two footprint caps can govern together', [[-9.5, 0], [9.5, 0], [9.5, -12.01], [-9.5, -12.01]],
  { use: 'house', storeys: 2, floorHeight: 3.3 }, (result, input) => {
    verifyFits(result, input);
    for (const concept of result.concepts) {
      const explanation = concept.explanation;
      assert.deepEqual(explanation.governs, ['layout', 'study-limit']);
      assert.equal(explanation.rules.layout.status, 'governs');
      assert.equal(explanation.rules['study-limit'].status, 'governs');
      assert.equal(explanation.rules['private-setback'].status, 'shapes');
      closeTo(explanation.footprintLimit, 150, 'Both ceilings are at the same floor plate');
    }
  });

const auditedCourtFlag = [[-3, -4], [3, -4], [3, -26], [30, -26], [30, -70], [-30, -70], [-30, -26], [-3, -26]];
const courtFlag = await scenario('Audited 6 m-neck flag fits a connected court', auditedCourtFlag, {}, (result, input) => {
  const condo = verifyFlagLotFrontage(result, input);
  assert.ok(condo.floorArea >= 1_008 - tolerance, 'The fit reaches the audited hand-laid plate area');
  assert.equal(condo.checks.find(({ id }) => id === 'front-court').label, 'Connected front court');
});
await scenario('Reflected 6 m-neck flag retains its court fit', auditedCourtFlag.map(([x, y]) => [-x, y]), {}, (result, input) => {
  const condo = verifyFlagLotFrontage(result, input);
  const [expected] = courtFlag.tallerCondo.concepts;
  assert.equal(condo.storeys, expected.storeys);
  assert.equal(condo.parking.length, expected.parking.length);
  closeTo(condo.floorArea, expected.floorArea, 'The reflection preserves court fit and gross area');
});

const rearCourtParcel = [
  [-3, 0], [3, 0], [3, -3], [8, -3], [8, -17.4], [3, -17.4], [3, -32], [6, -32], [6, -44], [18, -44],
  [18, -58], [-18, -58], [-18, -44], [-6, -44], [-6, -32], [-3, -32], [-3, -17.4], [-8, -17.4], [-8, -3], [-3, -3],
];
await scenario('The 14 m parcel fits with its connected court',
  [[-7, 20], [7, 20], [7, -40], [-7, -40]], {}, (result, input) => {
    const condo = verifyFlagLotFrontage(result, input);
    assert.equal(condo.storeys, 8);
    assert.equal(condo.checks.find(({ id }) => id === 'front-court').label, 'Connected front court');
    assert.ok(condo.floorArea > 1_000);
  });

const rearCourtAngle = 0.179;
const rotatedRearCourtParcel = rearCourtParcel.map(([x, y]) => [
  x * Math.cos(rearCourtAngle) - y * Math.sin(rearCourtAngle), x * Math.sin(rearCourtAngle) + y * Math.cos(rearCourtAngle),
]);
for (const [name, parcel, verify] of [
  ['An aisle continues past the front parking pocket to a rear court', rearCourtParcel, verifyFlagLotFrontage],
  ['A rotated rear court retains its continuous aisle connection', rotatedRearCourtParcel, verifyTallerCondo],
]) {
  await scenario(name, parcel, {}, (result, input) => {
    const condo = verify(result, input);
    assert.equal(condo.storeys, 8);
    assert.equal(condo.height, 22.95);
    assert.equal(condo.checks.find(({ id }) => id === 'front-court').label, 'Connected front court');
    assert.ok(condo.floorArea >= 1_056 - tolerance);
    const { near: [[x0, y0]], inward: [nx, ny] } = result.tallerCondo.road;
    const depth = ([x, y]) => (x - x0) * nx + (y - y0) * ny;
    const deepestBay = Math.max(...condo.parking.flat().map(depth));
    const aisleEnd = Math.max(...condo.accessLane.map(depth));
    const courtStart = Math.min(...condo.footprint.map(depth)) - 12;
    assert.ok(deepestBay <= 17.4 + 1e-7 && aisleEnd > 32);
    assert.ok(Math.abs(aisleEnd - courtStart) < 1e-7, 'The continuous aisle ends at the 12 m court edge');
    assert.ok(difference([[condo.accessLane]], [[input.parcel]]) < 0.005, 'Extended aisle stays inside the parcel');
    assert.ok(difference([[condo.accessLane]], condo.paving) < 0.005, 'The extension is included in the paving budget');
  });
}

await scenario('Mapped water in a rear court and its extended approach requires review',
  rearCourtParcel.map(([x, y]) => [x - 20, y - 44]), {}, (result, input) => {
    const condo = verifyFlagLotFrontage(result, input, 'review');
    const aisleEnd = input.parcel[0][1] - Math.min(...condo.accessLane.map(([, y]) => y));
    assert.ok(aisleEnd > 32, 'The aisle extends beyond the parking pocket');
    const court = condo.checks.find(({ id }) => id === 'front-court');
    assert.match(court.value, /Mapped water overlaps .* of the court and .* of the road-to-court approach/);
  });

function verifyCompactRearCourt(result, input, courtStatus = 'pass') {
  verifyFits(result, input);
  const garden = result.concepts.find(({ id }) => id === 'garden');
  assert.ok(garden.floorArea >= 519.84 - tolerance, 'Garden Bar meets the independently fitted four-storey witness');
  const { near: [[ax, ay], [bx, by]], inward: [nx, ny] } = result.road;
  const x0 = (ax + bx) / 2;
  const y0 = (ay + by) / 2;
  const depth = ([x, y]) => (x - x0) * nx + (y - y0) * ny;
  const across = ([x, y]) => -(x - x0) * ny + (y - y0) * nx;
  const point = (x, y) => [x0 - ny * x + nx * y, y0 + nx * x + ny * y];
  for (const concept of result.concepts) {
    const check = concept.checks.find(({ id }) => id === 'front-court');
    assert.equal(check.label, 'Connected front court');
    assert.equal(check.status, courtStatus);
    const plate = concept.footprint;
    const lane = [[concept.accessLane]];
    const bays = concept.parking.map((bay) => [bay]);
    const aisleEnd = Math.max(...concept.accessLane.map(depth));
    const bayEnd = Math.max(...concept.parking.flat().map(depth));
    const front = Math.min(...plate.map(depth));
    const courtStart = front - 12;
    assert.ok(aisleEnd > 32 && bayEnd <= 17.4 + 1e-7 && aisleEnd - bayEnd >= 2 - 1e-7);
    assert.ok(Math.abs(aisleEnd - courtStart) < 1e-7, 'Aisle reaches the actual court edge');
    assert.ok(difference(lane, concept.paving) < 0.005, 'Extension counts as paved area');
    assert.ok(difference(bays, [[input.parcel]]) < 0.005 && overlap([[plate]], [...bays, ...lane]) < 0.005);
    const left = Math.max(-6, Math.min(...plate.map(across)));
    const right = Math.min(6, Math.max(...plate.map(across)));
    const perimeter = plate.reduce((length, [x, y], index) => {
      const [nextX, nextY] = plate[(index + 1) % plate.length];
      return length + Math.hypot(nextX - x, nextY - y);
    }, 0);
    assert.ok(left <= -3 + 1e-7 && right >= 3 - 1e-7 && right - left >= perimeter / 6 - 1e-7);
    const court = [[[point(left, courtStart), point(right, courtStart), point(right, front), point(left, front)]]];
    assert.ok(difference(court, [[input.parcel]]) < 0.005 && overlap(court, bays) < 0.005);
    verifyPlantingGeometry(concept, result.siteReview.waterOverlap);
    if (courtStatus === 'review') {
      assert.match(check.value, /Mapped water overlaps .*road-to-court approach/);
      assert.equal(concept.checks.find(({ id }) => id === 'access').status, 'review');
    } else {
      assert.ok(concept.plantedArea >= concept.openArea / 2 - tolerance, 'Dry planting covers the minimum after paving the extension');
    }
  }
}

const reflectedRearCourtRotation = 0.181;
const reflectedRotatedRearCourt = rearCourtParcel.map(([x, y]) => [
  -x * Math.cos(reflectedRearCourtRotation) - y * Math.sin(reflectedRearCourtRotation),
  -x * Math.sin(reflectedRearCourtRotation) + y * Math.cos(reflectedRearCourtRotation),
]);
for (const [name, parcel] of [
  ['Four-storey Compact extends the aisle to its rear court', rearCourtParcel],
  ['Reflected Compact retains the rear court connection', rearCourtParcel.map(([x, y]) => [-x, y])],
  ['Raw rotated Compact retains the rear court connection', rotatedRearCourtParcel],
  ['Raw reflected rotation keeps valid Compact rear-court planting', reflectedRotatedRearCourt],
]) {
  await scenario(name, parcel, { storeys: 4 }, verifyCompactRearCourt);
}
await scenario('Compact rear-court approach on mapped water remains in review',
  rearCourtParcel.map(([x, y]) => [x - 20, y - 44]), { storeys: 4 },
  (result, input) => verifyCompactRearCourt(result, input, 'review'));

const pinchedCourtParcel = rearCourtParcel.map(([x, y]) =>
  [Math.abs(x) === 3 && (y === -17.4 || y === -32) ? Math.sign(x) * 2.9 : x, y]);
await scenario('A neck narrower than the aisle blocks the rear court', pinchedCourtParcel, {}, (result) => {
  assert.equal(result.tallerCondo.status, 'no-fit');
  assert.equal(result.tallerCondo.concepts.length, 0);
});

await scenario('Three-storey Compact is exempt from the rear court on the 5.8 m-neck parcel', pinchedCourtParcel, {}, (result, input) => {
  verifyFits(result, input);
  assert.equal(result.siteReview.waterOverlapArea, 0);
});

for (const mirror of [1, -1]) {
  await scenario(`Four-storey Compact rejects a disconnected rear court${mirror === -1 ? ' (reflected)' : ''}`,
    pinchedCourtParcel.map(([x, y]) => [mirror * x, y]), { storeys: 4 }, (result) => {
      assert.equal(result.siteReview.waterOverlapArea, 0);
      verifyNoConcept(result, null);
      assert.match(result.message, /street-facing façade or (?:a )?connected front court/);
      assert.equal(result.tallerCondo.status, 'no-fit');
    });
}

const offsetRearCourtParcel = [
  [0, 0], ...Array.from({ length: 9 }, (_, index) => [5 + index / 4, 0]), [25, 0],
  [25, -17.4], [20, -17.4], [20, -32], [23, -32], [23, -44], [35, -44], [35, -58],
  [-1, -58], [-1, -44], [11, -44], [11, -32], [14, -32], [14, -17.4], [13, -17.4],
  [13, -20], [3, -20], [3, -17.4], [0, -17.4],
];
for (const mirror of [1, -1]) {
  await scenario(`Split frontage retains the only aisle to the rear court${mirror === -1 ? ' (reflected)' : ''}`,
    offsetRearCourtParcel.map(([x, y]) => [mirror * x, y]), {}, (result, input) => {
      const condo = verifyFlagLotFrontage(result, input);
      closeTo(result.tallerCondo.frontageLength, 25, 'The split frontage spans the whole road edge');
      assert.equal(condo.storeys, 8);
      assert.ok(condo.floorArea >= 1_056 - tolerance);
      assert.equal(condo.checks.find(({ id }) => id === 'front-court').label, 'Connected front court');
      const aisleX = condo.accessLane.map(([x]) => mirror * x);
      assert.ok(Math.abs(Math.min(...aisleX) - 14) < 1e-7 && Math.abs(Math.max(...aisleX) - 20) < 1e-7);
      const deepestBay = Math.max(...condo.parking.flat().map(([, y]) => -y));
      const aisleEnd = Math.max(...condo.accessLane.map(([, y]) => -y));
      const courtStart = Math.min(...condo.footprint.map(([, y]) => -y)) - 12;
      assert.ok(deepestBay <= 17.4 + 1e-7 && aisleEnd > 32);
      assert.ok(Math.abs(aisleEnd - courtStart) < 1e-7, 'The selected aisle reaches the court edge');
      verifyPlantingGeometry(condo, result.tallerCondo.siteReview.waterOverlap);
    });
}

for (const [name, mirror, radians] of [
  ['Direct rotation of the split frontage preserves valid planting', 1, 0.179],
  ['Reflected 0.179 rad split frontage has simple planting rings', -1, 0.179],
  ['Nearby reflected rotation preserves valid planting', -1, 0.181],
]) {
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  const rotated = offsetRearCourtParcel.map(([x, y]) => [mirror * x * cosine - y * sine, mirror * x * sine + y * cosine]);
  await scenario(name, rotated, {}, (result, input) => {
    const condo = verifyTallerCondo(result, input);
    const { waterOverlap, waterOverlapArea } = result.tallerCondo.siteReview;
    assert.equal(waterOverlapArea, 0);
    assert.equal(condo.storeys, 8);
    assert.equal(condo.parking.length, 12);
    closeTo(condo.floorArea, 1_439.76, 'The same rear-court plate fits after rotation');
    verifyPlantingGeometry(condo, waterOverlap);
    assert.deepEqual(condo.explanation.examplePlanting, condo.planting);
    if (mirror === -1 && radians === 0.179) {
      assert.ok(Math.abs(condo.plantedArea - 662.5916) < 0.005, 'Planting matches the independently measured dry area');
      const holes = condo.planting.flatMap(([, ...cutouts]) => cutouts);
      assert.equal(holes.length, 1, 'The building remains an interior hole in the plantable ground');
      assert.ok(difference([[condo.footprint]], [[holes[0]]]) < 0.005);
    }
  });
}
