import { z } from 'zod';
import contextJSON from '@/data/site-context.json';
import {
  areaOf, combine, dot, edges, halfPlane, intersect, isSimpleParcel, length, minus,
  multiply, plus, rectangle, ringRegion, segmentClearance, segmentInRectangle,
  setbackBuffer, signedArea, subtract,
} from './geometry';
import { filedParcel, site, sources } from './site';
import type { Check, Concept, EnvelopeBand, Evaluation, Point, Ring, Scenario, SiteContext } from './types';

const context = contextJSON as SiteContext;
const epsilon = 0.001;
const dimensions = z.number().min(-400).max(400);

export const scenarioSchema = z.object({
  parcel: z.array(z.tuple([dimensions, dimensions])).min(3).max(32),
  frontage: z.number().int().min(0),
  roadWidth: z.number().min(2).max(40),
  use: z.enum(['apartments', 'house']),
  storeys: z.number().int().min(1).max(4),
  floorHeight: z.number().min(2.6).max(4.5),
  scale: z.number().min(0.6).max(1.4),
}).refine((data) => data.frontage < data.parcel.length && isSimpleParcel(data.parcel), {
  message: 'Draw an outline with distinct corners, no crossing edges and at least 25 m².',
});

const designs = [
  {
    id: 'courtyard', name: 'Courtyard Wing',
    description: 'A C-shaped footprint frames a sheltered garden on three sides.',
    footprint: [[-30, -46], [4, -46], [4, -39], [-21, -39], [-21, -23], [4, -23], [4, -16], [-30, -16]] as Ring,
    center: [-13, -31] as Point,
    walk: rectangle(4, -37, 27, -35),
  },
  {
    id: 'garden', name: 'Garden Bar',
    description: 'A compact linear footprint keeps a continuous garden toward the street.',
    footprint: rectangle(-26, -43, 11, -28),
    center: [-7.5, -35.5] as Point,
    walk: rectangle(11, -35.5, 27, -33.5),
  },
] as const;

function above(value: number, minimum: number) {
  return value + epsilon >= minimum;
}

function below(value: number, maximum: number) {
  return value - epsilon <= maximum;
}

function number(value: number, digits = 2) {
  return new Intl.NumberFormat('en', { maximumFractionDigits: digits }).format(value);
}

function area(value: number) { return `${number(value)} m²`; }
function metres(value: number) { return `${number(value)} m`; }

function check(id: string, label: string, pass: boolean, value: string, requirement: string, source?: string): Check {
  return { id, label, status: pass ? 'pass' : 'fail', value, requirement, source };
}

function requiredFrontageSetback(width: number, appliesHeightTier: boolean) {
  if (!appliesHeightTier) return width < 6 ? 3 - width / 2 : 0;
  if (width < 10) return 6 - width / 2;
  if (width <= 20) return width / 10;
  return 2;
}

