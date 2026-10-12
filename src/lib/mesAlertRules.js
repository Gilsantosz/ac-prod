// The diagnostic and its explanation use the same stage thresholds.
export const MES_RETENTION_RULES = Object.freeze([
  { stage: 'cut', label: 'Corte', hours: 4 },
  { stage: 'edge', label: 'Bordo', hours: 8 },
  { stage: 'drill', label: 'Furação', hours: 8 },
  { stage: 'cnc', label: 'Usinagem CNC', hours: 8 },
  { stage: 'joinery', label: 'Marcenaria', hours: 12 },
  { stage: 'separation', label: 'Separação', hours: 12 },
]);

export function mesRetentionLimitHours(canonicalStage) {
  // Preserve the legacy aliases too; the diagnostic excludes these stages.
  if (canonicalStage === 'packaging') return 8;
  if (canonicalStage === 'shipping') return 24;
  return MES_RETENTION_RULES.find(rule => rule.stage === canonicalStage)?.hours || 12;
}
