import { createReportDefinition } from '@/lib/reports/reportDefinition';

/** Export the same reconciled rows on screen, preserving unavailable values. */
export function createGoalSummaryReport({ date, period, shift, cell, summary, generatedBy = '' }) {
  const convert = row => ({ ...row, attainment: row.efficiencyTarget == null ? null : row.efficiencyTarget / 100 });
  const columns = [
    { key: 'cell', label: 'Célula', type: 'text', width: 24 },
    { key: 'shift', label: 'Turno', type: 'text', width: 16 },
    { key: 'unitLabel', label: 'Unidade', type: 'text', width: 14 },
    { key: 'capacity', label: 'Capacidade', type: 'number', width: 16 },
    { key: 'target', label: 'Meta vigente', type: 'number', width: 16 },
    { key: 'realized', label: 'Realizado', type: 'number', width: 16 },
    { key: 'differenceTarget', label: 'Diferença da meta', type: 'number', width: 20 },
    { key: 'attainment', label: 'Atingimento', type: 'percentage', width: 16 },
    { key: 'scrap', label: 'Refugo apontado', type: 'number', width: 18 },
    { key: 'good', label: 'Produção boa', type: 'number', width: 18 },
    { key: 'downtime', label: 'Paradas (min)', type: 'duration', width: 16 },
  ];
  return createReportDefinition({
    id: 'resumo-diario', title: period?.title || 'Resumo Diário de Produção',
    subtitle: period?.label || date, generatedBy, generatedAt: new Date().toISOString(),
    period: { from: period?.from || date, to: period?.to || date },
    filters: { Turnos: shift?.join(', ') || 'Nenhum', Células: cell?.join(', ') || 'Todas as autorizadas' },
    summary: (summary?.totalsByUnit || []).flatMap(row => [
      { key: `production-${row.metric_unit}`, label: `Realizado (${row.unitLabel})`, value: row.realized, format: 'number' },
      { key: `goal-${row.metric_unit}`, label: `Meta (${row.unitLabel})`, value: row.target, format: 'number' },
      { key: `attainment-${row.metric_unit}`, label: `Atingimento (${row.unitLabel})`, value: row.efficiencyTarget == null ? null : row.efficiencyTarget / 100, format: 'percentage' },
    ]),
    tables: [
      { id: 'daily-detail', title: 'Produção por célula, turno e unidade', sheet: 'data', primary: true, columns, rows: (summary?.byCellShift || []).map(convert) },
      { id: 'daily-cells', title: 'Consolidado por célula e unidade', sheet: 'analysis', columns: columns.filter(c => c.key !== 'shift'), rows: (summary?.byCell || []).map(convert) },
      { id: 'daily-shifts', title: 'Consolidado por turno e unidade', sheet: 'analysis', columns: columns.filter(c => c.key !== 'cell'), rows: (summary?.byShift || []).map(convert) },
      { id: 'daily-units', title: 'Totais por unidade', sheet: 'analysis', columns: columns.filter(c => !['cell', 'shift'].includes(c.key)), rows: (summary?.totalsByUnit || []).map(convert) },
    ],
    metadata: { source: 'production_daily_goals', methodology: ['Metas vigentes por data/célula/turno/unidade e calendário; mesma base do Painel e da Gamificação. Uma meta por turno, não por apontamento.', 'Unidades físicas não são somadas entre si. Percentuais sem base comparável permanecem indisponíveis.'] },
  });
}