export function evaluate(input: Scenario): Evaluation {
  const { parcel, frontage, roadWidth, use, storeys, floorHeight, scale } = input;
  const signed = signedArea(parcel);
  const plotArea = Math.abs(signed);
  const isApartments = use === 'apartments';
  const buildingHeight = storeys * floorHeight;
  const aboveBasicStreetTier = storeys > 2 || buildingHeight > 8;
  const privateSetback = storeys >= 3 || buildingHeight > 9 ? 3 : 2;
  const facadeHeight = privateSetback === 3 ? 22.99 : 9;
  const scopeHeight = isApartments && aboveBasicStreetTier ? facadeHeight : 8;
  const plot = ringRegion(parcel);
  const sides = edges(parcel);
  const [a, b] = sides[frontage];
  const frontageLength = length(minus(b, a));
  const tangent = multiply(minus(b, a), 1 / frontageLength);
  const inward = multiply([-tangent[1], tangent[0]], Math.sign(signed));
  const [farA, farB] = [a, b].map((point) => plus(point, multiply(inward, -roadWidth)));
  const privateEdges = sides.filter((_, i) => i !== frontage);
  const geometryDerived = JSON.stringify(parcel) === JSON.stringify(filedParcel) && frontage === 0;
  const inZone = areaOf(subtract(plot, context.zone)) <= 0.01;
  const frontSetback = Math.max(isApartments ? 1 : 0, requiredFrontageSetback(roadWidth, aboveBasicStreetTier));
  const privateBuffers = combine(privateEdges.map(([p, q]) => setbackBuffer(p, q, privateSetback)));
  const withinPrivateSetbacks = subtract(plot, privateBuffers);
  const groundEnvelope = intersect(withinPrivateSetbacks, halfPlane(a, inward, frontSetback));
  const above15 = scopeHeight > 15 && frontSetback < 2;
  const envelope: EnvelopeBand[] = [];

  function addEnvelope(ground: typeof groundEnvelope, maximum: number) {
    // Split the roof where the street height plane meets the class ceiling.
    const roofTransition = maximum / 2 - roadWidth;
    const street = intersect(ground, halfPlane(a, multiply(inward, -1), -roofTransition));
    const flat = intersect(ground, halfPlane(a, inward, roofTransition));
    if (areaOf(street) > epsilon) envelope.push({ region: street, roof: 'street' });
    if (areaOf(flat) > epsilon) envelope.push({ region: flat, roof: 'scope', height: maximum });
  }

  if (above15) {
    addEnvelope(intersect(groundEnvelope, halfPlane(a, multiply(inward, -1), -2)), 15);
    addEnvelope(intersect(groundEnvelope, halfPlane(a, inward, 2)), scopeHeight);
  } else {
    addEnvelope(groundEnvelope, scopeHeight);
  }

  const concepts = designs.map((design): Concept => {
    const conceptScale = isApartments ? scale : scale * 0.42;
    const footprint = design.footprint.map((point) => plus(design.center, multiply(minus(point, design.center), conceptScale)));
    const building = ringRegion(footprint);
    const footprintArea = areaOf(building);
    const floorArea = footprintArea * storeys;
    const outsideArea = areaOf(subtract(building, plot));
    const frontDistance = Math.min(...footprint.map((point) => dot(minus(point, a), inward)));
    const measuredSide = Math.min(...privateEdges.flatMap(([p, q]) => edges(footprint).map(([r, s]) => segmentClearance(p, q, r, s))));
    const largeBuilding = floorArea >= 2_000 || (buildingHeight >= 15 && floorArea > 1_000);
    const roadSetback = requiredFrontageSetback(roadWidth, largeBuilding || aboveBasicStreetTier);
    const statutoryHeight = Math.max(0, 2 * (roadWidth + frontDistance));
    const units = isApartments ? storeys * 4 : 1;
    const candidateBays = Array.from({ length: units }, (_, i) => rectangle(22, -11.4 - 2.4 * i, 27, -9 - 2.4 * i));
    const pavedDrive = ringRegion(rectangle(27, -50, 33, 6));
    const coreDrive = ringRegion(rectangle(27, -50, 33, -6));
    const parking = candidateBays.filter((bay) => {
      return areaOf(subtract(ringRegion(bay), plot)) <= epsilon && areaOf(intersect(ringRegion(bay), building)) <= epsilon;
    });
    const paving = subtract(intersect(plot, combine([
      pavedDrive, ringRegion(design.walk), ringRegion(rectangle(22, -50, 36, -44)),
      ...candidateBays.map(ringRegion),
    ])), building);
    const open = subtract(plot, building);
    const planting = subtract(open, paving);
    const openArea = areaOf(open);
    const plantedArea = areaOf(planting);
    const requiredOpen = Math.max(plotArea * 0.3, floorArea * 0.06, footprintArea * 0.3);
    const openingWidth = segmentInRectangle(a, b, [27, -6], [33, 6]);
    const allAround = buildingHeight > 15 ? 2 : (use === 'house' && floorArea <= 300 ? 0 : 1);
    const roadClearance = Math.max(allAround, roadSetback);
    const drivewayClear = areaOf(subtract(coreDrive, plot)) <= epsilon && areaOf(intersect(coreDrive, building)) <= epsilon;
    const scopeOk = isApartments
      ? below(buildingHeight, scopeHeight) && !largeBuilding
      : storeys <= 2 && below(buildingHeight, 8) && below(floorArea, 300);

    const checks: Check[] = [
      check('zone', 'Yo.7-10 coverage', inZone, inZone ? 'Inside mapped zone' : 'Crosses mapped boundary', 'The plot stays within the BMA zone polygon.', sources.zoning),
      check('scope', 'Residential profile', scopeOk, `${storeys} ${storeys === 1 ? 'storey' : 'storeys'} · ${area(floorArea)}`, isApartments ? 'Small apartment model. Below 23 m and 2,000 m². From 15 m, at most 1,000 m².' : 'Detached-house model. Up to 2 storeys, 8 m and 300 m².', sources.planningLaw),
      check('lot', 'Footprint inside plot', outsideArea <= epsilon, `${area(outsideArea)} outside`, 'All proposed floor plates stay within the plot.'),
      check('far', 'Floor area ratio', below(floorArea, 5 * plotArea), `${number(floorArea / plotArea)} : 1`, `Maximum 5 : 1 (${area(5 * plotArea)} for this plot).`, sources.planningRatios),
      check('open', 'Qualifying open space', above(openArea, requiredOpen), area(openArea), `At least ${area(requiredOpen)} from the applicable area and GFA tests.`, sources.openSpaceLaw),
      check('plant', 'Permeable planting', above(plantedArea, 0.5 * openArea), area(plantedArea), `At least 50% of provided qualifying open space (${area(0.5 * openArea)}).`, sources.planningRatios),
      check('front', 'Street setback', above(frontDistance, roadClearance), metres(frontDistance), `At least ${metres(roadClearance)} inside the modeled frontage.`, sources.buildingLaw),
      check('private', 'Private-edge clearance', above(measuredSide, privateSetback), metres(measuredSide), `At least ${metres(privateSetback)} for the modeled façades with openings.`, sources.sideLaw),
      check('height', 'Street height plane', below(buildingHeight, statutoryHeight), metres(buildingHeight), `Maximum ${metres(statutoryHeight)} at the closest roof point to the opposite modeled road edge.`, sources.buildingLaw),
    ];

    if (isApartments) {
      checks.push(
        check('parking', 'Parking provision', parking.length >= units && floorArea >= units * 60, `${parking.length} bays · ${units} units`, `One 2.4 × 5 m bay per modeled unit of at least 60 m².`, sources.parkingLaw),
        check('access', 'Driveway and aisle width', above(openingWidth, 6) && drivewayClear && (units < 15 || above(roadWidth, 6)), metres(openingWidth), '6 m two-way opening and aisle. At 15+ bays the connecting street must be at least 6 m.', sources.accessLaw),
      );
    }

    checks.push({
      id: 'survey', label: 'Survey and road alignment', status: 'review', value: 'Plan-derived',
      requirement: 'Confirm cadastral corners, legal road edges and the height datum against survey control.', source: sources.road,
    });

    return {
      id: design.id, name: design.name, description: design.description, footprint, floorArea,
      height: buildingHeight, footprintArea, openArea, plantedArea, far: floorArea / plotArea,
      units, paving, planting, parking, checks,
    };
  });

  return {
    area: plotArea, maxFloorArea: 5 * plotArea, frontageLength, frontSetback, privateSetback,
    buildableArea: areaOf(groundEnvelope), heightLimit: scopeHeight,
    mode: geometryDerived && roadWidth === site.frontageWidth ? 'filed' : 'scenario',
    road: { near: [a, b], far: [farA, farB], inward },
    envelope,
    concepts: [concepts[0], concepts[1]],
  };
}
