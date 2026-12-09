import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import clipping from 'clipper-lib';

const baseUrl = process.argv[2] ?? 'http://127.0.0.1:3000';
const endpoint = new URL('/api/evaluate', baseUrl);
const common = { frontage: 0, roadWidth: 6, use: 'apartments', storeys: 3, floorHeight: 3.6, scale: 1 };
const rectangle = [[-42, 0], [42, 0], [42, -64], [-42, -64]];
const splitFrontage = [...Array.from({ length: 22 }, (_, i) => [-42 + i * 4, 0]), [42, -64], [-42, -64]];
const bentFrontage = [[-42, 0], [-38, 0], [-4, -8], [42, -8], [42, -64], [-42, -64]];
const angle = 12.7 * Math.PI / 180;
const roundedDiagonal = ([x, y]) => [x * Math.cos(angle) - (y + 32) * Math.sin(angle),
  x * Math.sin(angle) + (y + 32) * Math.cos(angle) - 32].map((value) => Math.round(value * 100) / 100);
const diagonal = rectangle.map(roundedDiagonal);
const splitDiagonal = splitFrontage.map(roundedDiagonal);
const diagonalBend = [[-42, 0], [-38, 0], [-34, -0.12], [42, -2.4], [42, -64], [-42, -64]].map(roundedDiagonal);
const narrowEntrance = [[-4, 0], [4, 0], [4, -10], [42, -10], [42, -58], [-42, -58], [-42, -10], [-4, -10]];
const offsetEntrance = [[-4, 0], [4, 0], [4, -3], [3.5, -3], [3.5, -11], [42, -11], [42, -60],
  [-42, -60], [-42, -11], [-2.5, -11], [-2.5, -3], [-4, -3]];
const asymmetricParking = [[-10, 0], [-4, 0], [-4, -2], [25, -2], [25, -34], [-4, -34],
  [-4, -10], [-10, -10], [-10, -5.5], [-15, -5.5], [-15, -2], [-10, -2]];
// Deed 3128 shifted 70 m east in the app's local grid.
const shiftedDeed = [[28.065, 0], [111.935, 0], [109.95, -20.24616036], [108.96, -33.72666955],
  [107.8, -48.06050411], [106.62, -63.99940306], [97.5, -64.58860391], [80.8, -65.37081884],
  [64.1, -65.09653568], [59.6, -64.47685892], [24.1, -63.84702353]];
const filedDeed = [[-41.935, 0], [41.935, 0], [39.95, -20.246160363926865], [38.96, -33.72666954753497],
  [37.8, -48.06050410523733], [36.62, -63.999403057069365], [27.5, -64.58860391061063], [10.8, -65.3708188368637],
  [-5.9, -65.09653568090484], [-10.4, -64.47685892114592], [-45.9, -63.84702352598111]];
const notch = [[-42, 6], [42, 6], [42, 1], [25, 1], [25, -1], [42, -1], [42, -64], [-42, -64]];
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

function clippedArea(subject, clip, operation) {
  function paths(region) {
    return region.flatMap((polygon) => polygon.map((ring, i) => {
      const path = ring.map(([x, y]) => ({ X: Math.round(x * precision), Y: Math.round(y * precision) }));
      return clipping.Clipper.Orientation(path) === (i === 0) ? path : path.reverse();
    }));
  }
  const engine = new clipping.Clipper();
  engine.AddPaths(paths(subject), clipping.PolyType.ptSubject, true);
  engine.AddPaths(paths(clip), clipping.PolyType.ptClip, true);
  const result = [];
  engine.Execute(operation, result, clipping.PolyFillType.pftNonZero, clipping.PolyFillType.pftNonZero);
  return Math.abs(result.reduce((sum, path) => sum + clipping.Clipper.Area(path), 0)) / precision ** 2;
}

const difference = (a, b) => clippedArea(a, b, clipping.ClipType.ctDifference);
const overlap = (a, b) => clippedArea(a, b, clipping.ClipType.ctIntersection);
const closeTo = (value, expected, message) => assert.ok(Math.abs(value - expected) < tolerance, `${message}: ${value} vs ${expected}`);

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
    assert.ok(regionArea(mass.planting) >= mass.openArea * 0.5 - tolerance);
    assert.ok(overlap(mass.planting, [...mass.region, ...concept.paving]) < tolerance);
    assert.ok(Math.abs(result.area - mass.footprintArea - mass.openArea) < tolerance);
    assert.ok(concept.checks.some(({ id, status }) => id === 'survey' && status === 'review'));
    assert.ok(concept.checks.every(({ status }) => status !== 'fail'));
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

await scenario('Asymmetric parking with a 1+2 split', asymmetricParking, {},
  (result, input) => verifyAsymmetricParking(result, input, 1));
await scenario('Mirrored asymmetric parking with a 2+1 split', asymmetricParking.map(([x, y]) => [-x, y]), {},
  (result, input) => verifyAsymmetricParking(result, input, 2));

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
  verifyNoConcept(result, null);
});

