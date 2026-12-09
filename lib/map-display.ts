import type { MapContext } from './types';

const subjectFootprints = new Set([3564928, 3564929]);

export const filedSubjectBuildings = {
  height: 22.95,
  storeys: 8,
  source: 'https://eia.onep.go.th/services/web//doc/download-eia-method?id=8980#page=103',
};

export function withFiledBuildingHeights(context: MapContext): MapContext {
  return {
    ...context,
    buildings: context.buildings.map((building) => building.height === null && subjectFootprints.has(building.id)
      ? { ...building, height: filedSubjectBuildings.height, storeys: filedSubjectBuildings.storeys }
      : building),
  };
}
