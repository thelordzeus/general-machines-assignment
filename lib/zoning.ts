import { z } from 'zod';
import contextJSON from '@/data/site-context.json';
import { areaTolerance, combine, contains, expand, intersect, subtract } from './clipping';
import { envelopeRules, footprintRuleIds, formatStudyHeight } from './envelope-rules';
import { aisleWidth, designs, filedParking, fitPlates, frontageOpening, noParking, parkingAisle, parkingLayouts } from './fitting';
import type { Design, ParkingLayout } from './fitting';
import {
  areaOf, bounds, dot, edges, frontageRun, halfPlane, isSimpleParcel, length, maxCoordinate, maxParcelCorners,
  minus, multiply, plus, ringRegion, segmentClearance, setbackBuffer, signedArea,
} from './geometry';
import { isFiledParcel, site, sources } from './site';
import type {
  Check, Concept, ConceptExplanation, ElevatedPoint, EnvelopeExplanation, Evaluation, FootprintRuleId, HeightPlane,
  MassingAllowance, OpenSpaceTest, Point, Region, Ring, RuleReading, RuleResult, RuleResults, Scenario, SiteContext,
  SourceReference,
} from './types';

const context = contextJSON as SiteContext;
const epsilon = 0.001;
const minimumLotOpenRatio = 0.3;
const farRatio = 5;
const streetHeightSlope = 2;
const waterReviewDistance = 12;
const dimensions = z.number().min(-maxCoordinate).max(maxCoordinate);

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