const houseInputs = { use: 'house', storeys: 2, floorHeight: 3.3 };
const houseParcel = (width, depth) => [[-width / 2, 0], [width / 2, 0], [width / 2, -depth], [-width / 2, -depth]];
function verifyHouseFits(result, input, expectedDesigns) {
  verifyFits(result, input, expectedDesigns);
  assert.ok(result.buildableArea > 0);
  for (const { footprint } of result.concepts) assert.ok(ringArea(footprint) >= 30, 'House plate reaches 30 m²');
}

for (const [width, depth, expectedDesigns] of [[7, 30], [9, 12], [9, 9, ['garden']], [12, 8]]) {
  await scenario(`${width} × ${depth} m house`, houseParcel(width, depth), houseInputs,
    (result, input) => verifyHouseFits(result, input, expectedDesigns));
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

await scenario('Mapped water overlap requires review', [[-52, -65], [3, -65], [3, -115], [-52, -115]],
  { use: 'house', storeys: 2, floorHeight: 3.3 }, (result, input) => {
    verifyFits(result, input);
    assert.equal(result.siteReview.mapCoverage, 'complete');
    assert.ok(Math.abs(result.siteReview.waterOverlapArea - 1_795.96) < tolerance);
    assert.ok(Math.abs(regionArea(result.siteReview.waterOverlap) - result.siteReview.waterOverlapArea) < tolerance);
    assert.ok(result.concepts.every(({ checks }) => checks.some(({ id, status }) => id === 'water-overlap' && status === 'review')));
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
    verifyNoConcept(result, null);
    assert.ok(Math.abs(regionArea(result.setbackRegion) - 1_198.46) < tolerance);
    assert.equal(result.frontSetback, 3);
    assert.equal(result.privateSetback, 3);
    assert.ok(result.heightLimit >= 10.8);
    closeTo(result.explanation.geometricArea, 1_198.46, 'Retained outline area');
    assert.equal(result.explanation.rules['private-setback'].status, 'shapes');
    assert.equal(result.explanation.rules.far.status, 'unavailable');
    assert.equal(result.explanation.rules.far.example.used, null);
    assert.match(result.message, /continuous 6 m parking aisle/);
  });

function verifyOutside(result) {
  assert.equal(result.status, 'outside-zone');
  for (const key of ['maxFloorArea', 'profileFloorArea', 'openSpaceCoverageLimit', 'frontSetback', 'privateSetback', 'buildableArea', 'heightLimit']) {
    assert.equal(result[key], null, key);
  }
  assert.deepEqual(result.concepts, []);
  assert.deepEqual(result.envelope, []);
  assert.equal(result.explanation, null);
}

await scenario('Wholly outside Yo.7-10', [[300, 300], [340, 300], [340, 260], [300, 260]], {}, verifyOutside);
await scenario('Crosses Yo.7-10 boundary', [[-350, 0], [42, 0], [42, -64], [-350, -64]], {}, verifyOutside);

await scenario('Four-storey cap changes the 3D mass', rectangle, { storeys: 4 }, (result, input) => {
  verifyFits(result, input);
  assert.ok(result.buildableArea < normal.buildableArea);
  assert.equal(result.envelope[0].height, 14.4);
});
await scenario('15+ bays on a 5.999 m approach', rectangle, { storeys: 4, roadWidth: 5.999 }, (result, input) => {
  verifyFits(result, input);
  assert.ok(result.concepts.every(({ units }) => units < 15));
});
await scenario('15+ bays allowed at 6.00 m', rectangle, { storeys: 4, roadWidth: 6 }, (result, input) => {
  verifyFits(result, input);
  assert.ok(result.concepts.every(({ units }) => units >= 15));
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

await scenario('Filed 8 m scenario moves both the clearance line and height-plane base', filedDeed, { roadWidth: 8 }, (result, input) => {
  verifyFits(result, input);
  verifyRuleGeometry(result, input);
  assert.equal(result.mode, 'scenario');
  assert.equal(result.frontSetback, 2);
  assert.equal(result.concepts[0].explanation.rules['street-setback'].example.limit, 2);
  assert.ok(regionArea(result.explanation.streetStrip) < regionArea(filedRules.explanation.streetStrip));
  assert.ok(result.explanation.geometricArea > filedRules.explanation.geometricArea);
});

await scenario('Filed four-storey example keeps GFA cap as roof rises', filedDeed, { storeys: 4 }, (result, input) => {
  verifyFits(result, input);
  verifyRuleGeometry(result, input);
  assert.equal(result.explanation.selectedHeight, 14.4);
  assert.deepEqual(result.concepts[0].explanation.governs, ['study-limit']);
  closeTo(result.concepts[0].allowance.footprintArea, 499.98, 'Four-storey floor plate');
  closeTo(result.concepts[0].allowance.floorArea, 1_999.93, 'Four-storey gross floor area');
});

await scenario('Street setback and the height plane can both shape the outline', filedDeed, { storeys: 4, floorHeight: 4.5 }, (result, input) => {
  verifyFits(result, input);
  verifyRuleGeometry(result, input);
  const rules = result.concepts[0].explanation.rules;
  assert.equal(rules['street-setback'].status, 'shapes');
  assert.equal(rules['street-height'].status, 'shapes');
  assert.deepEqual(result.concepts[0].explanation.governs, ['study-limit']);
});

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
