import { z } from 'zod';
import contextJSON from '@/data/site-context.json';
import { areaTolerance, combine, contains, expand, grid, intersect, subtract, subtractPlanting } from './clipping';
import { condoFrontage, courtDepth } from './condo-frontage';
import type { CondoFrontage } from './condo-frontage';
import {
  allAroundClearance, classifyBlock, condoTarget, extraLargeFloorArea, highRiseHeight, largeBuildingAreaThreshold, largeBuildingParkingAreaPerBay, parkingBayMinimum,
} from './condo-rules';
import { envelopeRules, footprintRuleIds, formatStudyHeight } from './envelope-rules';
import {
  aisleWidth, designs, filedParking, fitCondoPlate, fitCondoPlateNearStreet, fitPlates, frontageOpening, noParking, parkingAisle, parkingLayoutSearch, surfaceBayUpperBound,
} from './fitting';
import type { ParkingLayout, ParkingLayoutWithReach } from './fitting';
import {
  areaOf, bounds, dot, edges, frontageRun, halfPlane, isSimpleParcel, length, maxCoordinate, maxParcelCorners,
  minus, multiply, plus, rectangle, ringRegion, segmentClearance, setbackBuffer, signedArea,
} from './geometry';
import { isFiledParcel, site, sources } from './site';
import { mappedRoadJunctions } from './road-context';
import type {
  Check, Concept, ConceptExplanation, ElevatedPoint, EnvelopeExplanation, Evaluation, FootprintRuleId, HeightPlane,
  MassingAllowance, OpenSpaceTest, Point, Region, Ring, RuleReading, RuleResult, RuleResults, Scenario, SiteContext,
  SourceReference, StudyEvaluation,
} from './types';

const context = contextJSON as SiteContext;
const roadJunctions = mappedRoadJunctions(context.roadLines);
const junctionClearance = 20;
const epsilon = 0.001;
const minimumLotOpenRatio = 0.3;
const farRatio = 5;
const streetHeightSlope = 2;
const assumedHeightDatum = 'The study assumes the roof deck is the highest point and construction ground is level with the road.';
const streetHeightBasis = `${assumedHeightDatum} Verify each building point’s height above road level and its position under §49.`;
const allAroundRule = '§55 requires at least 2 m all around above 15 m from road level to the highest point. At or below 15 m it requires 1 m, except for houses up to 300 m².';
const waterReviewDistance = 12;
const dimensions = z.number().min(-maxCoordinate).max(maxCoordinate);
const condoDesign = {
  id: 'taller-condo',
  name: 'Taller Condo',
  description: 'One low-rise block with a continuous drive aisle and surface parking.',
} as const;

export const scenarioSchema = z.object({
  parcel: z.array(z.tuple([dimensions, dimensions])).min(3).max(maxParcelCorners),
  frontage: z.number().int(),
  roadWidth: z.number().min(2).max(40),
  use: z.enum(['apartments', 'house']),
  storeys: z.number().int().min(1).max(4),
  floorHeight: z.number().min(2.6).max(4.5),
  scale: z.number().min(0.6).max(1.4),
}).refine(({ parcel }) => isSimpleParcel(parcel), {
  path: ['parcel'],
  message: 'Draw a plot with distinct corners, no crossing edges and at least 25 m².',
}).refine(({ frontage, parcel }) => frontage >= 0 && frontage < parcel.length, {
  path: ['frontage'],
  message: 'Frontage index is out of range for this plot.',
});

function number(value: number, digits = 2) {
  return new Intl.NumberFormat('en', { maximumFractionDigits: digits }).format(value);
}

const area = (value: number) => `${number(value)} m²`;
const metres = (value: number) => `${number(value, 3)} m`;
const above = (value: number, minimum: number) => value + epsilon >= minimum;
const below = (value: number, maximum: number) => value - epsilon <= maximum;

function check(id: string, label: string, pass: boolean, value: string, requirement: string, source?: string): Check {
  return { id, label, status: pass ? 'pass' : 'fail', value, requirement, source };
}

function review(id: string, label: string, value: string, requirement: string, source: string): Check {
  return { id, label, status: 'review', value, requirement, source };
}

function reviewMappedWater(item: Check, value: string, requirement: string): Check {
  return { ...item, status: item.status === 'pass' ? 'review' : item.status, value, requirement: `${item.requirement} ${requirement}` };
}

function frontageCheck(access: CondoFrontage): Check {
  const frontage = access.kind === 'street'
    ? check('front-court', 'Street-facing façade', true, `${metres(access.distance)} from frontage · ${metres(access.facing)} faces street`,
      `§53: within 20 m of the public road and facing it for more than one eighth of the perimeter (${metres(access.minimum)}).`, sources.frontCourtLaw)
    : check('front-court', 'Connected front court', true, `${metres(access.depth)} deep · ${metres(access.length)} long`,
      `§52(6) requires a 12 m-deep front court with at least ${metres(access.minimum)} of continuous length, including qualifying connected side space, and a clear aisle at least 6 m wide to the public road.`, sources.openSpaceLaw);
  if (access.kind === 'court' && access.water) {
    const { courtArea, approachArea } = access.water;
    const affected = [];
    if (courtArea > areaTolerance) affected.push(`${area(courtArea)} of the court`);
    if (approachArea > areaTolerance) affected.push(`${area(approachArea)} of the road-to-court approach`);
    return {
      ...reviewMappedWater(frontage, `${frontage.value} modeled · Mapped water overlaps ${affected.join(' and ')}`,
        'Confirm the surveyed water boundary and demonstrate qualifying dry court space and a clear connection to the public road.'),
      sources: [
        { label: 'Bangkok ordinance §52(6)', href: sources.openSpaceLaw },
        { label: 'Mapped water, BMA basemap', href: sources.basemap },
      ],
    };
  }
  return frontage;
}

function condoChecks(storeys: number, roofDeckHeight: number, plateArea: number, access: CondoFrontage): Check[] {
  const grossArea = plateArea * storeys;
  const classification = classifyBlock(roofDeckHeight, grossArea);
  const checks: Check[] = [{
    ...check('building-class', 'Building classification · Block A', classification.large && !classification.extraLarge && !classification.highRise,
      `Large building (modeled) · ${area(grossArea)} · ${formatStudyHeight(roofDeckHeight)} roof deck`,
      'A block is large above 2,000 m² gross, or above 1,000 m² at a deck height of 15 m or more. High-rise begins at 23 m on the same datum. Extra-large begins at 10,000 m² gross. Measure height from construction ground to the roof deck, or to the top-storey wall for gable or hip roofs.',
      sources.classificationLaw),
    sources: [
      { label: 'Bangkok ordinance §5(101–102)', href: sources.classificationLaw },
      { label: 'Bangkok ordinance §5(110)', href: sources.highRiseLaw },
    ],
  }, frontageCheck(access),
  check('block-spacing', 'Spacing between blocks', true, 'One block', 'Same-site spacing applies between separate blocks. Two blocks over 9 m and below 23 m with facing openings require at least 6 m between them.', sources.blockSpacingLaw),
  {
    ...review('fire-egress', 'Fire escape and discharge', 'Stair and exit plans required',
      'Provide a separate fire escape with compliant enclosure, exits, access distances and discharge. Confirm emergency lighting and signs for the final unit schedule.', sources.fireStairsLaw),
    sources: [
      { label: 'Bangkok ordinance §§42–46', href: sources.fireStairsLaw },
      { label: 'Ministerial Regulation 55 §§27–32', href: sources.nationalOpenSpaceLaw },
    ],
  },
  review('fire-systems', 'Fire protection systems', 'Fire design required',
    `Provide at least ${Math.ceil(plateArea / 1_000)} extinguisher(s) per floor by area and verify placement, standpipes, hose connections and fire-stopped shafts.${
      storeys >= 6 && grossArea > 2_000 ? ' §82 also requires one-hour protection of the continuous main stair for this block.' : ''}`, sources.fireSystemsLaw),
  review('parking-design', 'Unit mix and vehicle turning', 'Parking schedule required',
    'Verify the final number of units of 60 m² or more, the parking count based on that mix, turning and marked spaces. The modeled bays establish the gross-area minimum.', sources.parkingCountLaw),
  review('environmental-review', 'Environmental assessment', 'Unit count and usable area required',
    'Check the actual schedule against the MNRE notice, Annex 4 item 31. The thresholds are at least 80 units or at least 4,000 m² of usable area.', sources.eiaApplicability)];
  if (grossArea > 2_000) {
    checks.push(review('fire-alarm', 'Fire alarms on every floor', `${storeys} floors require coverage`,
      'Ministerial Regulation 39 §5 requires alarms on every floor for a block over 2,000 m². Confirm automatic detection, manual activation and audible or visible warnings under §6(1)–(2).', sources.nationalFireLaw));
  }
  return checks;
}

