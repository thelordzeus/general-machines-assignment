import assert from 'node:assert/strict';
import { test } from 'node:test';
import siteContext from '../data/site-context.json' with { type: 'json' };
import { withFiledBuildingHeights } from '../lib/map-display.ts';
import neighborhood from '../public/maps/soi-62-neighborhood.json' with { type: 'json' };

test('Both display extracts supplement only the two filed subject heights', () => {
  for (const extract of [siteContext, neighborhood]) {
    const display = withFiledBuildingHeights(extract);
    const changed = display.buildings.filter((building, index) => {
      const original = extract.buildings[index];
      return building.height !== original.height || building.storeys !== original.storeys;
    }).map(({ id, height, storeys }) => ({ id, height, storeys })).sort((a, b) => a.id - b.id);

    assert.deepEqual(changed, [
      { id: 3564928, height: 22.95, storeys: 8 },
      { id: 3564929, height: 22.95, storeys: 8 },
    ]);
    assert.deepEqual(changed.map(({ id }) => extract.buildings.find((building) => building.id === id).height), [null, null]);
    assert.strictEqual(display.coverage, extract.coverage);
    assert.strictEqual(display.roadAreas, extract.roadAreas);
  }
});

test('A recorded height and an unrelated footprint retain their BMA values', () => {
  const subject = siteContext.buildings.find(({ id }) => id === 3564928);
  assert.ok(subject);
  const recorded = { ...subject, height: 23, storeys: 9 };
  const unrelated = { ...subject, id: 3564930 };
  const display = withFiledBuildingHeights({ ...siteContext, buildings: [recorded, unrelated] });
  assert.deepEqual(display.buildings, [recorded, unrelated]);
});
