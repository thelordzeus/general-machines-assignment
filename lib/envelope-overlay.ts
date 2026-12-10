import { envelopeRules } from './envelope-rules';
import type { Concept, ElevatedLine, EnvelopeRuleId, HeightPlane, Region, RuleBasis, StudyEvaluation } from './types';

interface OverlayStyle {
  label: string;
  color: string;
}

export type RuleOverlay = OverlayStyle & (
  | { kind: 'ground'; region: Region }
  | { kind: 'floors'; region: Region; height: number; storeys: number }
  | { kind: 'height'; plane: HeightPlane; cut: ElevatedLine | null; clearance: ElevatedLine | null; road: StudyEvaluation['road']['far'] }
);

export function ruleOverlay(id: EnvelopeRuleId, basis: RuleBasis, evaluation: StudyEvaluation, concept: Concept | null): RuleOverlay | null {
  const shape = evaluation.explanation;
  if (!shape) return null;
  const label = envelopeRules[id].highlight;
  switch (id) {
    case 'street-setback':
    case 'private-setback': {
      const region = id === 'street-setback' ? shape.streetStrip : shape.privateStrip;
      return region.length ? { kind: 'ground', region, color: '#efbc82', label } : null;
    }
    case 'street-height': {
      const view = concept?.explanation.heightViews[basis];
      return {
        kind: 'height', plane: view?.plane ?? shape.heightPlane, clearance: view?.clearance ?? null,
        cut: shape.heightCut, road: evaluation.road.far, color: '#d3b8ed', label,
      };
    }
    case 'open-space':
      return concept && { kind: 'ground', region: basis === 'example' ? concept.explanation.exampleOpenGround : concept.explanation.openGround, color: '#9cceae', label };
    case 'planting':
      return concept && { kind: 'ground', region: basis === 'example' ? concept.explanation.examplePlanting : concept.planting, color: '#b9da8d', label };
    case 'layout':
      return concept && { kind: 'ground', region: concept.explanation.layoutArea, color: '#78cbc2', label };
    case 'far':
    case 'study-limit':
      return concept && {
        kind: 'floors', color: '#8be5d8', label,
        region: basis === 'example' ? concept.allowance.region : [[concept.footprint]],
        height: basis === 'example' ? concept.allowance.height : concept.height, storeys: shape.storeys,
      };
  }
}
