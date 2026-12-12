export type Point = [number, number];
export type Ring = Point[];
export type Polygon = Ring[];
export type Region = Polygon[];

export type BuildingUse = 'apartments' | 'house';

export interface Scenario {
  parcel: Ring;
  frontage: number;
  roadWidth: number;
  use: BuildingUse;
  storeys: number;
  floorHeight: number;
  scale: number;
}

export interface Check {
  id: string;
  label: string;
  status: 'pass' | 'fail' | 'review';
  value: string;
  requirement: string;
  source?: string;
  sources?: SourceReference[];
}

export interface SourceReference {
  label: string;
  href: string;
}

export interface OpenSpaceTest {
  id: 'lot' | 'gfa' | 'largest-floor';
  label: string;
  ratio: number;
  basisArea: number;
  requiredArea: number;
  governs: boolean;
  source: SourceReference;
}

export interface Concept {
  id: 'courtyard' | 'taller-condo' | 'garden';
  name: string;
  description: string;
  footprint: Ring;
  storeys: number;
  floorArea: number;
  height: number;
  footprintArea: number;
  openArea: number;
  plantedArea: number;
  far: number;
  units: number | null;
  paving: Region;
  planting: Region;
  parking: Ring[];
  accessLane: Ring | null;
  checks: Check[];
  openSpaceTests: OpenSpaceTest[];
  allowance: MassingAllowance;
  explanation: ConceptExplanation;
}

export type SpatialRuleId = 'street-setback' | 'private-setback' | 'street-height';
export type FootprintRuleId = 'layout' | 'far' | 'open-space' | 'planting' | 'study-limit';
export type EnvelopeRuleId = SpatialRuleId | FootprintRuleId;
export type RuleBasis = 'example' | 'concept';
export type RuleStatus = 'shapes' | 'governs' | 'headroom' | 'unavailable';

export interface RuleReading {
  limit: number | null;
  used: number | null;
  margin: number | null;
  notes?: string[];
}

export interface RuleResult {
  status: RuleStatus;
  footprintLimit: number | null;
  example: RuleReading;
  concept: RuleReading;
  sources?: SourceReference[];
}

export type RuleResults = Record<EnvelopeRuleId, RuleResult>;
export type ElevatedPoint = [x: number, y: number, height: number];
export type HeightPlane = [ElevatedPoint, ElevatedPoint, ElevatedPoint, ElevatedPoint];
export type ElevatedLine = [ElevatedPoint, ElevatedPoint];

export interface EnvelopeExplanation {
  storeys: number;
  selectedHeight: number;
  geometricArea: number;
  streetStrip: Region;
  privateStrip: Region;
  heightPlane: HeightPlane;
  heightCut: ElevatedLine | null;
  rules: RuleResults;
}

export interface ConceptExplanation {
  rules: RuleResults;
  governs: FootprintRuleId[];
  footprintLimit: number;
  layoutArea: Region;
  openGround: Region;
  exampleOpenGround: Region;
  examplePlanting: Region;
  heightViews: Record<RuleBasis, { plane: HeightPlane; clearance: ElevatedLine }>;
}

export interface MassingAllowance {
  region: Region;
  planting: Region;
  footprintArea: number;
  floorArea: number;
  height: number;
  openArea: number;
  minimumOpenArea: number;
  openSpaceTests: OpenSpaceTest[];
  minimumPlantedArea: number;
  limitingRule: string;
}

export type EnvelopeBand =
  | { region: Region; roof: 'street' }
  | { region: Region; roof: 'scope'; height: number };

export interface SiteReview {
  waterOverlap: Region;
  waterOverlapArea: number;
  waterNearby: boolean;
  waterDistance: number | null;
  waterReviewDistance: number;
  mapCoverage: 'complete' | 'partial' | 'outside';
}

export interface StudyEvaluation {
  status: 'ready' | 'outside-zone' | 'outside-profile' | 'no-fit';
  message?: string;
  area: number;
  maxFloorArea: number | null;
  fullAllowance: {
    status: 'unresolved';
    floorArea: null;
    height: null;
    explanation: string;
  };
  profileFloorArea: number | null;
  openSpaceCoverageLimit: number | null;
  frontageLength: number;
  frontSetback: number | null;
  privateSetback: number | null;
  buildableArea: number | null;
  heightLimit: number | null;
  setbackRegion: Region;
  explanation: EnvelopeExplanation | null;
  siteReview: SiteReview;
  mode: 'filed' | 'scenario';
  road: {
    near: [Point, Point];
    far: [Point, Point];
    inward: Point;
  };
  envelope: EnvelopeBand[];
  concepts: Concept[];
}

export interface Evaluation extends StudyEvaluation {
  tallerCondo: StudyEvaluation;
}

export interface ContextBuilding {
  id: number;
  shape: Region;
  height: number | null;
  storeys?: number;
  subject?: boolean;
}

export interface MapContext {
  buildings: ContextBuilding[];
  roadAreas: Region;
  roadLines: Ring[];
  roadEdges: Ring[];
  water: Region;
  coverage: Ring;
}

export interface SiteContext extends MapContext {
  zone: Region;
}
