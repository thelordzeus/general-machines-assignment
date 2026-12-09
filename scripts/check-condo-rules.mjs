import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyBlock, classifyScheme, filedCondoBlocks, openingFacadeSpacing, parkingBayMinimum } from '../lib/condo-rules.ts';
import { mappedRoadJunctions } from '../lib/road-context.ts';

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
  assert.equal(classifyBlock(15, 1_200).specialByHeight, false);
  assert.equal(classifyBlock(15.001, 1_200).specialByHeight, true);
  assert.equal(classifyBlock(22.999, 9_999.99).highRise, false);
  assert.equal(classifyBlock(23, 9_999.99).highRise, true);
  assert.equal(classifyBlock(22.95, 9_999.99).extraLarge, false);
  assert.equal(classifyBlock(22.95, 10_000).extraLarge, true);
});

test('the filed 19,012.56 m² is summed for FAR and classified separately by block', () => {
  const scheme = classifyScheme(filedCondoBlocks, 5_364);
  assert.equal(scheme.grossArea.toFixed(2), '19012.56');
  assert.equal(scheme.farArea.toFixed(2), '19012.56');
  assert.ok(Math.abs(scheme.far - 19_012.56 / 5_364) < 1e-12);
  assert.deepEqual(scheme.blocks.map(({ grossArea, storeys, roofHeight }) => [grossArea, storeys, roofHeight]),
    [[9_125.88, 8, 22.95], [9_886.68, 8, 22.95]]);
  for (const { classification } of scheme.blocks) {
    assert.deepEqual(classification, { large: true, extraLarge: false, highRise: false, specialByHeight: true });
  }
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

test('mapped junctions distinguish branching streets from bends and split centreline segments', () => {
  const west = [[-15, 0], [0, 0]];
  const east = [[0, 0], [7, 0], [12, 4]];
  const south = [[0, -10], [0, 0]];
  assert.deepEqual(mappedRoadJunctions([west, east, [...east].reverse()]), []);
  assert.deepEqual(mappedRoadJunctions([west, east, south, [[30, 30], [31, 30]]]), [[0, 0]]);
  assert.deepEqual(mappedRoadJunctions([south]), []);
});
