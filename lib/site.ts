import type { Ring, Scenario } from './types';

const bma = 'https://cpudgiapp.bangkok.go.th/arcgis/rest/services';
const bangkokPlan = '/sources/bangkok-plan-2013.pdf';
const bangkokOrdinance = '/sources/bangkok-building-ordinance-2001.pdf';
export const sources = {
  area: '/sources/onep-8980-land-office.pdf',
  road: '/sources/onep-8980-frontage.pdf',
  zoning: '/sources/onep-8980-planning.pdf',
  plan: '/sources/onep-8980-site-plan.pdf',
  filing: 'https://eia.onep.go.th/eia/detail?id=8980',
  condoMonitoring: '/sources/onep-46447-chapter-1-pp5-8.pdf',
  fullCondoMonitoring: 'https://eia.onep.go.th/services/web//doc/download-monitor?id=46447',
  roadInventory: `${bma}/ROAD/ROAD_BMA/FeatureServer/1/query?objectIds=9082&outFields=ROAD_NAME%2CROAD_WIDTH%2CSURFACE_WIDTH&returnGeometry=false&f=pjson`,
  zoneGeometry: '/sources/bma-map#zoning',
  basemap: '/sources/bma-map',
  originalBmaBasemap: `${bma}/Basemap_Service/CPUD_Basemap_2568/MapServer?f=pjson`,
  originalBmaZone: `${bma}/GI_Platform/BMAGI_Planing/MapServer/1/query?objectIds=337&outFields=OBJECTID%2CLUP_SUBZON&outSR=4326&f=geojson`,
  planningLaw: `${bangkokPlan}#page=27`,
  planningRatios: `${bangkokPlan}#page=29`,
  buildingLaw: `${bangkokOrdinance}#page=14`,
  heightDatumLaw: `${bangkokOrdinance}#page=1`,
  streetSetbackLaw: `${bangkokOrdinance}#page=15`,
  openSpaceLaw: `${bangkokOrdinance}#page=15`,
  sideLaw: `${bangkokOrdinance}#page=16`,
  classificationLaw: `${bangkokOrdinance}#page=6`,
  highRiseLaw: `${bangkokOrdinance}#page=7`,
  buildingPermitLaw: `${bangkokOrdinance}#page=7`,
  frontCourtLaw: `${bangkokOrdinance}#page=16`,
  fireStairsLaw: `${bangkokOrdinance}#page=14`,
  fireSystemsLaw: `${bangkokOrdinance}#page=26`,
  nationalFireLaw: 'https://www.baanwan.go.th/www/file/law/file7.41.pdf#page=2',
  eiaApplicability: 'https://www.onep.go.th/wp-content/uploads/2024/01/2567-01-05-p240-mnre-announcement.pdf#page=24',
  parkingLaw: `${bangkokOrdinance}#page=27`,
  parkingCountLaw: `${bangkokOrdinance}#page=28`,
  parkingAisleLaw: `${bangkokOrdinance}#page=28`,
  accessLaw: `${bangkokOrdinance}#page=29`,
  nationalLaw: 'https://infocenter.oic.go.th/upload/cms/1792382006_7336.pdf',
  nationalStreetLaw: 'https://infocenter.oic.go.th/upload/cms/1792382006_7336.pdf#page=8',
  nationalOpenSpaceLaw: 'https://infocenter.oic.go.th/upload/cms/1792382006_7336.pdf#page=6',
  blockSpacingLaw: 'https://infocenter.oic.go.th/upload/cms/1792382006_7336.pdf#page=9',
  waterLaw: 'https://infocenter.oic.go.th/upload/cms/1792382006_7336.pdf#page=8',
};

export const site = {
  title: 3128,
  landNumber: 4853,
  surveyNumber: 291,
  zone: 'Yo.7-10',
  deedArea: 5364,
  filedFrontage: 83.87,
  frontageWidth: 6,
};

// Measured from the filed drawing in local plan coordinates. East is right and
// north is up. Orienting the plan to BMA map features does not set survey corners.
const outline: Ring = [
  [-41.935, 0], [41.935, 0], [39.95, -19.93], [38.96, -33.2],
  [37.8, -47.31], [36.62, -63], [27.5, -63.58], [10.8, -64.35],
  [-5.9, -64.08], [-10.4, -63.47], [-45.9, -62.85],
];

// Keep the dimensioned frontage fixed and calibrate the scanned depth to the deed area.
const tracedArea = Math.abs(outline.reduce((sum, [x, y], i) => {
  const [nextX, nextY] = outline[(i + 1) % outline.length];
  return sum + x * nextY - nextX * y;
}, 0)) / 2;

export const filedParcel: Ring = outline.map(([x, y]) => [x, y * site.deedArea / tracedArea]);

export function isFiledParcel(parcel: Ring) {
  return parcel.length === filedParcel.length &&
    parcel.every(([x, y], index) => x === filedParcel[index][0] && y === filedParcel[index][1]);
}

export const initialScenario: Scenario = {
  parcel: filedParcel,
  frontage: 0,
  roadWidth: site.frontageWidth,
  use: 'apartments',
  storeys: 3,
  floorHeight: 3.6,
  scale: 1,
};
