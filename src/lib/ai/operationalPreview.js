import { fetchAiContext } from './aiContextService';
import { analyzeProductionContext } from './aiInsightService';

// A report preview is a consultation. Persisting a job and recording delivery
// remain separate, explicit operations in the existing report request flow.
export async function readOperationalPreview({ user, startDate, endDate, cells }) {
  if (!startDate || !endDate || startDate > endDate || !Array.isArray(cells) || !cells.length) {
    throw new Error('Selecione um período válido e uma célula autorizada.');
  }
  const context = await fetchAiContext({ startDate, endDate, cells }, user);
  const activity = [...context.entries, ...context.occurrences, ...context.qualityNonconformities];
  const ids = new Set(activity.map(row => row.lot_id).filter(Boolean));
  const codes = new Set(activity.map(row => row.lot_code).filter(Boolean));
  const lots = context.lots.filter(lot => ids.has(lot.id) || codes.has(lot.lot_code));
  const scoped = { ...context, lots };
  return {
    mode: 'preview', title: 'Relatório Operacional — Produção e Eficiência',
    reportType: 'production_summary', format: 'pdf', filters: context.filters,
    generatedAt: context.generatedAt, generatedBy: user.name || user.email || '',
    options: { includeCharts: true, includeLots: true, includeRecommendations: true, includeOccurrences: true },
    context: scoped, analysis: analyzeProductionContext(scoped),
  };
}
