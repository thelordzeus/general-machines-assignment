import { z } from 'zod';
import { envelopeRuleIds, footprintRuleIds } from './envelope-rules';
import type { Concept, StudyEvaluation } from './types';

const measurement = z.number();
const nullableMeasurement = measurement.nullable();
const storeyCount = z.int().positive();
const point = z.tuple([measurement, measurement]);
const ring = z.array(point).min(3);
const region = z.array(z.array(ring).min(1));
const elevatedPoint = z.tuple([measurement, measurement, measurement]);
const heightPlane = z.tuple([elevatedPoint, elevatedPoint, elevatedPoint, elevatedPoint]);
const elevatedLine = z.tuple([elevatedPoint, elevatedPoint]);
const source = z.object({ label: z.string(), href: z.string() });

const ruleReading = z.object({
  limit: nullableMeasurement, used: nullableMeasurement, margin: nullableMeasurement, notes: z.array(z.string()).optional(),
});
const rules = z.record(z.enum(envelopeRuleIds), z.object({
  status: z.enum(['shapes', 'governs', 'headroom', 'unavailable']),
  footprintLimit: nullableMeasurement, example: ruleReading, concept: ruleReading, sources: z.array(source).optional(),
}));
const openSpaceTests = z.array(z.object({
  id: z.enum(['lot', 'gfa', 'largest-floor']), label: z.string(), ratio: measurement,
  basisArea: measurement, requiredArea: measurement, governs: z.boolean(), source,
}));
const heightView = z.object({ plane: heightPlane, clearance: elevatedLine });
const concept = z.object({
  id: z.enum(['courtyard', 'taller-condo', 'garden']), name: z.string(), description: z.string(),
  footprint: ring, storeys: storeyCount, floorArea: measurement, height: measurement, footprintArea: measurement,
  openArea: measurement, plantedArea: measurement, far: measurement, units: measurement,
  paving: region, planting: region, parking: z.array(ring), accessLane: ring.nullable(),
  checks: z.array(z.object({
    id: z.string(), label: z.string(), status: z.enum(['pass', 'fail', 'review']), value: z.string(),
    requirement: z.string(), source: z.string().optional(), sources: z.array(source).optional(),
  })),
  openSpaceTests,
  allowance: z.object({
    region, planting: region, footprintArea: measurement, floorArea: measurement, height: measurement, openArea: measurement,
    minimumOpenArea: measurement, openSpaceTests, minimumPlantedArea: measurement, limitingRule: z.string(),
  }),
  explanation: z.object({
    rules, governs: z.array(z.enum(footprintRuleIds)), footprintLimit: measurement, layoutArea: region, openGround: region,
    exampleOpenGround: region, examplePlanting: region, heightViews: z.object({ example: heightView, concept: heightView }),
  }),
}) satisfies z.ZodType<Concept>;

const study = z.object({
  status: z.enum(['ready', 'outside-zone', 'outside-profile', 'no-fit']), message: z.string().optional(), area: measurement,
  maxFloorArea: nullableMeasurement, profileFloorArea: nullableMeasurement, openSpaceCoverageLimit: nullableMeasurement,
  frontageLength: measurement, frontSetback: nullableMeasurement, privateSetback: nullableMeasurement,
  buildableArea: nullableMeasurement, heightLimit: nullableMeasurement, setbackRegion: region,
  fullAllowance: z.object({ status: z.literal('unresolved'), floorArea: z.null(), height: z.null(), explanation: z.string() }),
  explanation: z.object({
    storeys: storeyCount, selectedHeight: measurement, geometricArea: measurement, streetStrip: region, privateStrip: region,
    heightPlane, heightCut: elevatedLine.nullable(), rules,
  }).nullable(),
  siteReview: z.object({
    waterOverlap: region, waterOverlapArea: measurement, waterNearby: z.boolean(), waterDistance: nullableMeasurement,
    waterReviewDistance: measurement, mapCoverage: z.enum(['complete', 'partial', 'outside']),
  }),
  mode: z.enum(['filed', 'scenario']),
  road: z.object({ near: z.tuple([point, point]), far: z.tuple([point, point]), inward: point }),
  envelope: z.array(z.discriminatedUnion('roof', [
    z.object({ region, roof: z.literal('street') }),
    z.object({ region, roof: z.literal('scope'), height: measurement }),
  ])),
  concepts: z.array(concept),
}) satisfies z.ZodType<StudyEvaluation>;

const condoStudy = study.extend({ concepts: z.array(concept.extend({ id: z.literal('taller-condo'), units: nullableMeasurement })) })
  .refine(({ status, concepts, explanation }) => status === 'ready' ? concepts.length === 1 && explanation !== null : concepts.length === 0);

const evaluationResponse = study.extend({
  concepts: z.array(concept.extend({ id: z.enum(['courtyard', 'garden']), storeys: storeyCount.optional() })),
  tallerCondo: condoStudy.optional(),
});

export type EvaluationResponse = StudyEvaluation & { tallerCondo?: StudyEvaluation };

export function readEvaluationResponse(payload: unknown, requestedStoreys: number): EvaluationResponse | null {
  const parsed = evaluationResponse.safeParse(payload);
  if (!parsed.success) return null;
  const data = parsed.data;
  // Compact responses from before Taller Condo report storeys at the study level.
  const storeys = data.explanation?.storeys ?? requestedStoreys;
  return { ...data, concepts: data.concepts.map((item) => ({ ...item, storeys: item.storeys ?? storeys })) };
}
