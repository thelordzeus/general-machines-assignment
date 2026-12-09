export const condoTarget = { storeys: 8, roofHeight: 22.95, minimumStoreys: 5 };
export const extraLargeFloorArea = 10_000;
export const highRiseHeight = 23;
export const largeBuildingParkingAreaPerBay = 120;

interface BlockArea {
  name: string;
  storeys: number;
  roofHeight: number;
  roadToHighestPoint?: number;
  grossArea: number;
  farArea: number;
}

export function largeBuildingAreaThreshold(roofDeckHeight: number) {
  return roofDeckHeight >= 15 ? 1_000 : 2_000;
}

export function classifyBlock(roofDeckHeight: number, grossArea: number, roadToHighestPoint?: number) {
  return {
    large: grossArea > largeBuildingAreaThreshold(roofDeckHeight),
    extraLarge: grossArea >= extraLargeFloorArea,
    highRise: roofDeckHeight >= highRiseHeight,
    specialByHeight: roadToHighestPoint === undefined ? null : roadToHighestPoint > 15,
  };
}

export function allAroundClearance(roadToHighestPoint: number, smallHouse: boolean) {
  return roadToHighestPoint > 15 ? 2 : smallHouse ? 0 : 1;
}

export function classifyScheme(blocks: BlockArea[], plotArea: number) {
  const grossArea = blocks.reduce((sum, block) => sum + block.grossArea, 0);
  const farArea = blocks.reduce((sum, block) => sum + block.farArea, 0);
  return { grossArea, farArea, far: farArea / plotArea, blocks: blocks.map((block) => ({
    ...block, classification: classifyBlock(block.roofHeight, block.grossArea, block.roadToHighestPoint),
  })) };
}

// Ministerial Regulation 55 §48(1), when both facing walls have openings.
export function openingFacadeSpacing(firstHeight: number, secondHeight: number) {
  if (Math.max(firstHeight, secondHeight) >= highRiseHeight) return null;
  return 4 + Number(firstHeight > 9) + Number(secondHeight > 9);
}

export function parkingBayMinimum(large: boolean, grossArea: number, qualifyingUnits: number) {
  return Math.max(qualifyingUnits, large ? Math.ceil(grossArea / largeBuildingParkingAreaPerBay) : 0);
}

// ONEP monitoring report 46447, chapter 1, PDF pp. 5–8. The report gives the
// same gross and FAR-counted areas for these blocks. It includes parking levels.
export const filedCondoBlocks: BlockArea[] = [
  { name: 'Block A', storeys: 8, roofHeight: 22.95, grossArea: 9_125.88, farArea: 9_125.88 },
  { name: 'Block B', storeys: 8, roofHeight: 22.95, grossArea: 9_886.68, farArea: 9_886.68 },
];