function streetSetbackTier(width: number, tallerBuilding: boolean) {
  if (!tallerBuilding) return {
    minimum: width < 6 ? 3 - width / 2 : 0,
    condition: 'The 3 m centreline requirement applies to roads under 6 m.',
  };
  if (width < 10) return { minimum: 6 - width / 2, condition: 'Roads under 10 m require 6 m from the centreline.' };
  if (width <= 20) return { minimum: width / 10, condition: 'Roads 10–20 m wide require 10% of their width from the road edge.' };
  return { minimum: 2, condition: 'Roads over 20 m wide require 2 m from the road edge.' };
}

function minimumOpenArea(plot: number, plate: number, floors: number) {
  return Math.max(plot * minimumLotOpenRatio, plate * floors * 0.06, plate * 0.3);
}

function openSpaceTests(plot: number, plate: number, floors: number): OpenSpaceTest[] {
  const minimum = minimumOpenArea(plot, plate, floors);
  const tests: Omit<OpenSpaceTest, 'requiredArea' | 'governs'>[] = [
    { id: 'lot', label: '30% of plot', ratio: minimumLotOpenRatio, basisArea: plot,
      source: { label: 'Bangkok ordinance §52', href: sources.openSpaceLaw } },
    { id: 'gfa', label: '6% of gross floor area', ratio: 0.06, basisArea: plate * floors,
      source: { label: '2013 Bangkok plan §14', href: sources.planningRatios } },
    { id: 'largest-floor', label: '30% of largest floor', ratio: 0.3, basisArea: plate,
      source: { label: 'Ministerial Regulation 55 §33', href: sources.nationalOpenSpaceLaw } },
  ];
  return tests.map((test) => ({
    ...test, requiredArea: test.ratio * test.basisArea,
    governs: minimum - test.ratio * test.basisArea <= areaTolerance,
  }));
}

function regionClearance(first: Region, second: Region): number | null {
  if (!first.length || !second.length) return null;
  if (areaOf(intersect(first, second)) > areaTolerance) return 0;
  const firstEdges = first.flatMap((polygon) => polygon.flatMap(edges));
  const secondEdges = second.flatMap((polygon) => polygon.flatMap(edges));
  let clearance = Infinity;
  for (const [a, b] of firstEdges) {
    for (const [c, d] of secondEdges) clearance = Math.min(clearance, segmentClearance(a, b, c, d));
  }
  return Number.isFinite(clearance) ? clearance : null;
}

function openSpaceCoverage(plot: number, floors: number) {
  return Math.min(plot * (1 - minimumLotOpenRatio), plot / (1 + 0.06 * floors), plot / 1.3);
}

// Move a cut across the plantable ground until it covers the required reserve.
function areaSlice(region: Region, target: number, origin: Point, axis: Point): Region {
  if (target <= 0 || !region.length) return [];
  if (areaOf(region) <= target) return region;
  const depths = region.flat(2).map((point) => dot(minus(point, origin), axis));
  let left = Math.min(...depths);
  let right = Math.max(...depths);
  let selected: Region = [];
  for (let i = 0; i < 24; i++) {
    const depth = (left + right) / 2;
    const slice = intersect(region, halfPlane(origin, axis, depth));
    if (areaOf(slice) > target) {
      left = depth;
    } else {
      selected = slice;
      right = depth;
    }
  }
  return selected;
}

function componentContaining(region: Region, building: Region): Region {
  const component = region.find((polygon) => areaOf(intersect([polygon], building)) > areaTolerance);
  return component ? [component] : [];
}

// Grow around the fitting concept and clip against its own buildable component.
// A disconnected strip elsewhere on the site cannot add space to this mass.
function growEnvelope(building: Region, available: Region, cap: number): Region {
  if (areaOf(available) <= cap) return available;
  const { left, right, bottom, top } = bounds(available.flat(2));
  let low = 0;
  let high = Math.hypot(right - left, top - bottom);
  let chosen = building;
  for (let i = 0; i < 22; i++) {
    const distance = (low + high) / 2;
    const grown = componentContaining(intersect(available, expand(building, distance)), building);
    if (grown.length && areaOf(grown) <= cap - 0.006) {
      chosen = grown;
      low = distance;
    } else {
      high = distance;
    }
  }
  return chosen;
}

function footprintCap(plot: number, available: number, pavement: number, floors: number, profileGfa: number) {
  const limits: Record<FootprintRuleId, number> = {
    layout: available,
    far: plot * farRatio / floors,
    'open-space': openSpaceCoverage(plot, floors),
    planting: plot - 2 * pavement,
    'study-limit': profileGfa / floors,
  };
  const area = Math.min(...Object.values(limits));
  return { area, limits, governs: footprintRuleIds.filter((id) => limits[id] - area <= areaTolerance) };
}

function reading(limit: number | null, used: number | null = null, kind: 'minimum' | 'maximum' = 'maximum'): RuleReading {
  const margin = limit === null || used === null ? null : kind === 'minimum' ? used - limit : limit - used;
  return { limit, used, margin };
}

function pendingRule(limit: number | null, footprintLimit: number | null = null, status: RuleResult['status'] = 'unavailable'): RuleResult {
  return { status, footprintLimit, example: reading(limit), concept: reading(limit) };
}

