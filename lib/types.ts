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
}

export interface Concept {
  id: 'courtyard' | 'garden';
  name: string;
  description: string;
  footprint: Ring;
  floorArea: number;
  height: number;
  footprintArea: number;
  openArea: number;
  plantedArea: number;
  far: number;
  units: number;
  paving: Region;
  planting: Region;
  parking: Ring[];
  accessLane: Ring | null;
  checks: Check[];
  allowance: MassingAllowance;
}

export interface MassingAllowance {
  region: Region;
  planting: Region;
  footprintArea: number;
  floorArea: number;
  height: number;
  openArea: number;
  minimumOpenArea: number;
  minimumPlantedArea: number;
  limitingRule: string;
}

export type EnvelopeBand =
  | { region: Region; roof: 'street' }
  | { region: Region; roof: 'scope'; height: number };

export interface SiteReview {
  waterOverlap: Region;
  waterOverlapArea: number;
  mapCoverage: 'complete' | 'partial' | 'outside';
}

export interface Evaluation {
  status: 'ready' | 'outside-zone' | 'outside-profile' | 'no-fit';
  message?: string;
  area: number;
  maxFloorArea: number | null;
  profileFloorArea: number | null;
  openSpaceCoverageLimit: number | null;
  frontageLength: number;
  frontSetback: number | null;
  privateSetback: number | null;
  buildableArea: number | null;
  heightLimit: number | null;
  setbackRegion: Region;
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

export interface ContextBuilding {
  id: number;
  shape: Region;
  height: number | null;
  subject?: boolean;
}

export interface SiteContext {
  buildings: ContextBuilding[];
  roadAreas: Region;
  roadLines: Ring[];
  roadEdges: Ring[];
  water: Region;
  zone: Region;
  coverage: Ring;
}
