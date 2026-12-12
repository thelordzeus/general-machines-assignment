import assert from 'node:assert/strict';
import { test } from 'node:test';
import { subtract, subtractPlanting } from '../lib/clipping.ts';
import { condoFrontage } from '../lib/condo-frontage.ts';
import { allAroundClearance, classifyBlock, classifyScheme, filedCondoBlocks, openingFacadeSpacing, parkingBayMinimum } from '../lib/condo-rules.ts';
import { areaOf, bounds, insertParcelCorner, isSimpleParcel, maxParcelCorners, rectangle, ringRegion } from '../lib/geometry.ts';
import { mappedRoadJunctions } from '../lib/road-context.ts';
import { initialScenario } from '../lib/site.ts';

test('repeated midpoint inserts stop at the last valid filed plot', () => {
  for (const [corner, splits] of [[8, 6], [9, 4]]) {
    let plot = { ...initialScenario, vertex: corner - 1 };
    for (let i = 0; i < splits; i++) {
      plot = insertParcelCorner(plot.parcel, plot.frontage, plot.vertex);
      assert.ok(plot && isSimpleParcel(plot.parcel), `Corner ${corner}, split ${i + 1}`);
    }
    const before = structuredClone(plot);
    assert.equal(insertParcelCorner(plot.parcel, plot.frontage, plot.vertex), null);
    assert.deepEqual(plot, before);
  }
});

test('a 0.40 m edge can split into two valid 0.20 m edges, including at shifted coordinates', () => {
  const exact = rectangle(512, 0, 512.4, 80);
  const split = insertParcelCorner(exact, 1, 0);
  assert.ok(split && isSimpleParcel(split.parcel));
  assert.deepEqual(split.parcel[split.vertex], [512.2, 80]);
  assert.equal(split.frontage, 2);
  const short = rectangle(512, 0, 512.399999, 80);
  assert.ok(isSimpleParcel(short));
  assert.equal(insertParcelCorner(short, 1, 0), null);
});

test('insertion checks the edge after a protected frontage, the closing edge and the corner limit', () => {
  const parcel = rectangle(0, 0, 100, 0.3);
  assert.equal(insertParcelCorner(parcel, 0, 0), null);
  assert.equal(insertParcelCorner(parcel, 0, 3), null);
  const split = insertParcelCorner(parcel, 3, 3);
  assert.ok(split && isSimpleParcel(split.parcel));
  assert.equal(split.frontage, 4);
  assert.deepEqual(split.parcel[split.vertex], [50, 0.3]);

  const full = Array.from({ length: maxParcelCorners }, (_, i) => {
    const angle = 2 * Math.PI * i / maxParcelCorners;
    return [100 * Math.cos(angle), 100 * Math.sin(angle)];
  });
  assert.ok(isSimpleParcel(full));
  assert.equal(insertParcelCorner(full, 0, 1), null);
});

test('planting reclips a cutout that shares a positive-length edge with the shell', () => {
  const ground = ringRegion([[50.0436, -51.9195], [23.3368, 95.6838], [-55.385, 81.4402], [-28.6782, -66.1632]]);
  const occupied = ringRegion([[-47.6578160582081, 38.73361032181228], [-55.38499685079691, 81.4401751216021],
    [-41.75368267574868, 39.801884164105665]]);
  const result = subtractPlanting(ground, occupied);
  assert.equal(result.length, 1);
  assert.equal(result[0].length, 1, 'The cutout joins the shell as a notch');
  assert.ok(Math.abs(areaOf(result) - 11_869.80371218) < 0.005, 'The occupied area remains excluded');
});

test('planting preserves a point-touching hole and a small disjoint component', () => {
  const ground = [[rectangle(0, 0, 20, 20)], [rectangle(30, 30, 30.001, 30.002)]];
  const occupied = ringRegion([[5, 0], [6, 1], [5, 2], [4, 1]]);
  const result = subtractPlanting(ground, occupied);
  assert.deepEqual(result, subtract(ground, occupied), 'Valid coarse clipping retains its precision');
  assert.equal(result.length, 2);
  assert.equal(result.flatMap(([, ...holes]) => holes).length, 1);
  assert.ok(Math.abs(Math.min(...result.map((polygon) => areaOf([polygon]))) - 0.000002) < 1e-10);
});

