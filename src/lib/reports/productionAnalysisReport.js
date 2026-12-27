import { productionEntryOriginLabel, productionOriginLabel } from '@/lib/productionOrigin';
import { isAuditedCompletionEntry } from '@/lib/productionMetrics';
import { buildDashboardGoalAnalysis, aggregateFlowTotals, goalStatusLabel } from '@/lib/dashboardGoalAnalysis';
import { getUnitLabel } from '@/lib/productionUnitRules';
import { unitTotalLabel } from '@/lib/flowTotals';
import { buildOperationalAnalysis, aggregateAnalysis, ratio, hasUnreportedProductionFacts } from '@/lib/operationalAnalysis';
import { createReportDefinition } from '@/lib/reports/reportDefinition';
import { buildMetricComparison } from '@/lib/reports/reportPeriodComparison';
import { formatDatePtBr } from '@/lib/reports/reportDataUtils';

const METRIC_COLUMNS = [
  { key: 'unitLabel', label: 'Unidade', type: 'text', width: 14 },
  { key: 'produced', label: 'Produzido', type: 'number', width: 16 },
  { key: 'target', label: 'Meta', type: 'number', width: 16 },
  { key: 'attainment', label: 'Atingimento', type: 'percentage', width: 16 },
  { key: 'gap', label: 'Saldo para meta', type: 'number', width: 18 },
  { key: 'scrap', label: 'Refugo', type: 'number', width: 14 },
  { key: 'scrapRate', label: 'Taxa de refugo', type: 'percentage', width: 16 },
  { key: 'downtime', label: 'Parada (min)', type: 'duration', width: 17 },
];
const fractions = (row) => ({ ...row, attainment: row.attainment == null ? null : row.attainment / 100,
  scrapRate: row.scrapRate == null ? null : row.scrapRate / 100 });