function evaluateStudy(input: Scenario, taller = false): StudyEvaluation {
  const { parcel, frontage, roadWidth, use, storeys, floorHeight, scale } = input;
  const signed = signedArea(parcel);
  const plotArea = Math.abs(signed);
  const apartments = use === 'apartments';
  const fourStoreyCompact = !taller && apartments && storeys >= 4;
  // All fitted geometry uses the modeled roof deck. The legal road datum and highest point are unresolved.
  const buildingHeight = storeys * floorHeight;
  const plot = ringRegion(parcel);
  const waterOverlap = intersect(plot, context.water);
  const waterOverlapArea = areaOf(waterOverlap);
  const waterDistance = regionClearance(plot, context.water);
  const mapExtent = ringRegion(context.coverage);
  const outsideMap = areaOf(subtract(plot, mapExtent));
  const siteReview: StudyEvaluation['siteReview'] = {
    waterOverlap: waterOverlapArea > areaTolerance ? waterOverlap : [],
    waterOverlapArea: waterOverlapArea > areaTolerance ? waterOverlapArea : 0,
    waterNearby: waterDistance !== null && waterDistance <= waterReviewDistance + epsilon,
    waterDistance, waterReviewDistance,
    mapCoverage: outsideMap <= areaTolerance ? 'complete'
      : areaOf(intersect(plot, mapExtent)) <= areaTolerance ? 'outside' : 'partial',
  };
  const sides = edges(parcel);
  const { line: [a, b], points: street, edgeIndices: streetEdges } = frontageRun(parcel, frontage);
  const frontageLength = length(minus(b, a));
  const tangent = multiply(minus(b, a), 1 / frontageLength);
  const inward = multiply([-tangent[1], tangent[0]], Math.sign(signed));
  const along: Point = [-inward[1], inward[0]];
  const forward = dot(tangent, along) > 0;
  const origin = forward ? a : b;
  const toLocal = (point: Point): Point => [dot(minus(point, origin), along), dot(minus(point, origin), inward)];
  const toWorld = ([x, y]: Point): Point => plus(origin, plus(multiply(along, x), multiply(inward, y)));
  const depthOf = (point: Point) => dot(minus(point, origin), inward);
  const heightAt = (depth: number) => streetHeightSlope * (roadWidth + depth);
  const localStreet = street.map(toLocal);
  if (!forward) localStreet.reverse();
  const parcelFiled = isFiledParcel(parcel);
  const geometryFiled = frontage === 0 && parcelFiled;
  const roadFiled = geometryFiled && roadWidth === site.frontageWidth;
  const road: StudyEvaluation['road'] = {
    near: [a, b],
    far: [plus(a, multiply(inward, -roadWidth)), plus(b, multiply(inward, -roadWidth))],
    inward,
  };
  const base: StudyEvaluation = {
    status: 'no-fit', area: plotArea, frontageLength, road, maxFloorArea: null, profileFloorArea: null, openSpaceCoverageLimit: null,
    fullAllowance: {
      status: 'unresolved', floorArea: null, height: null,
      explanation: 'The 5:1 FAR gives a base area budget. Taller Condo studies one block up to 9,999.99 m². The maximum buildable floor area and height depend on the final design, building class and approvals. ' +
        'Yo.7 §14(11) restricts collective housing over 10,000 m² unless it directly fronts a public right-of-way at least 30 m wide or qualifies for the exception within 500 m of the area around a mass-transit station.' +
        (parcelFiled ? ' The 2018 BMA planning letter says the filed two-block condo could proceed with up to 10,000 m² per block, subject to the plan and other laws.' : ''),
    },
    frontSetback: null, privateSetback: null, buildableArea: null, heightLimit: null, setbackRegion: [], siteReview,
    mode: roadFiled ? 'filed' : 'scenario',
    envelope: [], concepts: [], explanation: null,
  };

  if (areaOf(subtract(plot, context.zone)) > areaTolerance) {
    return { ...base, status: 'outside-zone', message: 'The outline extends outside mapped Yo.7-10. Move it inside the supported zone to see allowances.' };
  }

  const maxFloorArea = farRatio * plotArea;
  const openSpaceCoverageLimit = openSpaceCoverage(plotArea, storeys);
  const profileFloorArea = taller ? extraLargeFloorArea - 0.01 : apartments ? buildingHeight >= 15 ? 1_000 : 1_999.99 : 300;
  const profileHeight = apartments ? highRiseHeight - 0.01 : 8;
  if (!below(buildingHeight, profileHeight) || (!apartments && storeys > 2)) {
    return {
      ...base, status: 'outside-profile', maxFloorArea, profileFloorArea, openSpaceCoverageLimit, heightLimit: profileHeight,
      message: 'This height or storey count is outside the supported residential profile.',
    };
  }

  const privateSetback = storeys >= 3 || buildingHeight > 9 ? 3 : 2;
  const allAround = allAroundClearance(buildingHeight, !apartments);
  const tallerBuilding = storeys > 2 || buildingHeight > 8;
  const streetTier = streetSetbackTier(roadWidth, tallerBuilding);
  const frontSetback = Math.max(allAround, streetTier.minimum);
  const frontTierNeedsHeight = frontSetback < 2;
  const streetSources: SourceReference[] = [
    { label: 'Ministerial Regulation 55 §41', href: sources.nationalStreetLaw },
    { label: 'Bangkok ordinance §50', href: sources.streetSetbackLaw },
    ...(allAround > 0 || frontTierNeedsHeight ? [
      { label: 'Bangkok ordinance §55 (all-around clearance)', href: sources.sideLaw },
      { label: 'Bangkok ordinance §5(7), road datum and highest point', href: sources.heightDatumLaw },
    ] : []),
  ];

  function streetSetbackReading(used: number | null, floorArea: number | null): RuleReading {
    const nationalRule = tallerBuilding ? 'Ministerial Regulation 55 §41 applies to buildings over two storeys or over 8 m.'
      : 'Ministerial Regulation 55 §41 sets the public-road setback.';
    const streetMinimum = streetTier.minimum > allAround ? `This sets the modeled frontage minimum at ${metres(streetTier.minimum)}.`
      : `The street tier gives ${metres(streetTier.minimum)} inside the modeled frontage.`;
    const notes = [`${nationalRule} ${streetTier.condition} ${streetMinimum}`];

    if (tallerBuilding && (storeys <= 3 || buildingHeight <= 10) && (floorArea === null || floorArea <= 1_000)) {
      const exception = 'Bangkok ordinance §50 exempts residential buildings up to three storeys or 10 m with up to 1,000 m² GFA from its taller-building tier.';
      notes.push(floorArea === null ? exception : `${exception} The modeled design meets this exception at ${area(floorArea)} GFA.`);
    }
    if (allAround > 0) {
      const threshold = allAround === 2 ? 'above 15 m' : 'at or below 15 m';
      const clearance = `The modeled §55 tier uses ${metres(allAround)} of clearance all around ${threshold} with a ${formatStudyHeight(buildingHeight)} roof deck.`;
      notes.push(allAround > streetTier.minimum ? `${clearance} This sets the modeled frontage minimum at ${metres(allAround)}.` : clearance);
    }
    if (allAround > 0 || frontTierNeedsHeight) notes.push(`${allAroundRule} ${assumedHeightDatum}`);
    return { ...reading(frontSetback, used, 'minimum'), notes };
  }

  function streetHeightReading(limit: number) {
    const margin = limit - buildingHeight;
    return { limit, used: buildingHeight, margin: Math.abs(margin) < 1e-9 ? 0 : margin, notes: [streetHeightBasis] };
  }

  const privateEdges = sides.filter((_, i) => !streetEdges.has(i));
  const privateBands = combine(privateEdges.map(([p, q]) => setbackBuffer(p, q, privateSetback)));
  const frontSpace = halfPlane(origin, inward, frontSetback);
  const heightDepth = buildingHeight / streetHeightSlope - roadWidth;
  const groundStartDepth = Math.max(frontSetback, heightDepth);
  const roofSpace = halfPlane(origin, inward, groundStartDepth);
  const inset = subtract(plot, privateBands);
  const setbackGround = intersect(inset, frontSpace);
  const heightLimit = Math.min(profileHeight, Math.max(0, ...setbackGround.flat(2).map((point) => heightAt(depthOf(point)))));
  const buildGround = intersect(setbackGround, roofSpace);

  const streetStrip = subtract(plot, frontSpace);
  const privateStrip = intersect(plot, privateBands);
  const geometricArea = areaOf(buildGround);
  const frontageShapes = areaOf(inset) - geometricArea > areaTolerance;
  const localParcel = parcel.map(toLocal);
  const left = Math.min(0, ...localParcel.map(([x]) => x));
  const right = Math.max(frontageLength, ...localParcel.map(([x]) => x));
  const top = Math.min(profileHeight / streetHeightSlope - roadWidth, Math.max(...localParcel.map(([, y]) => y)));
  const planePoint = (x: number, depth: number): ElevatedPoint => [...toWorld([x, depth]), heightAt(depth)];
  const planeThrough = (depth: number): HeightPlane => [
    planePoint(left, -roadWidth), planePoint(right, -roadWidth), planePoint(right, depth), planePoint(left, depth),
  ];
  const scenarioSetback = streetSetbackReading(null, null);
  const scenarioHeight = { ...reading(null, buildingHeight), notes: [streetHeightBasis] };
  const explanation: EnvelopeExplanation = {
    storeys, selectedHeight: buildingHeight, geometricArea, streetStrip, privateStrip,
    heightPlane: planeThrough(top),
    heightCut: heightDepth <= top ? [planePoint(left, heightDepth), planePoint(right, heightDepth)] : null,
    rules: {
      'street-setback': {
        status: frontageShapes && frontSetback + epsilon >= heightDepth ? 'shapes' : 'headroom',
        footprintLimit: null, example: scenarioSetback, concept: scenarioSetback, sources: streetSources,
      },
      'private-setback': pendingRule(privateSetback, null, areaOf(intersect(privateStrip, roofSpace)) > areaTolerance ? 'shapes' : 'headroom'),
      'street-height': {
        status: frontageShapes && heightDepth + epsilon >= frontSetback ? 'shapes' : 'headroom',
        footprintLimit: null, example: scenarioHeight, concept: scenarioHeight,
      },
      far: pendingRule(maxFloorArea, maxFloorArea / storeys),
      'open-space': pendingRule(minimumOpenArea(plotArea, 0, storeys), openSpaceCoverageLimit),
      planting: pendingRule(null),
      'study-limit': pendingRule(profileFloorArea, profileFloorArea / storeys),
      layout: pendingRule(null),
    },
  };
  explanation.rules['open-space'].sources = openSpaceTests(plotArea, 0, storeys).map((test) => test.source);
  const result: StudyEvaluation = {
    ...base, maxFloorArea, profileFloorArea, openSpaceCoverageLimit, frontSetback, privateSetback, heightLimit,
    setbackRegion: buildGround, buildableArea: geometricArea > 0 ? null : 0, explanation,
  };

  if (geometricArea < areaTolerance) {
    return { ...result, message: 'No building plate at this height fits inside the modeled setbacks.' };
  }

  function privateClearance(region: Region) {
    const plateEdges = region.flatMap((polygon) => polygon.flatMap(edges));
    let clearance = Infinity;
    for (const [p, q] of privateEdges) {
      for (const [r, s] of plateEdges) clearance = Math.min(clearance, segmentClearance(p, q, r, s));
    }
    return clearance;
  }

  function nearestToStreet(points: Ring) {
    return points.reduce((nearest, point) => depthOf(point) < depthOf(nearest) ? point : nearest);
  }

  function roofHeightView(point: Point): ConceptExplanation['heightViews']['example'] {
    const depth = depthOf(point);
    return { plane: planeThrough(Math.max(top, depth)), clearance: [[...point, buildingHeight], [...point, heightAt(depth)]] };
  }

  function mappedWaterArea(region: Region) {
    return areaOf(intersect(region, waterOverlap));
  }

  function plantingGround(open: Region, paving: Region) {
    const unpaved = subtractPlanting(open, paving);
    const dry = mappedWaterArea(unpaved) > 0 ? subtractPlanting(open, [...paving, ...context.water]) : unpaved;
    return { dry, unpavedArea: areaOf(unpaved) };
  }

  function compactFrontageFor(lane: Ring, bays: Ring[]) {
    const bayBounds = bays.map(bounds);
    return (plate: Ring, mappedWater?: Region) => condoFrontage(plate, localPlot, lane, bayBounds, localStreet, mappedWater);
  }

  function candidate(
    design: Pick<Concept, 'id' | 'name' | 'description'>, footprint: Ring, layout: ParkingLayout,
    units: Concept['units'], condoAccess?: CondoFrontage,
  ): Concept | null {
    const compactLane = fourStoreyCompact ? layout.lane?.map(toLocal) : null;
    const frontageFor = compactLane ? compactFrontageFor(compactLane, layout.bays.map((bay) => bay.map(toLocal))) : undefined;
    const compactAccess = frontageFor?.(footprint.map(toLocal), localWater);
    if (fourStoreyCompact && !compactAccess) return null;
    const building = ringRegion(footprint);
    const footprintArea = Math.abs(signedArea(footprint));
    const floorArea = footprintArea * storeys;
    const outsideArea = areaOf(subtract(building, plot));
    const frontPoint = nearestToStreet(footprint);
    const frontDistance = depthOf(frontPoint);
    const sideDistance = privateClearance(building);
    const pavement = areaOf(layout.paving);
    const pavementConflict = areaOf(intersect(layout.paving, building));
    if (areaOf(subtract(layout.paving, plot)) > areaTolerance || pavementConflict > areaTolerance) return null;
    const open = subtract(plot, building);
    const { dry: planting, unpavedArea } = plantingGround(open, layout.paving);
    const openArea = areaOf(open);
    const plantedArea = areaOf(planting);
    const plantingWater = unpavedArea - plantedArea;
    const minimumOpen = minimumOpenArea(plotArea, footprintArea, storeys);
    const conceptOpenSpaceTests = openSpaceTests(plotArea, footprintArea, storeys);
    const roofLimit = heightAt(frontDistance);
    const plantCheck = check('plant', 'Permeable planting', above(unpavedArea, 0.5 * openArea), area(plantedArea),
      `At least 50% of provided open space (${area(0.5 * openArea)}).`, sources.planningRatios);
    const streetHeight = streetHeightReading(roofLimit);
    const heightCheck = check('height', 'Modeled street height plane', below(buildingHeight, roofLimit),
      `${formatStudyHeight(buildingHeight)} modeled roof deck`,
      `${metres(roofLimit)} modeled limit at the nearest roof edge, ${metres(streetHeight.margin)} modeled margin. ${assumedHeightDatum} See Survey and road alignment for measured height verification.`, sources.buildingLaw);
    heightCheck.sources = envelopeRules['street-height'].sources;
    const frontCheck = check('front', 'Street setback', above(frontDistance, frontSetback), metres(frontDistance),
      `Modeled minimum of ${metres(frontSetback)} inside the frontage, applying the street-width tier${allAround > 0 ? ` and ${metres(allAround)} all-around clearance` : ''}.${frontTierNeedsHeight ? ` ${allAroundRule} Confirm the applicable tier with the measured height.` : ''}`, sources.nationalStreetLaw);
    if (frontCheck.status === 'pass' && frontTierNeedsHeight) frontCheck.status = 'review';
    frontCheck.sources = streetSources;

    const checks: Check[] = [
      check('zone', 'Yo.7-10 coverage', true, 'Inside mapped zone', 'The outline is inside the BMA zone polygon.', sources.zoning),
      ...(condoAccess ? condoChecks(storeys, buildingHeight, footprintArea, condoAccess) : [{ ...check('scope', 'Residential study scope', below(floorArea, profileFloorArea), `${storeys} ${storeys === 1 ? 'storey' : 'storeys'}, ${area(floorArea)}`,
        apartments ? 'App study limits: below 23 m and 2,000 m²; from 15 m, at most 1,000 m². These keep the study below high-rise and large-building classifications, which are not universal development prohibitions.'
          : 'App study limits: up to 2 storeys, 8 m and 300 m². These are discretionary modeling limits, not legal development maxima.',
        apartments ? sources.classificationLaw : '#study-scope'),
      sources: apartments ? [
        { label: 'Bangkok ordinance §5(101), large-building classification', href: sources.classificationLaw },
        { label: 'Bangkok ordinance §5(110), high-rise classification', href: sources.highRiseLaw },
        { label: 'App study scope', href: '#study-scope' },
      ] : [{ label: 'App study scope', href: '#study-scope' }] }]),
      ...(compactAccess ? [frontageCheck(compactAccess)] : []),
      check('lot', 'Footprint inside plot', outsideArea <= areaTolerance, `${area(outsideArea)} outside`, 'All proposed floor plates stay within the plot.', sources.plan),
      check('far', 'Floor area ratio', below(floorArea, maxFloorArea), `${number(floorArea / plotArea)} : 1`, `Maximum 5 : 1 (${area(maxFloorArea)} for this plot).${taller ? ' The study counts every modeled floor in scheme FAR.' : ''}`, sources.planningRatios),
      { ...check('open', 'Qualifying open space', above(openArea, minimumOpen), area(openArea),
        `At least ${area(minimumOpen)}: ${conceptOpenSpaceTests.map((test) => `${test.label} = ${area(test.requiredArea)}${test.governs ? ' (governs)' : ''}`).join('; ')}.`, sources.openSpaceLaw),
      sources: conceptOpenSpaceTests.map((test) => test.source) },
      plantingWater > areaTolerance ? reviewMappedWater(plantCheck, `${area(plantedArea)} dry · ${area(plantingWater)} mapped water excluded`,
        'Verify the surveyed water boundary and the available permeable ground.') : plantCheck,
      frontCheck,
      check('private', 'Private-edge clearance', above(sideDistance, privateSetback), metres(sideDistance), `At least ${metres(privateSetback)} for the modeled façades with openings.`, sources.sideLaw),
      heightCheck,
      {
        ...review('special-building', 'Special building review', `${formatStudyHeight(buildingHeight)} modeled roof deck · highest point unverified`,
          'A height of more than 15 m from road level to the highest point triggers special-building classification. Check spans over 10 m and other structural triggers. §7 requires calculations with the special-building permit application.', sources.classificationLaw),
        sources: [
          { label: 'Bangkok ordinance §5(7), road datum and highest point', href: sources.heightDatumLaw },
          { label: 'Bangkok ordinance §5(107)(c), special-building classification', href: sources.classificationLaw },
          { label: 'Bangkok ordinance §7, permit calculations', href: sources.buildingPermitLaw },
        ],
      },
    ];

    if (fourStoreyCompact && buildingHeight <= highRiseHeight) {
      const nationalEscapeLaw = `${sources.nationalLaw}#page=6`;
      checks.push({
        ...review('fire-egress', 'Fire escape and discharge', 'Stair and exit plans required',
          'For buildings of four or more storeys and up to 23 m, Ministerial Regulation 55 §27 requires at least one fire-resistant escape stair in addition to the normal stair, with an unobstructed route to it. Verify the stair, enclosure, exits and discharge on the plans.', nationalEscapeLaw),
        sources: [
          { label: 'Ministerial Regulation 55 §27', href: nationalEscapeLaw },
          { label: 'Bangkok ordinance §§42–46', href: sources.fireStairsLaw },
        ],
      });
    }

    if (apartments && layout.lane) {
      const parkingCount = layout.bays.length;
      const localLane = layout.lane.map(toLocal);
      const lane = bounds(localLane);
      const width = lane.right - lane.left;
      const opening = frontageOpening(localStreet, lane.left, lane.right);
      const middle = (lane.left + lane.right) / 2;
      const driveway = toWorld(frontageOpening(localStreet, middle, middle)[0]);
      const mappedDistance = siteReview.mapCoverage === 'complete'
        ? Math.min(...roadJunctions.map((junction) => length(minus(junction, driveway)))) : Infinity;
      const junctionValue = Number.isFinite(mappedDistance)
        ? `About ${number(mappedDistance, 1)} m to the nearest mapped junction` : 'Junction location unverified';
      const requiredAisle = parkingAisle(opening, lane.top);
      const continuous = lane.left >= -epsilon && lane.right <= frontageLength + epsilon
        && contains(ringRegion(localLane), requiredAisle)
        && contains(plot, layout.lane) && layout.bays.every((bay) => {
          const stall = bounds(bay.map(toLocal));
          return (Math.abs(stall.right - lane.left) <= epsilon || Math.abs(stall.left - lane.right) <= epsilon)
            && stall.bottom >= lane.bottom - epsilon && stall.top <= lane.top + epsilon;
        });
      const areaMinimum = parkingBayMinimum(true, floorArea, 0);
      const parking = units === null
        ? check('parking', 'Parking provision · gross-area minimum', parkingCount >= areaMinimum,
          `${parkingCount} bays provided · ${areaMinimum} by area`,
          'One 2.4 × 5 m bay per 120 m² of gross area, rounded up. The unit schedule can require more.', sources.parkingCountLaw)
        : check('parking', 'Parking provision', parkingCount === units && above(floorArea, units * 60),
          `${parkingCount} bays, ${units} units`, 'One 2.4 × 5 m bay per modeled unit of at least 60 m².', sources.parkingLaw);
      const wetBays = waterOverlap.length ? layout.bays.map((bay) => mappedWaterArea(ringRegion(bay))).filter((size) => size > areaTolerance) : [];
      const parkingWater = wetBays.reduce((total, size) => total + size, 0);
      const access = check('access', 'Driveway and aisle width', above(width, aisleWidth) && continuous && (parkingCount < 15 || roadWidth >= 6),
        `${metres(width)} aisle, ${metres(roadWidth)} road`,
        'Continuous 6 m lane from frontage to each bay. At 15+ bays, frontage width must also be at least 6 m. See the separate public-road continuation check.', sources.parkingAisleLaw);
      const aisleWater = mappedWaterArea(ringRegion(layout.lane));
      checks.push(
        wetBays.length ? reviewMappedWater(parking,
          `${parkingCount - wetBays.length} of ${parkingCount} modeled bays on dry ground · ${area(parkingWater)} overlaps mapped water`,
          `Confirm the surveyed water boundary and how the required ${units ?? areaMinimum} bays will be provided.`) : parking,
        aisleWater > areaTolerance ? reviewMappedWater(access, `${access.value} · ${area(aisleWater)} of aisle overlaps mapped water`,
          'Verify the surveyed water boundary and a dry aisle or approved crossing.') : access,
        {
          ...review('junction-clearance', 'Driveway junction clearance', junctionValue,
            `Keep the driveway centreline outside the public junction and at least ${junctionClearance} m from the start of the curb curve or corner. The BMA centreline distance is approximate. Survey the actual curb point and confirm clearance.`, sources.accessLaw),
          sources: [
            { label: 'Bangkok ordinance §89', href: sources.accessLaw },
            { label: 'BMA mapped road centrelines', href: sources.basemap },
          ],
        },
        {
          ...review('bridge-approach', 'Bridge approach clearance', 'Bridge approach unverified',
            'Where §91 applies, keep the driveway centreline off the bridge approach and at least 50 m from its end. Survey the approach end and slope and confirm whether an exception applies.', sources.accessLaw),
          sources: [{ label: 'Bangkok ordinance §91', href: sources.accessLaw }],
        },
      );
      const continuationRequired = parkingCount >= 15;
      if (continuationRequired || units === null) {
        const continuationDocumented = continuationRequired && roadFiled;
        checks.push({
          id: 'road-continuation', label: 'Public-road continuation', status: continuationDocumented ? 'pass' : 'review',
          value: continuationRequired ? continuationDocumented ? 'Filed 6–8 m route to 30 m Lat Phrao Road' : 'Scenario route unverified'
            : `Conditional on the final parking schedule · ${metres(roadWidth)} frontage`,
          requirement: continuationRequired
            ? 'At 15+ bays, the public access road must be at least 6 m wide and continue to a wider public road. The 2018 district letter supports the filed frontage and route. Edited plots, frontages or widths need separate evidence.'
            : `If the final unit schedule requires 15 or more bays, the continuous public approach must be at least 6 m wide and lead to a wider public road.${roadWidth < 6 ? ' The modeled frontage falls short of that width.' : ''}`,
          source: sources.accessLaw, sources: [
            { label: 'Bangkok ordinance §90', href: sources.accessLaw },
            { label: 'District route and road-width letter', href: sources.road },
          ],
        });
      }
    }
    if ((apartments && !layout.lane) || checks.some(({ status }) => status === 'fail')) return null;

    if (siteReview.waterNearby) {
      const footprintWater = mappedWaterArea(building);
      const footprintWaterDistance = regionClearance(building, context.water);
      checks.push({
        id: 'water-overlap', label: 'Water boundary and setback', status: 'review',
        value: footprintWater > areaTolerance ? `${area(footprintWater)} of footprint overlaps mapped water`
          : `${metres(footprintWaterDistance ?? siteReview.waterDistance ?? 0)} from footprint to mapped water`,
        requirement: `${parcelFiled ? 'The condo filing identifies a fishing pond south of the site. ' : ''}Confirm the legal boundary, public-water status and classification to determine whether a 3 m, 6 m or 12 m setback applies. The 12 m proximity screen flags nearby water for review.`,
        source: sources.waterLaw, sources: [
          { label: 'Ministerial Regulation 55 §42', href: sources.waterLaw },
          { label: 'Mapped water, BMA basemap', href: sources.basemap },
          ...(parcelFiled ? [{ label: 'ONEP monitoring report, neighboring land uses', href: sources.condoMonitoring }] : []),
        ],
      });
    }
    if (siteReview.mapCoverage !== 'complete') {
      checks.push({
        id: 'map-coverage', label: 'BMA map coverage', status: 'review',
        value: siteReview.mapCoverage === 'outside' ? 'Outside extract' : 'Partial coverage',
        requirement: 'Verify surrounding buildings, roads and water beyond the loaded map extent.', source: sources.basemap,
      });
    }
    checks.push({
      id: 'survey', label: 'Survey and road alignment', status: 'review',
      value: roadFiled ? 'Plan-derived parcel, filed 6 m road width'
        : parcelFiled ? `Plan-derived parcel, scenario ${metres(roadWidth)} road${frontage === 0 ? '' : ' and frontage'}` : 'Scenario parcel, frontage and road',
      requirement: `Confirm cadastral corners and both legal road edges. Verify the actual road level and the highest building points, including rooftop structures, against the §49 street height plane.${taller ? ' Also confirm the construction-ground-to-roof-deck measurement for the 23 m classification threshold.' : ''}`,
      source: sources.road,
      sources: [
        { label: 'District frontage letter', href: sources.road },
        { label: 'Bangkok ordinance §49', href: sources.buildingLaw },
        { label: 'Bangkok ordinance §5(7), road datum and highest point', href: sources.heightDatumLaw },
      ],
    });
    checks.push({
      id: 'full-allowance', label: 'Full regulatory allowance', status: 'review', value: 'Unresolved beyond study scope',
      requirement: base.fullAllowance.explanation, source: '#study-scope', sources: [
        { label: 'App study scope', href: '#study-scope' },
        { label: '2013 Bangkok plan §14(11)', href: sources.planningLaw },
        ...(parcelFiled ? [{ label: '2018 BMA planning letter for deed 3128', href: sources.zoning }] : []),
      ],
    });

    const available = componentContaining(subtract(buildGround, layout.paving), building);
    if (!contains(available, footprint)) return null;
    const connectedArea = areaOf(available);
    const parkingLimit = taller ? layout.bays.length * largeBuildingParkingAreaPerBay / storeys : Infinity;
    const cap = footprintCap(plotArea, Math.min(connectedArea, parkingLimit), pavement, storeys, profileFloorArea);
    // Court-based examples use the checked plate. A larger street-facing
    // Compact example must still qualify on its own frontage geometry.
    const grown = taller || compactAccess?.kind === 'court' ? building : growEnvelope(building, available, cap.area);
    const allocated = compactAccess?.kind === 'street' && grown !== building && frontageFor?.(grown[0][0].map(toLocal))?.kind !== 'street'
      ? building : grown;
    const allocatedArea = areaOf(allocated);
    const reservedOpen = taller ? open : subtract(plot, allocated);
    const plantable = taller ? planting : plantingGround(reservedOpen, layout.paving).dry;
    const allowedOpenArea = areaOf(reservedOpen);
    const minimumPlantedArea = allowedOpenArea * 0.5;
    const budgetLimits = cap.governs.map((id) => id === 'layout' && parkingLimit <= connectedArea + areaTolerance
      ? 'Surface parking' : envelopeRules[id].name);
    const placementLimits = (taller || fourStoreyCompact) && cap.area - allocatedArea > 0.1;
    const limitingRule = placementLimits ? 'Fitted layout and street access' : budgetLimits.join(' + ');
    const allowance: MassingAllowance = {
      region: allocated,
      planting: areaSlice(plantable, minimumPlantedArea + 0.015, origin, inward),
      footprintArea: allocatedArea,
      floorArea: allocatedArea * storeys,
      height: buildingHeight,
      openArea: allowedOpenArea,
      minimumOpenArea: minimumOpenArea(plotArea, allocatedArea, storeys),
      openSpaceTests: openSpaceTests(plotArea, allocatedArea, storeys),
      minimumPlantedArea,
      limitingRule,
    };
    const exampleFrontPoint = nearestToStreet(allocated.flat(2));
    const exampleFront = depthOf(exampleFrontPoint);
    function spatialRule(id: 'street-setback' | 'private-setback' | 'street-height', example: RuleReading, concept: RuleReading): RuleResult {
      return { ...explanation.rules[id], example, concept };
    }
    function quantityRule(id: FootprintRuleId, example: RuleReading, concept: RuleReading): RuleResult {
      return { status: cap.governs.includes(id) ? 'governs' : 'headroom', footprintLimit: cap.limits[id], example, concept };
    }
    const rules: RuleResults = {
      'street-setback': spatialRule('street-setback', streetSetbackReading(exampleFront, allowance.floorArea), streetSetbackReading(frontDistance, floorArea)),
      'private-setback': spatialRule('private-setback', reading(privateSetback, privateClearance(allocated), 'minimum'), reading(privateSetback, sideDistance, 'minimum')),
      'street-height': spatialRule('street-height', streetHeightReading(heightAt(exampleFront)), streetHeight),
      far: quantityRule('far', reading(maxFloorArea, allowance.floorArea), reading(maxFloorArea, floorArea)),
      'open-space': quantityRule('open-space', reading(allowance.minimumOpenArea, allowedOpenArea, 'minimum'), reading(minimumOpen, openArea, 'minimum')),
      planting: quantityRule('planting', reading(minimumPlantedArea, areaOf(plantable), 'minimum'), reading(0.5 * openArea, plantedArea, 'minimum')),
      'study-limit': quantityRule('study-limit', reading(profileFloorArea, allowance.floorArea), reading(profileFloorArea, floorArea)),
      layout: quantityRule('layout', reading(cap.limits.layout, allocatedArea), reading(cap.limits.layout, footprintArea)),
    };
    rules['open-space'].sources = conceptOpenSpaceTests.map((test) => test.source);
    if (placementLimits) {
      for (const id of cap.governs) rules[id].status = 'headroom';
      rules.layout.status = 'governs';
    }
    if (taller) {
      const layoutNotes = [`Connected area after paving is ${area(connectedArea)}. ${layout.bays.length} modeled bays support up to ${area(parkingLimit * storeys)} GFA before the unit schedule review.`];
      if (placementLimits) {
        layoutNotes.push(condoAccess?.kind === 'court' && condoAccess.water
          ? 'The modeled court requires verification of the water boundary and usable connection.'
          : 'The displayed plate also fits the modeled street-facing façade or connected front court.');
      }
      for (const basis of ['example', 'concept'] as const) rules.layout[basis].notes = layoutNotes;
      rules.layout.sources = [
        { label: 'Bangkok ordinance §§84–85', href: sources.parkingCountLaw },
        { label: 'Bangkok ordinance §52(6)', href: sources.openSpaceLaw },
        { label: 'Bangkok ordinance §53', href: sources.frontCourtLaw },
      ];
    }
    const conceptExplanation: ConceptExplanation = {
      rules, governs: placementLimits ? ['layout'] : cap.governs, footprintLimit: cap.area, layoutArea: available,
      openGround: open, exampleOpenGround: reservedOpen, examplePlanting: plantable,
      heightViews: { example: roofHeightView(exampleFrontPoint), concept: roofHeightView(frontPoint) },
    };

    return {
      id: design.id, name: design.name, description: design.description, footprint, storeys, floorArea,
      height: buildingHeight, footprintArea, openArea, plantedArea, far: floorArea / plotArea,
      units, paving: layout.paving, planting, parking: layout.bays, accessLane: layout.lane,
      checks, openSpaceTests: conceptOpenSpaceTests, allowance, explanation: conceptExplanation,
    };
  }

  function toWorldLayout(layout: ParkingLayout): ParkingLayout {
    return {
      lane: layout.lane?.map(toWorld) ?? null, bays: layout.bays.map((bay) => bay.map(toWorld)),
      paving: layout.paving.map((polygon) => polygon.map((ring) => ring.map(toWorld))),
    };
  }

  const localPlot = ringRegion(localParcel);
  const layoutsFor = parkingLayoutSearch(localPlot, localStreet);
  const localWater = taller || fourStoreyCompact ? waterOverlap.map((polygon) => polygon.map((ring) => ring.map(toLocal))) : [];
  const courtLayoutsPerBayCount = 8;

  function courtGround() {
    // Reprojection can round the streetward edge toward the road. Clip to the inward grid line.
    const fittingDepth = Math.ceil(groundStartDepth * grid - 1e-8) / grid;
    return intersect(buildGround.map((polygon) => polygon.map((ring) => ring.map(toLocal))),
      halfPlane([0, 0], [0, 1], fittingDepth));
  }

  function retainCourtLayout(layouts: ParkingLayoutWithReach[], layout: ParkingLayoutWithReach, groundEnd: number) {
    const end = layout.lane[layout.lane.length - 1][1];
    if (layout.aisleEndLimit <= end || end + courtDepth + 2.7 > groundEnd) return;
    if (layouts.length >= courtLayoutsPerBayCount && layout.aisleEndLimit <= layouts[courtLayoutsPerBayCount - 1].aisleEndLimit) return;
    // Keep the longest continuous reaches, preserving enumeration order on ties.
    const aheadOf = layouts.findIndex((aisle) => layout.aisleEndLimit > aisle.aisleEndLimit);
    if (aheadOf === -1) layouts.push(layout);
    else layouts.splice(aheadOf, 0, layout);
    if (layouts.length > courtLayoutsPerBayCount) layouts.pop();
  }

  function fitExtendedCourt(
    layout: ParkingLayoutWithReach, localGround: Region, minimum: number, maximum: number, units: Concept['units'], plateScale = 1,
  ): Concept[] {
    const lane = bounds(layout.lane);
    const pavement = areaOf(layout.paving);
    const cap = Math.min(maximum, plotArea - 2 * pavement) - 0.03;
    if (cap < minimum) return [];
    const width = lane.right - lane.left;
    const bayBounds = layout.bays.map(bounds);
    const opening = layout.lane.slice(0, -2);
    function limitAtFront(front: number) {
      const end = front - courtDepth;
      if (end <= lane.top || end > layout.aisleEndLimit) return 0;
      return plotArea - 2 * (pavement + width * (end - lane.top)) - 0.03;
    }
    function connectCourt(plate: Ring, water?: Region) {
      const end = bounds(plate).bottom - courtDepth;
      const accessLane = parkingAisle(opening, end);
      const access = condoFrontage(plate, localPlot, accessLane, bayBounds, localStreet, water);
      return access?.kind === 'court' ? { access, accessLane, end } : null;
    }

    // The minimum extension reaches the court's front edge and leaves the plate clear.
    const rear = intersect(localGround, halfPlane([0, 0], [0, 1], lane.top + courtDepth));
    const accepts = (trial: Ring) => connectCourt(trial) !== null;
    const plates = units === null
      ? [{ design: condoDesign, footprint: fitCondoPlate(rear, minimum, cap, lane, accepts, limitAtFront) }]
      : fitPlates(rear, minimum, cap, plateScale, accepts, limitAtFront);
    return plates.flatMap(({ design, footprint }) => {
      const court = footprint && connectCourt(footprint, localWater);
      if (!footprint || !court) return [];
      const extension = rectangle(lane.left, lane.top, lane.right, court.end);
      const paving = combine([layout.paving, ringRegion(extension)]);
      const worldLayout = toWorldLayout({ lane: court.accessLane, bays: layout.bays, paving });
      const fit = candidate(design, footprint.map(toWorld), worldLayout, units, units === null ? court.access : undefined);
      return fit ? [fit] : [];
    });
  }

  if (taller) {
    const classificationMinimum = largeBuildingAreaThreshold(buildingHeight);
    const minimumPlate = (classificationMinimum + 0.02) / storeys;
    const maximumPlate = Math.min(geometricArea, maxFloorArea / storeys, openSpaceCoverageLimit, profileFloorArea / storeys);
    if (maximumPlate < minimumPlate) {
      return { ...result, message: `At ${formatStudyHeight(buildingHeight)}, the setbacks, street-height plane and area budgets leave too little room for a large-building plate.` };
    }
    const minimumBays = parkingBayMinimum(true, minimumPlate * storeys, 0);
    const maximumBays = Math.min(surfaceBayUpperBound(localPlot), parkingBayMinimum(true, maximumPlate * storeys, 0), roadWidth < 6 ? 14 : Infinity);
    const localGround = courtGround();
    const groundEnd = bounds(localGround.flat(2)).top;
    const courtLayouts: { layout: ParkingLayoutWithReach; maximum: number }[] = [];
    let placed: Concept | null = null;
    let foundAisle = false;

    function tryLayout(layout: ParkingLayout, maximum: number, laterRows = false) {
      const accessLane = layout.lane;
      if (!accessLane) return null;
      foundAisle = true;
      const minimum = Math.max(minimumPlate, (placed?.footprintArea ?? 0) + 0.002);
      const plantingCap = plotArea - 2 * areaOf(layout.paving);
      if (Math.min(maximum, plantingCap) - 0.03 < minimum) return null;
      const available = subtract(localGround, layout.paving);
      const cap = Math.min(maximum, plantingCap, areaOf(available)) - 0.03;
      if (cap < minimum) return null;
      const lane = bounds(accessLane);
      const bayBounds = layout.bays.map(bounds);
      const frontageFor = (plate: Ring, water?: Region) => condoFrontage(plate, localPlot, accessLane, bayBounds, localStreet, water);
      const accepts = (trial: Ring) => {
        const access = frontageFor(trial);
        return laterRows ? access?.kind === 'street' : access !== null;
      };
      const plate = laterRows ? fitCondoPlateNearStreet(available, minimum, cap, lane, frontageLength, accepts)
        : fitCondoPlate(available, minimum, cap, lane, accepts);
      const access = plate && frontageFor(plate, localWater);
      return plate && access ? candidate(condoDesign, plate.map(toWorld), toWorldLayout(layout), null, access) : null;
    }

    for (let bays = maximumBays; bays >= minimumBays; bays--) {
      const parkingPlate = bays * largeBuildingParkingAreaPerBay / storeys;
      const largestWithBays = Math.min(maximumPlate, parkingPlate);
      if (placed && largestWithBays <= placed.footprintArea + 0.03) break;
      const longestAisles: ParkingLayoutWithReach[] = [];
      for (const layout of layoutsFor(bays)) {
        placed = tryLayout(layout, largestWithBays) ?? placed;
        if (!placed) retainCourtLayout(longestAisles, layout, groundEnd);
        // A later offset or stall split can be the first usable frontage.
        // Stop at the area bound after allowing for the fitting margin.
        if (placed && placed.footprintArea >= largestWithBays - 0.05) break;
      }
      courtLayouts.push(...longestAisles.map((layout) => ({ layout, maximum: largestWithBays })));
    }

    if (!placed && foundAisle) {
      const ground = bounds(localGround.flat(2));
      const nearStreet = ground.bottom <= 20 ? intersect(localGround,
        ringRegion(rectangle(ground.left, ground.bottom, ground.right, 20 + epsilon))) : [];
      const { left, right } = bounds(nearStreet.flat(2));
      // A plate within the street-facing reach is at most three times as deep
      // as it is wide. The span of all near-street ground bounds that width.
      const streetWidth = nearStreet.length ? right - left + epsilon : 0;
      const streetPlateCap = Math.min(maximumPlate, 3 * streetWidth ** 2);
      const streetBayCap = Math.min(maximumBays, parkingBayMinimum(true, streetPlateCap * storeys, 0));
      // Bound the added work at each bay count and stop once the parking cap
      // for the remaining counts cannot improve the checked plate.
      for (let bays = streetBayCap; bays >= minimumBays; bays--) {
        const largestWithBays = Math.min(streetPlateCap, bays * largeBuildingParkingAreaPerBay / storeys);
        if (largestWithBays < minimumPlate) break;
        if (placed && largestWithBays <= placed.footprintArea + 0.03) break;
        const budget = { maximum: (plotArea - minimumPlate - 0.03) / 2, target: (plotArea - largestWithBays) / 2 };
        let attempts = 0;
        for (const layout of layoutsFor(bays, budget)) {
          placed = tryLayout(layout, largestWithBays, true) ?? placed;
          if ((placed && placed.footprintArea >= largestWithBays - 0.05) || ++attempts >= 24) break;
        }
      }
    }
    if (!placed) {
      let minimum = minimumPlate;
      for (const { layout, maximum } of courtLayouts) {
        const [fit] = fitExtendedCourt(layout, localGround, minimum, maximum, null);
        if (fit) {
          placed = fit;
          minimum = fit.footprintArea + 0.002;
        }
        if (placed && placed.footprintArea >= maximum - 0.05) break;
      }
    }
    if (!placed) {
      const message = minimumBays >= 15 && roadWidth < 6
        ? 'The modeled road is below 6 m. The required parking count needs a 6 m public approach to a wider road.'
        : !foundAisle ? `The search found no continuous 6 m drive aisle with at least ${minimumBays} surface bays at this frontage.`
          : 'The search found no qualifying large-building plate with surface parking and a street-facing façade or connected front court.';
      return { ...result, message };
    }
    return {
      ...result, status: 'ready', concepts: [placed], buildableArea: placed.footprintArea,
      envelope: [{ region: placed.allowance.region, roof: 'scope', height: placed.height }],
    };
  }

  const concepts = new Map<Concept['id'], Concept>();
  const compactCourtLayouts: ParkingLayoutWithReach[] = [];
  const compactGroundEnd = fourStoreyCompact ? Math.max(...buildGround.flat(2).map(depthOf)) : 0;
  const requestedScale = scale * (apartments ? 1 : 0.42);
  if (geometryFiled) {
    const units = apartments ? 4 * storeys : 1;
    for (const design of designs) {
      const center: Point = [...design.center];
      const footprint = design.footprint.map((point) => plus(center, multiply(minus(point, center), requestedScale)));
      const placed = candidate(design, footprint, apartments ? filedParking(design, units) : noParking, units);
      if (placed) concepts.set(placed.id, placed);
    }
  }

  function fit(layout: ParkingLayout, units: number, roadward = false) {
    const worldLayout = toWorldLayout(layout);
    const available = subtract(buildGround, worldLayout.paving);
    const cap = footprintCap(plotArea, areaOf(available), areaOf(worldLayout.paving), storeys, profileFloorArea);
    const localAvailable = available.map((polygon) => polygon.map((ring) => ring.map(toLocal)));
    const minimum = apartments ? units * 60 / storeys : 30;
    const frontageFor = roadward && layout.lane ? compactFrontageFor(layout.lane, layout.bays) : undefined;
    const acceptsRoadward = frontageFor ? (plate: Ring) => frontageFor(plate) !== null : undefined;
    for (const { design, footprint } of fitPlates(localAvailable, minimum, cap.area - 0.03, requestedScale, acceptsRoadward)) {
      if (concepts.has(design.id)) continue;
      const placed = candidate(design, footprint.map(toWorld), worldLayout, units);
      if (placed) concepts.set(placed.id, placed);
    }
  }

  function fitApartments(roadward = false) {
    const groundArea = areaOf(buildGround);
    for (let perFloor = 4; perFloor >= 1 && concepts.size < 2; perFloor--) {
      const units = perFloor * storeys;
      if (units >= 15 && roadWidth < 6) continue;
      if (groundArea < perFloor * 60) continue;
      const longestAisles = fourStoreyCompact && !roadward ? [] as ParkingLayoutWithReach[] : null;
      for (const layout of layoutsFor(units)) {
        fit(layout, units, roadward);
        if (concepts.size === 2) break;
        if (longestAisles) retainCourtLayout(longestAisles, layout, compactGroundEnd);
      }
      if (longestAisles) compactCourtLayouts.push(...longestAisles);
    }
  }

  if (concepts.size < 2) {
    if (apartments) {
      fitApartments();
      // Keep qualifying centered layouts. For missing four-storey concepts,
      // try the roadward edges of the same bounded box search with the frontage gate.
      if (fourStoreyCompact && concepts.size < 2) fitApartments(true);
      if (concepts.size < 2 && compactCourtLayouts.length) {
        const localGround = courtGround();
        const maximum = Math.min(maxFloorArea / storeys, openSpaceCoverageLimit, profileFloorArea / storeys);
        for (const layout of compactCourtLayouts) {
          const units = layout.bays.length;
          for (const fit of fitExtendedCourt(layout, localGround, units * 60 / storeys, maximum, units, requestedScale)) {
            if (!concepts.has(fit.id)) concepts.set(fit.id, fit);
          }
          if (concepts.size === 2) break;
        }
      }
    } else {
      fit(noParking, 1);
    }
  }

  const fitted = designs.flatMap(({ id }) => concepts.get(id) ?? []);
  const first = fitted[0]?.allowance;
  const message = fitted.length < 2
    ? fitted.length === 1
      ? 'One concept fits. A second fitting layout could not be found for these inputs.'
      : fourStoreyCompact
        ? 'The search found no four-storey apartment layout with parking and a qualifying street-facing façade or connected front court with a continuous 6 m approach.'
        : apartments
          ? 'No concept was found with a fitting plate and a continuous 6 m parking aisle at this frontage.'
          : 'No detached-house concept was found for this outline and height.'
    : undefined;
  return {
    ...result, status: first ? 'ready' : 'no-fit', message, concepts: fitted,
    buildableArea: first?.footprintArea ?? result.buildableArea,
    envelope: first ? [{ region: first.region, roof: 'scope', height: first.height }] : [],
  };
}