test('large-building status uses the strict area and inclusive height thresholds', () => {
  for (const [height, gfa, large] of [
    [14.999, 2_000, false],
    [14.999, 2_000.01, true],
    [14.999, 1_200, false],
    [15, 1_000, false],
    [15, 1_000.01, true],
    [15, 2_000, true],
  ]) {
    assert.equal(classifyBlock(height, gfa).large, large, `${height} m, ${gfa} m²`);
  }
  assert.equal(classifyBlock(22.999, 9_999.99).highRise, false);
  assert.equal(classifyBlock(23, 9_999.99).highRise, true);
  assert.equal(classifyBlock(22.95, 9_999.99).extraLarge, false);
  assert.equal(classifyBlock(22.95, 10_000).extraLarge, true);
});

test('special-building height is measured from the road to the highest point', () => {
  assert.deepEqual(classifyBlock(14.999, 1_000.01, 15.001), {
    large: false, extraLarge: false, highRise: false, specialByHeight: true,
  });
  assert.equal(classifyBlock(14.999, 1_000.01, 15).specialByHeight, false);
  assert.equal(classifyBlock(14.999, 1_000.01, 14.999).specialByHeight, false);
  assert.equal(classifyBlock(14.999, 1_000.01).specialByHeight, null);
  assert.deepEqual([14.999, 15, 15.001].map((height) => allAroundClearance(height, false)), [1, 1, 2]);
  assert.equal(allAroundClearance(15, true), 0);
  assert.equal(allAroundClearance(15.001, true), 2);
  assert.deepEqual(classifyBlock(22.95, 5_999.76, 23.15), {
    large: true, extraLarge: false, highRise: false, specialByHeight: true,
  });
  assert.deepEqual(classifyBlock(23, 1_000, 23.15), {
    large: false, extraLarge: false, highRise: true, specialByHeight: true,
  });
});

test('the filed 19,012.56 m² is summed for FAR and classified separately by block', () => {
  const scheme = classifyScheme(filedCondoBlocks, 5_364);
  assert.equal(scheme.grossArea.toFixed(2), '19012.56');
  assert.equal(scheme.farArea.toFixed(2), '19012.56');
  assert.ok(Math.abs(scheme.far - 19_012.56 / 5_364) < 1e-12);
  assert.deepEqual(scheme.blocks.map(({ grossArea, storeys, roofHeight }) => [grossArea, storeys, roofHeight]),
    [[9_125.88, 8, 22.95], [9_886.68, 8, 22.95]]);
  for (const { classification } of scheme.blocks) {
    assert.deepEqual(classification, { large: true, extraLarge: false, highRise: false, specialByHeight: null });
  }
  const withSurvey = classifyScheme([{ ...filedCondoBlocks[0], roadToHighestPoint: 23.15 }], 5_364);
  assert.equal(withSurvey.blocks[0].classification.specialByHeight, true);
  assert.equal(withSurvey.blocks[0].classification.highRise, false);
  const withAnAreaExclusion = classifyScheme([{ ...filedCondoBlocks[0], farArea: 8_000 }], 5_364);
  assert.equal(withAnAreaExclusion.far, 8_000 / 5_364);
  assert.equal(withAnAreaExclusion.blocks[0].grossArea, 9_125.88);
});

test('parking rounds up and applies the greater of the large-building and dwelling counts', () => {
  assert.equal(parkingBayMinimum(true, 6_000, 0), 50);
  assert.equal(parkingBayMinimum(true, 6_000.01, 0), 51);
  assert.equal(parkingBayMinimum(true, 5_999.76, 56), 56);
  assert.equal(parkingBayMinimum(false, 1_500, 12), 12);
});

