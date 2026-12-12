import { envelopeRuleIds } from './envelope-rules';

export const usageOptOutCookie = 'soi62_usage_opt_out';

export const usageActions = [
  'page-view',
  'view-3d', 'edit-plot', 'explore', 'return-to-site',
  'draw-plot', 'undo-corner', 'finish-outline', 'cancel-drawing',
  'zoom-in', 'zoom-out', 'reset-view', 'show-details', 'hide-details', 'toggle-details',
  'panel-envelope', 'panel-design-inputs', 'panel-concepts', 'panel-sources',
  'reset-inputs', 'insert-corner', 'remove-corner',
  'concept-courtyard', 'concept-taller-condo', 'concept-garden',
  'combined-rules', 'study-example', 'selected-concept',
  ...envelopeRuleIds.map((rule) => `rule-${rule}` as const),
] as const;
