import { buildPareto } from '@/lib/paretoMetrics';
import { formatMetric } from '@/lib/operationalAnalysis';
const empty = (subject) => [{ id: 'empty', title: 'Sem dados neste recorte', evidence: `Não há ${subject} nos filtros selecionados.`, action: 'Confira período e célula antes de concluir que não houve ocorrências.' }];
const count = value => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;

// Local, deterministic suggestions over the page snapshot; no external AI or requests.
export function qualityPageInsights(metrics = {}) {
  if (!metrics.totalNCs && !metrics.approvedReadings && !metrics.rejectedReadings) return empty('registros de qualidade');
  const result = [];
  const top = metrics.paretoData?.[0];
  if (top?.count > 0) result.push({ id: 'defect', title: `Defeito prioritário: ${top.defect}`, evidence: `${formatMetric(top.count)} unidade(s) não conforme(s), ${formatMetric(top.percentage)}% da quantidade registrada no recorte.`, action: 'Revise os registros desse defeito e as categorias 6M; a concentração não confirma a causa raiz.' });
  if (count(metrics.openNCs)) result.push({ id: 'open', title: 'Não conformidades em aberto', evidence: `${count(metrics.openNCs)} NC(s) aberta(s), incluindo ${count(metrics.criticalNCs)} de severidade alta ou crítica.`, action: 'Priorize a contenção dos casos críticos e confira responsável, prazo, evidência e eficácia das ações 5W2H.' });
  if (count(metrics.approvedReadings) + count(metrics.rejectedReadings)) result.push({ id: 'readings', title: 'Reprovações nas leituras de qualidade', evidence: `${count(metrics.rejectedReadings)} leitura(s) reprovada(s); taxa de reprovação de ${formatMetric(metrics.rejectionRate)}%.`, action: 'Compare os registros por célula e etapa. Leituras reprovadas e quantidade de defeitos são bases diferentes.' });
  if (!result.length) result.push({ id: 'closed', title: 'Registros de qualidade encerrados', evidence: `${count(metrics.totalNCs)} NC(s) no recorte e nenhuma em aberto.`, action: 'Confira as evidências de eficácia e acompanhe a recorrência antes de considerar o problema resolvido.' });
  return result;
}

export function occurrencePageInsights(occurrences = []) {
  if (!occurrences.length) return empty('ocorrências');
  const rows = occurrences.map(o => ({ ...o, downtime: count(o.downtime) }));
  const total = rows.reduce((sum, o) => sum + o.downtime, 0);
  const result = [{ id: 'summary', title: 'Impacto das ocorrências', evidence: `${rows.length} ocorrência(s) e ${formatMetric(total)} minuto(s) registrados.`, action: 'Confira os apontamentos: paradas simultâneas podem se sobrepor e essa soma não representa tempo único de fábrica parada.' }];
  const top = buildPareto(rows)[0];
  if (total > 0) result.push({ id: 'reason', title: `Maior impacto: ${top.reason}`, evidence: `${formatMetric(top.value)} minuto(s), ${formatMetric(top.value / total * 100)}% dos minutos registrados.`, action: 'Investigue os registros desse motivo e defina uma ação com responsável e prazo; duração não confirma a causa raiz.' });
  else result.push({ id: 'missing-time', title: 'Duração sem base para priorização', evidence: 'As ocorrências do recorte não têm minutos positivos registrados.', action: 'Confira as durações antes de comparar perdas por motivo.' });
  const frequency = buildPareto(rows.map(o => ({ ...o, records: 1 })), 'records')[0];
  result.push({ id: 'frequency', title: `Motivo mais frequente: ${frequency.reason}`, evidence: `${frequency.value} de ${rows.length} ocorrência(s).`, action: 'Compare frequência e duração para distinguir recorrência de maior impacto.' });
  return result;
}