test('spacing for two facing façades uses the height of each block', () => {
  assert.equal(openingFacadeSpacing(9, 9), 4);
  assert.equal(openingFacadeSpacing(22.95, 9), 5);
  assert.equal(openingFacadeSpacing(9, 22.95), 5);
  assert.equal(openingFacadeSpacing(22.95, 22.95), 6);
  assert.equal(openingFacadeSpacing(23, 9), null);
});

const courtPlot = ringRegion(rectangle(0, 0, 80, 80));
const courtStreet = [[0, 0], [80, 0]];

test('an indented Compact plate uses its real perimeter and connected side wall', () => {
  const streetWing = [[20, 10], [30, 10], [30, 15], [24, 15], [24, 29], [30, 29], [30, 34], [20, 34]];
  const lane = rectangle(22, 0, 28, 9);
  assert.equal(condoFrontage(streetWing, courtPlot, lane, [], courtStreet), null,
    'The 10 m façade equals one eighth of the actual 80 m perimeter');

  const rearWing = [[20, 21], [30, 21], [30, 25], [24, 25], [24, 47], [30, 47], [30, 51], [20, 51]];
  const blockedLeft = bounds(rectangle(8, 21, 13, 23.4));
  assert.equal(condoFrontage(rearWing, courtPlot, lane, [blockedLeft], courtStreet), null,
    'The right wall ends after 4 m at the notch and the rest is disconnected');
  const leftEnd = bounds(rectangle(8, 29, 13, 31.4));
  const blockedRight = bounds(rectangle(30, 21, 35, 23.4));
  assert.deepEqual(condoFrontage(rearWing, courtPlot, lane, [leftEnd, blockedRight], courtStreet),
    { kind: 'court', depth: 12, length: 18, minimum: 92 / 6 });
});

test('§52(6) counts only the usable side length connected to the front court', () => {
  const plate = rectangle(20, 21, 30, 51);
  const lane = rectangle(15, 0, 21, 10);
  const endOfSide = rectangle(8, 29, 13, 31.4);
  const blockedRight = rectangle(30, 21, 35, 23.4);
  const bays = [endOfSide, blockedRight].map(bounds);
  const expected = { kind: 'court', depth: 12, length: 18, minimum: 80 / 6 };
  assert.deepEqual(condoFrontage(plate, courtPlot, lane, bays, courtStreet), expected);

  const reflect = (ring) => ring.map(([x, y]) => [80 - x, y]);
  assert.deepEqual(condoFrontage(reflect(plate), courtPlot, reflect(lane),
    [endOfSide, blockedRight].map((bay) => bounds(reflect(bay))), courtStreet), expected);

  assert.equal(condoFrontage(plate, courtPlot, lane, [...bays, bounds(rectangle(8, 21, 13, 23.4))], courtStreet), null,
    'Space beyond an obstruction along the side is disconnected');
  assert.equal(condoFrontage(plate, courtPlot, lane, [...bays, bounds(rectangle(8, 18.6, 13, 21))], courtStreet), null,
    'A bay across the corner interrupts the wrap around the façade');
  const exactSideEnd = 21 + expected.minimum - 10;
  assert.equal(condoFrontage(plate, courtPlot, lane, [bounds(rectangle(8, exactSideEnd, 13, 26)), ...bays], courtStreet)?.kind, 'court');
  assert.equal(condoFrontage(plate, courtPlot, lane, [bounds(rectangle(8, exactSideEnd - 0.0005, 13, 26)), ...bays], courtStreet), null);
});

