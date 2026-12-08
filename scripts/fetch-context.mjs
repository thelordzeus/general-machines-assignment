import { writeFile, mkdir } from 'node:fs/promises';
import clipping from 'clipper-lib';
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

const neighborhood = process.argv.includes('--neighborhood');
const extent = neighborhood
  ? [100.58820, 13.78810, 100.59645, 13.79518]
  : [100.59085, 13.79002, 100.59375, 13.79294];
const [west, south, east, north] = extent;
const coverage = [[west, south], [east, south], [east, north], [west, north]].map(local);
const area = {
  where: '1=1',
  geometry: extent.join(','),
  geometryType: 'esriGeometryEnvelope',
  inSR: 4326,
  spatialRel: 'esriSpatialRelIntersects',
};

// Some intersecting ArcGIS features span the city. Trim their display geometry to this window.
const grid = 1000;
const intPath = (ring) => ring.map(([X, Y]) => ({ X: Math.round(X * grid), Y: Math.round(Y * grid) }));
const metrePath = (path) => path.map(({ X, Y }) => [X / grid, Y / grid]);

function clipToCoverage(paths, closed) {
  const engine = new clipping.Clipper();
  if (!engine.AddPaths(paths, clipping.PolyType.ptSubject, closed)) return [];
  engine.AddPath(intPath(coverage), clipping.PolyType.ptClip, true);
  const solution = new clipping.PolyTree();
  if (!engine.Execute(clipping.ClipType.ctIntersection, solution, clipping.PolyFillType.pftNonZero, clipping.PolyFillType.pftNonZero)) {
    throw new Error('Could not clip the neighborhood display layer');
  }
  return closed ? clipping.JS.PolyTreeToExPolygons(solution).map(({ outer, holes }) => [outer, ...holes].map(metrePath))
    : clipping.Clipper.OpenPathsFromPolyTree(solution).map(metrePath);
}

function displayPolygons(features) {
  const region = features.flatMap((feature) => polygons(feature.geometry));
  if (!neighborhood) return region;
  return clipToCoverage(region.flatMap((polygon) => polygon.map((ring, i) => {
    const path = intPath(ring);
    return clipping.Clipper.Orientation(path) === (i === 0) ? path : path.reverse();
  })), true);
}

function displayLines(features) {
  const paths = features.flatMap((feature) => lines(feature.geometry));
  return neighborhood ? clipToCoverage(paths.map(intPath), false) : paths;
}

async function readLayer(name, layer, query, outFields = 'OBJECTID') {
  const parameters = new URLSearchParams({ ...query, outFields, outSR: 4326, f: 'geojson' });
  const features = [];
  if (neighborhood) {
    parameters.set('orderByFields', 'OBJECTID');
    parameters.set('resultRecordCount', '1000');
  }
  for (;;) {
    if (neighborhood) parameters.set('resultOffset', String(features.length));
    const response = await fetch(`${layer}/query?${parameters}`, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`BMA ${name} request returned HTTP ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data.features)) throw new Error(`Could not read BMA ${name}: ${data.error?.message ?? 'missing features'}`);
    features.push(...data.features);
    if (!data.exceededTransferLimit && !data.properties?.exceededTransferLimit) break;
    if (!neighborhood || !data.features.length) throw new Error(`Incomplete BMA ${name} extract`);
  }
  if (new Set(features.map(({ properties }) => properties.OBJECTID)).size !== features.length) {
    throw new Error(`Duplicate BMA ${name} features`);
  }
  return features;
}

const [buildings, roadAreas, roadLines, roadEdges, water, zone] = await Promise.all([
  readLayer('building', `${basemap}/5`, area, neighborhood ? 'OBJECTID,BL_HEIGHT,BL_NSTOREY' : 'OBJECTID,BL_HEIGHT'),
  readLayer('roadareas', `${basemap}/9`, area),
  readLayer('centerlines', `${basemap}/7`, area),
  readLayer('edges', `${basemap}/8`, area),
  readLayer('water', `${basemap}/11`, area),
  neighborhood ? [] : readLayer('zoning', zones, { objectIds: 337 }, 'OBJECTID,LUP_SUBZON'),
]);

const subjectIds = new Set([3564928, 3564929]);
const data = {
  buildings: buildings.map(({ properties, geometry }) => {
    const id = properties.OBJECTID;
    const recordedHeight = Number(properties.BL_HEIGHT);
    const height = recordedHeight > 0 ? recordedHeight : null;
    const storeys = Number(properties.BL_NSTOREY);
    const subject = subjectIds.has(id);
    return { id, shape: polygons(geometry), height, ...(storeys > 0 ? { storeys } : {}), ...(subject ? { subject } : {}) };
  }).filter((building) => building.shape.length > 0),
  roadAreas: displayPolygons(roadAreas),
  roadLines: displayLines(roadLines),
  roadEdges: displayLines(roadEdges),
  water: displayPolygons(water),
  ...(!neighborhood ? { zone: zone.flatMap((feature) => polygons(feature.geometry)) } : {}),
  coverage,
};

if ((!neighborhood && !data.zone.length) || !data.buildings.length || !data.roadAreas.length) {
  throw new Error('The BMA extract is missing expected geometry');
}
const directory = new URL(neighborhood ? '../public/maps/' : '../data/', import.meta.url);
await mkdir(directory, { recursive: true });
await writeFile(new URL(neighborhood ? 'soi-62-neighborhood.json' : 'site-context.json', directory), `${JSON.stringify(data)}\n`);
console.log(`Saved ${data.buildings.length} footprints and ${data.roadAreas.length} road polygons.`);
