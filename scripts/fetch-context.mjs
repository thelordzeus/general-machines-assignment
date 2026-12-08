import { writeFile, mkdir } from 'node:fs/promises';
import proj4 from 'proj4';

const root = 'https://cpudgiapp.bangkok.go.th/arcgis/rest/services';
const basemap = `${root}/Basemap_Service/CPUD_Basemap_2568/MapServer`;
const zones = `${root}/GI_Platform/BMAGI_Planing/MapServer/1`;
const origin = [100.592300, 13.791692];
const frontageBearing = 3.55 * Math.PI / 180;
const projection = proj4('EPSG:4326', '+proj=utm +zone=47 +datum=WGS84 +units=m +no_defs');
const [originEasting, originNorthing] = projection.forward(origin);

function local(position) {
  const [easting, northing] = projection.forward(position);
  const dx = easting - originEasting;
  const dy = northing - originNorthing;
  return [
    dx * Math.cos(frontageBearing) + dy * Math.sin(frontageBearing),
    dy * Math.cos(frontageBearing) - dx * Math.sin(frontageBearing),
  ].map((value) => Math.round(value * 1000) / 1000);
}

function polygons(geometry) {
  if (geometry?.type === 'Polygon') return [geometry.coordinates.map((ring) => ring.map(local))];
  if (geometry?.type === 'MultiPolygon') return geometry.coordinates.map((polygon) => polygon.map((ring) => ring.map(local)));
  return [];
}

function lines(geometry) {
  if (geometry?.type === 'LineString') return [geometry.coordinates.map(local)];
  if (geometry?.type === 'MultiLineString') return geometry.coordinates.map((line) => line.map(local));
  return [];
}

const extent = [100.59085, 13.79002, 100.59375, 13.79294];
const [west, south, east, north] = extent;
const area = {
  where: '1=1',
  geometry: extent.join(','),
  geometryType: 'esriGeometryEnvelope',
  inSR: 4326,
  spatialRel: 'esriSpatialRelIntersects',
};

async function readLayer(name, layer, query, outFields = 'OBJECTID') {
  const parameters = new URLSearchParams({ ...query, outFields, outSR: 4326, f: 'geojson' });
  const response = await fetch(`${layer}/query?${parameters}`, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`BMA ${name} request returned HTTP ${response.status}`);
  const data = await response.json();
  if (!Array.isArray(data.features) || data.exceededTransferLimit || data.properties?.exceededTransferLimit) {
    throw new Error(`Incomplete BMA ${name} extract`);
  }
  return data.features;
}

const [buildings, roadAreas, roadLines, roadEdges, water, zone] = await Promise.all([
  readLayer('building', `${basemap}/5`, area, 'OBJECTID,BL_HEIGHT'),
  readLayer('roadareas', `${basemap}/9`, area),
  readLayer('centerlines', `${basemap}/7`, area),
  readLayer('edges', `${basemap}/8`, area),
  readLayer('water', `${basemap}/11`, area),
  readLayer('zoning', zones, { objectIds: 337 }, 'OBJECTID,LUP_SUBZON'),
]);

const subjectIds = new Set([3564928, 3564929]);
const data = {
  buildings: buildings.map(({ properties, geometry }) => {
    const id = properties.OBJECTID;
    const recordedHeight = Number(properties.BL_HEIGHT);
    const height = recordedHeight > 0 ? recordedHeight : null;
    const subject = subjectIds.has(id);
    return { id, shape: polygons(geometry), height, ...(subject ? { subject } : {}) };
  }).filter((building) => building.shape.length > 0),
  roadAreas: roadAreas.flatMap((feature) => polygons(feature.geometry)),
  roadLines: roadLines.flatMap((feature) => lines(feature.geometry)),
  roadEdges: roadEdges.flatMap((feature) => lines(feature.geometry)),
  water: water.flatMap((feature) => polygons(feature.geometry)),
  zone: zone.flatMap((feature) => polygons(feature.geometry)),
  coverage: [[west, south], [east, south], [east, north], [west, north]].map(local),
};

if (!data.zone.length || !data.buildings.length || !data.roadAreas.length) {
  throw new Error('The BMA extract is missing the zone, buildings, or roads');
}
await mkdir(new URL('../data/', import.meta.url), { recursive: true });
await writeFile(new URL('../data/site-context.json', import.meta.url), `${JSON.stringify(data)}\n`);
console.log(`Saved ${data.buildings.length} footprints and ${data.roadAreas.length} road polygons.`);
