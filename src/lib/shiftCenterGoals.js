import { aggregateFlowTotals, aggregateGoalBuckets, buildDashboardGoalAnalysis } from '@/lib/dashboardGoalAnalysis';
import { nextCalendarDate } from '@/lib/dashboardPeriod';
import { withMachineGoalFallback } from '@/lib/machineGoals';
import { isAuditedCompletionEntry } from '@/lib/productionMetrics';

const UNITS = [['pieces', 'Peças'], ['sheets', 'Chapas'], ['meters', 'Metros']];
// Só aparecem quando há meta ou produção nelas: a maioria dos setores não usa.
const EXTRA_UNITS = [['volumes', 'Volumes'], ['covers', 'Capas']];
const key = value => String(value || '').trim().toLocaleLowerCase('pt-BR');

/** Usa a mesma vigência e o mesmo modo de metas do Painel. A meta cadastrada
 * continua visível num dia sem jornada; ela nunca vira atingimento desse dia. */
export function buildShiftCenterGoalAnalysis(entries, context, options) {
  const { period, cells = [], displayCell, ...analysisOptions } = options;
  const physical = entries.filter(entry => !isAuditedCompletionEntry(entry));
  const goals = withMachineGoalFallback(context.goals || [], context.machineGoals || [], {
    startDate: period.from, endDate: nextCalendarDate(period.to),
  }, { cells, entries: physical });
  const common = { ...analysisOptions, period, includeInsights: false };
  const analysis = buildDashboardGoalAnalysis(entries, goals, { ...common, calendar: context.calendar || [] });
  // Apenas referência do cadastro. O cálculo oficial acima mantém o calendário.
  const referenceCalendar = [];
  for (let date = period.from; date <= period.to; date = nextCalendarDate(date)) referenceCalendar.push({ date, is_workday: true });
  const reference = buildDashboardGoalAnalysis(entries, goals, { ...common, calendar: referenceCalendar });
  const selected = rows => rows.filter(row => !displayCell || key(row.cell) === key(displayCell));
  // Todas as células: em peças vale a última etapa do fluxo. Uma célula escolhida mostra o número dela.
  const totals = displayCell ? aggregateGoalBuckets : aggregateFlowTotals;
  const units = totals(selected(analysis.goalBuckets), row => row.metric_unit);
  const registered = totals(selected(reference.goalBuckets), row => row.metric_unit);
  const extra = EXTRA_UNITS.filter(([unit]) => [...units, ...registered].some(item => item.metric_unit === unit));
  return { ...analysis, displayUnits: [...UNITS, ...extra].map(([unit, label]) => {
    const row = units.find(item => item.metric_unit === unit);
    const configured = registered.find(item => item.metric_unit === unit);
    return { unit, label, target: row?.target ?? null, registeredTarget: configured?.target ?? null,
      produced: row?.produced ?? 0, attainment: row?.attainment ?? null,
      outsideCalendar: row?.target == null && configured?.target != null,
      ...(row?.totalStage || configured?.totalStage ? { totalStage: row?.totalStage || configured.totalStage } : {}) };
  }) };
}