export function evaluate(input: Scenario): Evaluation {
  const residential = evaluateStudy(input);
  if (residential.status === 'outside-zone') return { ...residential, tallerCondo: residential };
  if (input.use === 'house') {
    return { ...residential, tallerCondo: {
      ...residential, status: 'outside-profile', message: 'Taller Condo is available for apartment scenarios.',
      profileFloorArea: null, openSpaceCoverageLimit: null, heightLimit: null, frontSetback: null, privateSetback: null,
      setbackRegion: [], buildableArea: null, explanation: null, envelope: [], concepts: [],
    } };
  }

  const floorHeight = condoTarget.roofHeight / condoTarget.storeys;
  const target = evaluateStudy({ ...input, storeys: condoTarget.storeys, floorHeight }, true);
  if (target.status === 'ready') return { ...residential, tallerCondo: target };
  for (let storeys = condoTarget.storeys - 1; storeys >= condoTarget.minimumStoreys; storeys--) {
    const alternative = evaluateStudy({ ...input, storeys, floorHeight }, true);
    if (alternative.status === 'ready') return { ...residential, tallerCondo: alternative };
  }
  return { ...residential, tallerCondo: {
    ...target,
    message: `No study fit from ${condoTarget.minimumStoreys} to ${condoTarget.storeys} storeys. At the eight-storey target: ${target.message ?? 'No fitting large-building layout was found.'}`,
  } };
}