test('§52(6) requires an open 6 m connection and accepts full-width boundary contact', () => {
  const plate = rectangle(12, 21, 24, 45);
  const fits = (lane, bays = []) => condoFrontage(plate, courtPlot, lane, bays.map(bounds), courtStreet);
  const exact = rectangle(13, 0, 19, 9);
  const expected = { kind: 'court', depth: 12, length: 12, minimum: 12 };
  assert.deepEqual(fits(exact), expected);
  assert.deepEqual(fits(rectangle(13, 0, 19, 9.0005)), expected);
  assert.equal(fits(rectangle(13, 0, 19, 8.9995)), null, 'A half-millimetre gap still disconnects the lane');
  assert.equal(fits(rectangle(13, 0, 18.9995, 10)), null, 'A 5.9995 m lane is short of 6 m');
  assert.equal(fits(rectangle(13, 0.0005, 19, 10)), null, 'The lane needs to reach the public frontage');
  assert.equal(fits([[13, 0], [19, 0], [19, 3], [18.9995, 3], [18.9995, 4], [19, 4], [19, 9], [13, 9]]), null,
    'The bounding box of a pinched lane is insufficient');
  assert.equal(fits(exact, [rectangle(18.9995, 4, 23.9995, 6.4)]), null, 'A bay can narrow the connection before the court');
  assert.deepEqual(fits(exact, [rectangle(24, 12, 29, 14.4)]), expected, 'A bay can share a court boundary');
  assert.equal(fits(rectangle(13, 0, 19, 10), [rectangle(6, 21, 11, 23.4),
    rectangle(23.99875, 12, 28.99875, 14.4), rectangle(23.99875, 14.4, 28.99875, 16.8)]), null,
  'Two sub-tolerance individual bay intrusions leave insufficient clear façade length when no side connects');
});

test('§52(6) connects across clear frontage beside the plate and excludes parking intrusions from its length', () => {
  const lane = rectangle(11.9995, 0, 17.9995, 10);
  const plate = rectangle(12, 21, 26, 45);
  const bays = [rectangle(25.999, 12, 30.999, 14.4), rectangle(25.999, 14.4, 30.999, 16.8)].map(bounds);
  const court = condoFrontage(plate, courtPlot, lane, bays, courtStreet);
  assert.equal(court?.kind, 'court');
  assert.ok(Math.abs(court.length - 13.999) < 1e-9, 'Count the clear length of façade, excluding both the bays and the extension beyond the plate');
  const blockedApproach = bounds(rectangle(6.9999, 6, 11.9999, 8.4));
  assert.equal(condoFrontage(plate, courtPlot, lane, [...bays, blockedApproach], courtStreet), null,
    'The sliver beside the plate still has to be clear to connect all 6 m of the aisle');
});

test('§52(6) screens counted side space, its corner and the road-to-court approach', () => {
  const plate = rectangle(20, 21, 30, 51);
  const lane = rectangle(14, 0, 20, 51);
  const bays = [rectangle(8, 29, 13, 31.4), rectangle(30, 21, 35, 23.4)].map(bounds);
  const assess = (...water) => condoFrontage(plate, courtPlot, lane, bays, courtStreet, water.map((ring) => [ring]));
  const side = rectangle(9, 22, 12, 25);
  const corner = rectangle(9, 10, 12, 12);
  const sharedFrontAndSide = rectangle(15, 11, 17, 13);
  const approach = rectangle(17, 4, 19, 7);
  const beyondCourtAndSide = rectangle(16, 32, 18, 34);
  const afterSideObstruction = rectangle(10, 32, 12, 34);
  const boundaryContact = rectangle(27, 4, 29, 9);
  const dry = assess(beyondCourtAndSide, afterSideObstruction, boundaryContact);
  assert.deepEqual(dry, { kind: 'court', depth: 12, length: 18, minimum: 80 / 6 });
  assert.deepEqual(assess(side, corner, sharedFrontAndSide)?.water, { courtArea: 19, approachArea: 0 });
  assert.deepEqual(assess(approach, beyondCourtAndSide)?.water, { courtArea: 0, approachArea: 6 });
});

test('mapped junctions distinguish branching streets from bends and split centreline segments', () => {
  const west = [[-15, 0], [0, 0]];
  const east = [[0, 0], [7, 0], [12, 4]];
  const south = [[0, -10], [0, 0]];
  assert.deepEqual(mappedRoadJunctions([west, east, [...east].reverse()]), []);
  assert.deepEqual(mappedRoadJunctions([west, east, south, [[30, 30], [31, 30]]]), [[0, 0]]);
  assert.deepEqual(mappedRoadJunctions([south]), []);
});
