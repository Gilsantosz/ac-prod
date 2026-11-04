import { fetchAiContext } from './aiContextService';
import { analyzeProductionContext } from './aiInsightService';
import { restrictLotsToActivity, validatePreviewCriteria } from './operationalPreviewScope';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';

// A report preview is a consultation. Persisting a job and recording delivery
// remain separate, explicit operations in the existing report request flow.
export async function readOperationalPreview({ user, sectorId, startDate, endDate, cells }) {
  const sector = getWorkspaceContext();
  const criteria = validatePreviewCriteria({ user, sector, sectorId, startDate, endDate, cells });
  const context = await fetchAiContext(criteria, user);
  if (getWorkspaceContext() !== sector) throw new Error('O setor mudou durante a consulta. Atualize a prévia.');
  const scoped = restrictLotsToActivity(context);
  return {
    mode: 'preview', title: 'Relatório Operacional — Produção e Eficiência',
    reportType: 'production_summary', format: 'pdf', filters: context.filters,
    generatedAt: context.generatedAt, generatedBy: user.name || user.email || '',
    options: { includeCharts: true, includeLots: true, includeRecommendations: true, includeOccurrences: true },
    context: scoped, analysis: analyzeProductionContext(scoped),
  };
}
