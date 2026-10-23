import { isAuditedCompletionEntry } from '@/lib/productionMetrics';

export const PRODUCTION_ORIGINS = Object.freeze([
  { key: 'all', label: 'Todas as origens' },
  { key: 'manual_reports', label: 'Relatórios manuais' },
  { key: 'manual', label: 'Outras baixas manuais' },
  { key: 'recorded', label: 'Coleta e outros apontamentos' },
  { key: 'external', label: 'CSV e encerramentos administrativos' },
]);
export const normalizeProductionOrigin = value => PRODUCTION_ORIGINS.some(o => o.key === value) ? value : 'all';
export const productionOriginLabel = value => PRODUCTION_ORIGINS.find(o => o.key === normalizeProductionOrigin(value)).label;
export const includesExternalProduction = origin => ['all', 'external'].includes(normalizeProductionOrigin(origin));
export function productionOrigin(entry = {}) {
  if (isAuditedCompletionEntry(entry)) return 'external';
  if (entry.source === 'manual_daily_report') return 'manual_reports';
  if (entry.is_manual === true || ['manual', 'manual_volume'].includes(entry.entry_mode) || ['manual', 'manual_entry', 'manual_quantity', 'aggregate_untraceable', 'manual_untraceable_stage'].includes(entry.source)) return 'manual';
  return 'recorded';
}
export function filterProductionOrigin(entries = [], origin = 'all') {
  const key = normalizeProductionOrigin(origin);
  return key === 'all' ? entries : entries.filter(entry => productionOrigin(entry) === key);
}
export const productionEntryOriginLabel = entry => productionOriginLabel(productionOrigin(entry));
