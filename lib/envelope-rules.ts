import { sources } from './site';
import type { EnvelopeRuleId, FootprintRuleId, RuleStatus, SourceReference } from './types';

const studyHeightNumber = new Intl.NumberFormat('en', { minimumFractionDigits: 2, maximumFractionDigits: 3 });

export function formatStudyHeight(height: number) {
  const formatted = studyHeightNumber.format(height);
  return height > 15 && formatted === '15.00' ? 'just over 15 m' : `${formatted} m`;
}

export const footprintRuleIds: FootprintRuleId[] = ['layout', 'far', 'open-space', 'planting', 'study-limit'];
export const envelopeRuleIds: EnvelopeRuleId[] = [
  'street-setback', 'private-setback', 'street-height', 'far', 'open-space', 'planting', 'study-limit', 'layout',
];

export const ruleStatusLabel: Record<RuleStatus, string> = {
  shapes: 'Shapes outline',
  governs: 'Governs footprint',
  headroom: 'Room to spare',
  unavailable: 'Awaiting a fit',
};

interface RuleDetails {
  name: string;
  shortName: string;
  unit: string;
  limitLabel: string;
  usedLabel: string;
  source: string;
  sourceLabel: string;
  sources?: SourceReference[];
  highlight: string;
}

export const envelopeRules: Record<EnvelopeRuleId, RuleDetails> = {
  'street-setback': {
    name: 'Street setback', shortName: 'Street setback', unit: 'm', limitLabel: 'Minimum setback', usedLabel: 'Clearance provided',
    source: sources.nationalStreetLaw, sourceLabel: 'Ministerial Regulation 55 §41', highlight: 'Street setback strip',
    sources: [
      { label: 'Ministerial Regulation 55 §41', href: sources.nationalStreetLaw },
      { label: 'Bangkok ordinance §50', href: sources.streetSetbackLaw },
      { label: 'Bangkok ordinance §55', href: sources.sideLaw },
    ],
  },
  'private-setback': {
    name: 'Private-edge setbacks', shortName: 'Private edges', unit: 'm', limitLabel: 'Minimum setback', usedLabel: 'Closest clearance',
    source: sources.sideLaw, sourceLabel: 'Bangkok ordinance §§54–55', highlight: 'Private-edge setback strips',
  },
  'street-height': {
    name: 'Street-height plane', shortName: 'Street height', unit: 'm', limitLabel: 'Modeled plane limit at nearest roof edge', usedLabel: 'Modeled roof deck height',
    source: sources.buildingLaw, sourceLabel: 'Bangkok ordinance §49', highlight: 'Opposite road edge and height plane',
    sources: [
      { label: 'Bangkok ordinance §49', href: sources.buildingLaw },
      { label: 'Bangkok ordinance §5(7), road datum and highest point', href: sources.heightDatumLaw },
    ],
  },
  far: {
    name: 'Floor area ratio', shortName: 'FAR', unit: 'm² GFA', limitLabel: 'Maximum gross floor area', usedLabel: 'Gross floor area used',
    source: sources.planningRatios, sourceLabel: '2013 Bangkok plan §14', highlight: 'Floor plates counted in gross floor area',
  },
  'open-space': {
    name: 'Open space', shortName: 'Open space', unit: 'm²', limitLabel: 'Open ground required', usedLabel: 'Open ground provided',
    source: sources.openSpaceLaw, sourceLabel: 'Bangkok ordinance §52', highlight: 'Open ground',
    sources: [
      { label: 'Bangkok ordinance §52', href: sources.openSpaceLaw },
      { label: '2013 Bangkok plan §14 (6% GFA)', href: sources.planningRatios },
      { label: 'Ministerial Regulation 55 §33', href: sources.nationalOpenSpaceLaw },
    ],
  },
  planting: {
    name: 'Permeable planting', shortName: 'Planting', unit: 'm²', limitLabel: 'Planting required', usedLabel: 'Plantable ground provided',
    source: sources.planningRatios, sourceLabel: '2013 Bangkok plan §14', highlight: 'Permeable planting area',
  },
  'study-limit': {
    name: 'Residential study limit', shortName: 'Study cap', unit: 'm² GFA', limitLabel: 'Modeled gross floor area cap', usedLabel: 'Gross floor area used',
    source: '#study-scope', sourceLabel: 'App study scope', highlight: 'Footprint within the study cap',
  },
  layout: {
    name: 'Connected layout area', shortName: 'Layout area', unit: 'm²', limitLabel: 'Connected ground available', usedLabel: 'Floor plate used',
    source: '#study-scope', sourceLabel: 'App layout method', highlight: 'Ground available after setbacks, height and paving',
  },
};