export function createProductionAnalysisReport(snapshot, { generatedBy = '', includeInsights = true } = {}) {
  if (!snapshot?.period) throw new Error('Snapshot de produção inválido.');
  const analysis = snapshot.goalContext ? buildDashboardGoalAnalysis(snapshot.entries || [], snapshot.goalContext.goals || [], { ...snapshot.goalContext, period: snapshot.period, filters: snapshot.filters, includeInsights }) : buildOperationalAnalysis(snapshot.entries || [], snapshot.comparisonPeriod ? snapshot.comparisonEntries || [] : [], { includeInsights });
  if (snapshot.goalContext && snapshot.comparisonPeriod) {
    // Resolve the prior period against the same full history at its own dates,
    // never apply the current target/unit retroactively to the comparison.
    const prior = buildDashboardGoalAnalysis(snapshot.comparisonEntries || [], snapshot.goalContext.goals || [], {
      ...snapshot.goalContext, period: snapshot.comparisonPeriod, filters: snapshot.filters, includeInsights,
    });
    analysis.previousUnits = prior.units;
  }
  const { entries, cells, units, previousUnits } = analysis;
  const comparisons = [];
  const summary = [];
  units.forEach((unit) => {
    const prev = previousUnits.find((p) => p.key === unit.key);
    for (const [metric, label, format, mode, lowerIsBetter] of [
      ['produced', 'Produzido', 'number', 'percent', false],
      ['target', 'Meta', 'number', 'percent', false],
      ['attainment', 'Atingimento', 'percentage', 'points', false],
      ['scrapRate', 'Refugo', 'percentage', 'points', true],
    ]) {
      const key = `${metric}-${unit.key}`;
      const divisor = format === 'percentage' ? 100 : 1;
      summary.push({ key, label: `${label} · ${unitTotalLabel(unit)}`, value: unit[metric] == null || (metric === 'produced' && unit.measurementPending && !unit.count) ? null : unit[metric] / divisor,
        previous: prev?.[metric] == null ? null : prev[metric] / divisor, format, lowerIsBetter });
      if (prev && unit[metric] != null && prev[metric] != null) comparisons.push(buildMetricComparison({ key, label,
        current: unit[metric], previous: prev[metric], mode, lowerIsBetter }));
    }
  });
  summary.push({ key: 'downtime', label: 'Paradas registradas', value: analysis.downtime,
    previous: previousUnits.length && !previousUnits.some(row => row.downtime === null) ? previousUnits.reduce((sum, r) => sum + r.downtime, 0) : null, format: 'duration', lowerIsBetter: true });
  const hasExternal = entries.some(isAuditedCompletionEntry);
  const dataRows = entries.map((entry) => fractions({ ...entry,
    ...(entry.source === 'manual_daily_report' ? { hour: 'Não informada no relatório', scrap: null, downtime: null } : {}),
    source_label: entry.source === 'admin_production_confirmation' ? 'Encerramento administrativo (hora da confirmação)' : entry.source === 'official_missing_csv' ? 'Conclusão por CSV oficial (hora da conciliação)' : productionEntryOriginLabel(entry),
    ...(isAuditedCompletionEntry(entry) ? { scrap: null, downtime: null } : {}),
    attainment: ratio(entry.produced, entry.target), scrapRate: hasUnreportedProductionFacts(entry) ? null : ratio(entry.scrap, entry.produced + entry.scrap), gap: entry.target > 0 ? Math.max(0, entry.target - entry.produced) : null }));
  const monthlyRows = units.flatMap((unit) => (analysis.goalBuckets ? aggregateFlowTotals(analysis.goalBuckets.filter((e) => e.metric_unit === unit.key), (e) => e.date.slice(0, 7)) : aggregateAnalysis(entries.filter((e) => e.metric_unit === unit.key), (e) => e.date.slice(0, 7)))
    .map((r) => ({ ...r, unitLabel: unitTotalLabel(r), label: r.key.split('-').reverse().join('/') })).sort((a, b) => a.key.localeCompare(b.key)));
  const charts = units.map((unit) => {
    const rows = monthlyRows.filter((r) => r.metric_unit === unit.key);
    return { id: `volume-${unit.key}`, title: `Produzido × meta · ${unitTotalLabel(unit)}`, type: 'bar', unit: ` ${unit.unitLabel}`,
      categories: rows.map((r) => r.label), series: [
        { name: 'Produzido', color: '#15803d', values: rows.map((r) => r.measurementPending && !r.count ? null : r.produced) },
        { name: 'Meta', color: '#94a3b8', values: rows.map((r) => r.target) },
      ] };
  });
  return createReportDefinition({
    id: 'producao', title: 'Relatório Analítico de Produção',
    subtitle: `Período de ${formatDatePtBr(snapshot.period.from)} a ${formatDatePtBr(snapshot.period.to)}`,
    generatedAt: snapshot.generatedAt, generatedBy, period: snapshot.period, comparisonPeriod: snapshot.comparisonPeriod,
    filters: { ...(snapshot.filters?.origin ? { Origem: snapshot.filters.origin === 'all' ? 'Todos os apontamentos registrados / origens disponíveis' : productionOriginLabel(snapshot.filters.origin) } : {}), Células: !snapshot.filters?.cell || snapshot.filters.cell === 'all' ? 'Todas' : snapshot.filters.cell,
      Turnos: !snapshot.filters?.shift || snapshot.filters.shift === 'all' ? 'Todos' : snapshot.filters.shift,
      ...(snapshot.filters?.metric_unit ? { Unidade: getUnitLabel(snapshot.filters.metric_unit) } : {}) },
    summary, comparisons, charts,
    tables: [
      { id: 'production-data', title: 'Base detalhada de produção válida', sheet: 'data', primary: true, rows: dataRows,
        columns: [
          { key: 'date', label: 'Data', type: 'date', width: 13 },
          { key: 'shift', label: 'Turno', type: 'text', width: 16 },
          { key: 'cell', label: 'Célula', type: 'text', width: 24 },
          { key: 'hour', label: 'Hora', type: 'text', width: 12 },
          { key: 'source_label', label: 'Origem', type: 'text', width: 32, pdf: true },
          ...METRIC_COLUMNS.map((c) => ({ ...c, ...(analysis.goalBuckets && c.key === 'target' ? { label: 'Meta do lançamento (histórica)' } : {}), pdf: ['unitLabel', 'produced', 'target', 'attainment', 'scrap', 'downtime'].includes(c.key) })),
          { key: 'operator', label: 'Operador', type: 'text', width: 24 },
          { key: 'notes', label: 'Observações', type: 'text', width: 40 },
        ].map((c) => ['date', 'cell', 'hour'].includes(c.key) ? { ...c, pdf: true } : c) },
      { id: 'production-by-cell', title: 'Diagnóstico por célula e unidade', sheet: 'analysis',
        columns: [{ key: 'cell', label: 'Célula', type: 'text', width: 24 }, ...METRIC_COLUMNS], rows: cells.map((c) => fractions({ ...c, produced: c.measurementPending && !c.count ? null : c.produced })) },
      { id: 'production-by-month', title: 'Evolução mensal por unidade', sheet: 'analysis',
        columns: [{ key: 'label', label: 'Mês', type: 'text', width: 16 }, ...METRIC_COLUMNS], rows: monthlyRows.map(fractions) },
      ...(analysis.goalBuckets ? [{ id: 'goal-reconciliation', title: 'Conferência de metas vigentes por dia, célula e turno', sheet: 'analysis',
        columns: [{ key: 'date', label: 'Data', type: 'date' }, { key: 'cell', label: 'Célula', type: 'text', width: 22 },
          { key: 'shift', label: 'Turno', type: 'text', width: 16 }, { key: 'unitLabel', label: 'Unidade', type: 'text' },
          { key: 'produced', label: 'Produção medida', type: 'number' }, { key: 'target', label: 'Meta vigente', type: 'number' },
          { key: 'goal_date', label: 'Origem da meta', type: 'date' }, { key: 'goal_status_label', label: 'Vínculo', type: 'text', width: 24 }],
        rows: analysis.goalBuckets.map((b) => ({ ...b, produced: b.count ? b.produced : null, goal_status_label: goalStatusLabel(b.status) })) }] : []),
    ],
    metadata: { source: (analysis.goalBuckets ? 'production_entries + production_daily_goals + workday_calendar' : 'production_entries') + (hasExternal ? ` + ${[...new Set(entries.filter(isAuditedCompletionEntry).map((entry) => entry.source))].join(' + ')} (audit projection)` : ''), generatedAt: snapshot.generatedAt, fetchedRowCount: snapshot.fetchedRowCount,
      rowCount: entries.length, analysis, insights: analysis.insights, methodology: analysis.methodology,
      excludedCount: analysis.excludedCount, monthlyRows },
  });
}