export function evaluate(input: Scenario): Evaluation {
  const { parcel, frontage, roadWidth, use, storeys, floorHeight, scale } = input;
  const signed = signedArea(parcel);
  const plotArea = Math.abs(signed);
  const apartments = use === 'apartments';
  const buildingHeight = storeys * floorHeight;
  const plot = ringRegion(parcel);
  const waterOverlap = intersect(plot, context.water);
  const waterOverlapArea = areaOf(waterOverlap);
  const waterDistance = regionClearance(plot, context.water);
  const mapExtent = ringRegion(context.coverage);
  const outsideMap = areaOf(subtract(plot, mapExtent));
  const siteReview: Evaluation['siteReview'] = {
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
  const road: Evaluation['road'] = {
    near: [a, b],
    far: [plus(a, multiply(inward, -roadWidth)), plus(b, multiply(inward, -roadWidth))],
    inward,
  };
  const base: Evaluation = {
    status: 'no-fit', area: plotArea, frontageLength, road, maxFloorArea: null, profileFloorArea: null, openSpaceCoverageLimit: null,
    fullAllowance: {
      status: 'unresolved', floorArea: null, height: null,
      explanation: 'The full regulatory allowance is unresolved. This study models small residential concepts only. Larger and high-rise building classes and project-specific approvals need further evaluation. The FAR budget alone does not establish achievable floor area or height.',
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
  const profileFloorArea = apartments ? buildingHeight >= 15 ? 1_000 : 1_999.99 : 300;
  const profileHeight = apartments ? 22.99 : 8;
  if (!below(buildingHeight, profileHeight) || (!apartments && storeys > 2)) {
    return {
      ...base, status: 'outside-profile', maxFloorArea, profileFloorArea, openSpaceCoverageLimit, heightLimit: profileHeight,
      message: 'This height or storey count is outside the supported residential profile.',
    };
  }

  const privateSetback = storeys >= 3 || buildingHeight > 9 ? 3 : 2;
  const allAround = buildingHeight > 15 ? 2 : apartments ? 1 : 0;
  const tallerBuilding = storeys > 2 || buildingHeight > 8;
  const streetTier = streetSetbackTier(roadWidth, tallerBuilding);
  const frontSetback = Math.max(allAround, streetTier.minimum);
  const streetSources: SourceReference[] = [
    { label: 'Ministerial Regulation 55 §41', href: sources.nationalStreetLaw },
    { label: 'Bangkok ordinance §50', href: sources.streetSetbackLaw },
    ...(allAround > 0 ? [{ label: 'Bangkok ordinance §55 (all-around clearance)', href: sources.sideLaw }] : []),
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
      const clearance = `Bangkok ordinance §55 requires ${metres(allAround)} of clearance all around ${threshold}. The modeled roof is ${formatStudyHeight(buildingHeight)}.`;
      notes.push(allAround > streetTier.minimum ? `${clearance} This sets the modeled frontage minimum at ${metres(allAround)}.` : clearance);
    }
    return { ...reading(frontSetback, used, 'minimum'), notes };
  }

  const privateEdges = sides.filter((_, i) => !streetEdges.has(i));
  const privateBands = combine(privateEdges.map(([p, q]) => setbackBuffer(p, q, privateSetback)));
  const frontSpace = halfPlane(origin, inward, frontSetback);
  const heightDepth = buildingHeight / streetHeightSlope - roadWidth;
  const roofSpace = halfPlane(origin, inward, Math.max(frontSetback, heightDepth));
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
      'street-height': pendingRule(null, null, frontageShapes && heightDepth + epsilon >= frontSetback ? 'shapes' : 'headroom'),
      far: pendingRule(maxFloorArea, maxFloorArea / storeys),
      'open-space': pendingRule(minimumOpenArea(plotArea, 0, storeys), openSpaceCoverageLimit),
      planting: pendingRule(null),
      'study-limit': pendingRule(profileFloorArea, profileFloorArea / storeys),
      layout: pendingRule(null),
    },
  };
  explanation.rules['open-space'].sources = openSpaceTests(plotArea, 0, storeys).map((test) => test.source);
  const result: Evaluation = {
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

  function candidate(design: Design, footprint: Ring, layout: ParkingLayout, units: number): Concept | null {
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
    const planting = subtract(open, layout.paving);
    const openArea = areaOf(open);
    const plantedArea = areaOf(planting);
    const minimumOpen = minimumOpenArea(plotArea, footprintArea, storeys);
    const conceptOpenSpaceTests = openSpaceTests(plotArea, footprintArea, storeys);
    const roofLimit = heightAt(frontDistance);

    const checks: Check[] = [
      check('zone', 'Yo.7-10 coverage', true, 'Inside mapped zone', 'The outline is inside the BMA zone polygon.', sources.zoning),
      { ...check('scope', 'Residential study scope', below(floorArea, profileFloorArea), `${storeys} ${storeys === 1 ? 'storey' : 'storeys'}, ${area(floorArea)}`,
        apartments ? 'App study limits: below 23 m and 2,000 m²; from 15 m, at most 1,000 m². These keep the study below high-rise and large-building classifications, which are not universal development prohibitions.'
          : 'App study limits: up to 2 storeys, 8 m and 300 m². These are discretionary modeling limits, not legal development maxima.',
        apartments ? sources.classificationLaw : '#study-scope'),
      sources: apartments ? [
        { label: 'Bangkok ordinance §5(101), large-building classification', href: sources.classificationLaw },
        { label: 'Bangkok ordinance §5(110), high-rise classification', href: sources.highRiseLaw },
        { label: 'App study scope', href: '#study-scope' },
      ] : [{ label: 'App study scope', href: '#study-scope' }] },
      check('lot', 'Footprint inside plot', outsideArea <= areaTolerance, `${area(outsideArea)} outside`, 'All proposed floor plates stay within the plot.', sources.plan),
      check('far', 'Floor area ratio', below(floorArea, maxFloorArea), `${number(floorArea / plotArea)} : 1`, `Maximum 5 : 1 (${area(maxFloorArea)} for this plot).`, sources.planningRatios),
      { ...check('open', 'Qualifying open space', above(openArea, minimumOpen), area(openArea),
        `At least ${area(minimumOpen)}: ${conceptOpenSpaceTests.map((test) => `${test.label} = ${area(test.requiredArea)}${test.governs ? ' (governs)' : ''}`).join('; ')}.`, sources.openSpaceLaw),
      sources: conceptOpenSpaceTests.map((test) => test.source) },
      check('plant', 'Permeable planting', above(plantedArea, 0.5 * openArea), area(plantedArea), `At least 50% of provided open space (${area(0.5 * openArea)}).`, sources.planningRatios),
      { ...check('front', 'Street setback', above(frontDistance, frontSetback), metres(frontDistance),
        `At least ${metres(frontSetback)} inside the modeled frontage, applying the street-width tier${allAround > 0 ? ` and ${metres(allAround)} all-around clearance` : ''}.`, sources.nationalStreetLaw),
      sources: streetSources },
      check('private', 'Private-edge clearance', above(sideDistance, privateSetback), metres(sideDistance), `At least ${metres(privateSetback)} for the modeled façades with openings.`, sources.sideLaw),
      check('height', 'Street height plane', below(buildingHeight, roofLimit), metres(buildingHeight), `Maximum ${metres(roofLimit)} at the closest roof point to the opposite modeled road edge.`, sources.buildingLaw),
    ];

    if (apartments && layout.lane) {
      const localLane = layout.lane.map(toLocal);
      const lane = bounds(localLane);
      const width = lane.right - lane.left;
      const opening = frontageOpening(localStreet, lane.left, lane.right);
      const requiredAisle = parkingAisle(opening, lane.top);
      const continuous = lane.left >= -epsilon && lane.right <= frontageLength + epsilon
        && contains(ringRegion(localLane), requiredAisle)
        && contains(plot, layout.lane) && layout.bays.every((bay) => {
          const stall = bounds(bay.map(toLocal));
          return (Math.abs(stall.right - lane.left) <= epsilon || Math.abs(stall.left - lane.right) <= epsilon)
            && stall.bottom >= lane.bottom - epsilon && stall.top <= lane.top + epsilon;
        });
      checks.push(
        check('parking', 'Parking provision', layout.bays.length === units && above(floorArea, units * 60),
          `${layout.bays.length} bays, ${units} units`, 'One 2.4 × 5 m bay per modeled unit of at least 60 m².', sources.parkingLaw),
        check('access', 'Driveway and aisle width', above(width, aisleWidth) && continuous && (units < 15 || roadWidth >= 6),
          `${metres(width)} aisle, ${metres(roadWidth)} road`, 'Continuous 6 m lane from frontage to each bay. At 15+ bays, frontage width must also be at least 6 m; the public-road continuation is checked separately.', sources.accessLaw),
      );
      if (units >= 15) {
        checks.push({
          id: 'road-continuation', label: 'Public-road continuation', status: roadFiled ? 'pass' : 'review',
          value: roadFiled ? 'Filed 6–8 m route to 30 m Lat Phrao Road' : 'Scenario route unverified',
          requirement: 'At 15+ bays, the public access road must be at least 6 m wide and continue to a wider public road. The 2018 district letter supports the filed frontage and route; edited plots, frontages or widths need separate evidence.',
          source: sources.accessLaw, sources: [
            { label: 'Bangkok ordinance §90', href: sources.accessLaw },
            { label: 'District route and road-width letter', href: sources.road },
          ],
        });
      }
    }
    if ((apartments && !layout.lane) || checks.some(({ status }) => status === 'fail')) return null;

    if (siteReview.waterNearby) {
      const footprintWater = areaOf(intersect(building, siteReview.waterOverlap));
      const footprintWaterDistance = regionClearance(building, context.water);
      checks.push({
        id: 'water-overlap', label: 'Water boundary and setback', status: 'review',
        value: footprintWater > areaTolerance ? `${area(footprintWater)} of footprint overlaps mapped water`
          : `${metres(footprintWaterDistance ?? siteReview.waterDistance ?? 0)} from footprint to mapped water`,
        requirement: 'Nearby mapped water needs verification of public-water status, legal boundary and classification before selecting any applicable 3 m, 6 m or 12 m setback. The 12 m proximity screen is a review trigger, not a statutory failure.',
        source: sources.waterLaw, sources: [
          { label: 'Ministerial Regulation 55 §42', href: sources.waterLaw },
          { label: 'Mapped water, BMA basemap', href: sources.basemap },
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
      requirement: 'Confirm cadastral corners, legal road edges and the height datum against survey control.', source: sources.road,
    });
    checks.push({
      id: 'full-allowance', label: 'Full regulatory allowance', status: 'review', value: 'Unresolved beyond study scope',
      requirement: base.fullAllowance.explanation, source: '#study-scope',
    });

    const available = componentContaining(subtract(buildGround, layout.paving), building);
    if (!contains(available, footprint)) return null;
    const cap = footprintCap(plotArea, areaOf(available), pavement, storeys, profileFloorArea);
    const allocated = growEnvelope(building, available, cap.area);
    const allocatedArea = areaOf(allocated);
    const reservedOpen = subtract(plot, allocated);
    const plantable = subtract(reservedOpen, layout.paving);
    const allowedOpenArea = areaOf(reservedOpen);
    const minimumPlantedArea = allowedOpenArea * 0.5;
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
      limitingRule: cap.governs.map((id) => envelopeRules[id].name).join(' + '),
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
      'street-height': spatialRule('street-height', reading(heightAt(exampleFront), buildingHeight), reading(roofLimit, buildingHeight)),
      far: quantityRule('far', reading(maxFloorArea, allowance.floorArea), reading(maxFloorArea, floorArea)),
      'open-space': quantityRule('open-space', reading(allowance.minimumOpenArea, allowedOpenArea, 'minimum'), reading(minimumOpen, openArea, 'minimum')),
      planting: quantityRule('planting', reading(minimumPlantedArea, areaOf(plantable), 'minimum'), reading(0.5 * openArea, plantedArea, 'minimum')),
      'study-limit': quantityRule('study-limit', reading(profileFloorArea, allowance.floorArea), reading(profileFloorArea, floorArea)),
      layout: quantityRule('layout', reading(cap.limits.layout, allocatedArea), reading(cap.limits.layout, footprintArea)),
    };
    rules['open-space'].sources = conceptOpenSpaceTests.map((test) => test.source);
    const conceptExplanation: ConceptExplanation = {
      rules, governs: cap.governs, footprintLimit: cap.area, layoutArea: available,
      openGround: open, exampleOpenGround: reservedOpen, examplePlanting: plantable,
      heightViews: { example: roofHeightView(exampleFrontPoint), concept: roofHeightView(frontPoint) },
    };

    return {
      id: design.id, name: design.name, description: design.description, footprint, floorArea,
      height: buildingHeight, footprintArea, openArea, plantedArea, far: floorArea / plotArea,
      units, paving: layout.paving, planting, parking: layout.bays, accessLane: layout.lane,
      checks, openSpaceTests: conceptOpenSpaceTests, allowance, explanation: conceptExplanation,
    };
  }

  const concepts = new Map<Concept['id'], Concept>();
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

  const localPlot = ringRegion(parcel.map(toLocal));
  function fit(layout: ParkingLayout, units: number) {
    const worldLayout: ParkingLayout = {
      lane: layout.lane?.map(toWorld) ?? null, bays: layout.bays.map((bay) => bay.map(toWorld)),
      paving: layout.paving.map((polygon) => polygon.map((ring) => ring.map(toWorld))),
    };
    const available = subtract(buildGround, worldLayout.paving);
    const cap = footprintCap(plotArea, areaOf(available), areaOf(worldLayout.paving), storeys, profileFloorArea);
    const localAvailable = available.map((polygon) => polygon.map((ring) => ring.map(toLocal)));
    const minimum = apartments ? units * 60 / storeys : 30;
    for (const { design, footprint } of fitPlates(localAvailable, minimum, cap.area - 0.03, requestedScale)) {
      if (concepts.has(design.id)) continue;
      const placed = candidate(design, footprint.map(toWorld), worldLayout, units);
      if (placed) concepts.set(placed.id, placed);
    }
  }

  if (concepts.size < 2) {
    if (apartments) {
      for (let perFloor = 4; perFloor >= 1 && concepts.size < 2; perFloor--) {
        const units = perFloor * storeys;
        if (units >= 15 && roadWidth < 6) continue;
        if (areaOf(buildGround) < perFloor * 60) continue;
        for (const layout of parkingLayouts(localPlot, localStreet, units)) {
          fit(layout, units);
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
