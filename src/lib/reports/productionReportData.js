import { filterProductionOrigin } from '@/lib/productionOrigin';
import { getProductionMetricRule } from '@/lib/productionUnitRules';
import { supabase } from '@/lib/supabaseClient';
import { calculateComparisonPeriod, normalizeReportPeriod } from '@/lib/reports/reportPeriodComparison';
import { applyMachineGoals, fetchMachineAwareGoals } from '@/lib/machineGoalContext';
import { normalizeDashboardProduction } from '@/lib/dashboardGoalAnalysis';

export const PRODUCTION_REPORT_PAGE_SIZE = 1_000;
export const PRODUCTION_REPORT_MAX_ROWS = 100_000;

const PRODUCTION_REPORT_COLUMNS = [
  'date', 'shift', 'cell', 'hour', 'produced', 'target', 'scrap', 'downtime',
  'source', 'entry_mode', 'is_manual', 'operator', 'notes', 'metric_unit', 'metric_unit_label', 'approval_status', 'created_at',
].join(',');
const GOAL_ANALYSIS_COLUMNS = [
  PRODUCTION_REPORT_COLUMNS, 'id', 'lot_id', 'client_event_id',
  'pieces_quantity', 'sheet_count', 'edge_meters', 'covers_quantity',
  'realized_quantity', 'planned_capacity', 'planned_target', 'operation_name,machine_id,machine_name',
].join(',');

export function normalizeProductionReportEntry(row = {}) {
  return {
    source: row.source || null, entry_mode: row.entry_mode || null, is_manual: row.is_manual === true,
    date: String(row.date || ''),
    shift: String(row.shift || ''),
    cell: String(row.cell || row.cell_name || ''),
    hour: String(row.hour || ''),
    produced: Number(row.produced ?? row.produced_qty) || 0,
    target: Number(row.target ?? row.target_qty) || 0,
    scrap: Number(row.scrap ?? row.scrap_qty) || 0,
    downtime: Number(row.downtime ?? row.downtime_minutes) || 0,
    operator: String(row.operator || row.operator_name || ''),
    notes: String(row.notes || ''),
    metric_unit: getProductionMetricRule(row).unit,
    metric_unit_label: getProductionMetricRule(row).unitLabel,
    approval_status: String(row.approval_status || 'valid'),
    created_at: row.created_at || null,
  };
}

function applyProductionReportFilters(query, filters = {}) {
  let next = query;
  if (filters.origin === 'manual_reports') next = next.eq('source', 'manual_daily_report');
  if (filters.cell && filters.cell !== 'all') next = next.eq('cell', filters.cell);
  if (filters.shift && filters.shift !== 'all') next = next.eq('shift', filters.shift);
  return next;
}

async function fetchProductionEntriesPaged({ from, to, snapshotAt, filters, maxRows, includeGoalContext }) {
  const rows = [];
  for (let offset = 0; ; offset += PRODUCTION_REPORT_PAGE_SIZE) {
    let query = supabase.from('production_entries')
      .select(includeGoalContext ? GOAL_ANALYSIS_COLUMNS : PRODUCTION_REPORT_COLUMNS)
      .gte('date', from).lte('date', to).lte('created_at', snapshotAt)
      .order('date', { ascending: true }).order('created_at', { ascending: true });
    if (includeGoalContext) query = query.order('id', { ascending: true });
    query = query.range(offset, offset + PRODUCTION_REPORT_PAGE_SIZE - 1);
    query = applyProductionReportFilters(query, filters);
    const { data, error } = await query;
    if (error) throw error;
    const page = data || [];
    // Keep source and physical measurement fields until shared normalization.
    // Dropping them here labels automatic piece scans as sheets in reports.
    rows.push(...(includeGoalContext ? page : page.map(normalizeProductionReportEntry)));
    if (rows.length > maxRows) {
      const volumeError = new Error(`O período selecionado ultrapassa o limite seguro de ${maxRows.toLocaleString('pt-BR')} registros. Reduza o período ou aplique filtros.`);
      volumeError.code = 'REPORT_QUERY_ROW_LIMIT_EXCEEDED';
      volumeError.details = { maxRows, from, to };
      throw volumeError;
    }
    if (page.length < PRODUCTION_REPORT_PAGE_SIZE) break;
  }
  return rows;
}

export async function fetchProductionReportSnapshot({
  period, filters = {}, includeComparison = true,
  maxRows = PRODUCTION_REPORT_MAX_ROWS, includeGoalContext = false,
} = {}) {
  const normalizedPeriod = normalizeReportPeriod(period);
  if (includeGoalContext && (new Date(`${normalizedPeriod.to}T12:00:00Z`) - new Date(`${normalizedPeriod.from}T12:00:00Z`)) / 86400000 >= 366) {
    throw new Error('Selecione um período de até um ano para analisar as metas.');
  }
  const comparisonPeriod = includeComparison ? calculateComparisonPeriod(normalizedPeriod) : null;
  const snapshotAt = new Date().toISOString();
  const queryFrom = comparisonPeriod?.from || normalizedPeriod.from;
  // A planning read failure rejects the entire analysis, never a zero-goal
  // fallback or a mixture of fresh production and a stale goal snapshot.
  const [rawRows, goalContext] = await Promise.all([
    fetchProductionEntriesPaged({ from: queryFrom, to: normalizedPeriod.to,
      snapshotAt, filters, maxRows, includeGoalContext }),
    includeGoalContext ? fetchMachineAwareGoals(queryFrom, normalizedPeriod.to) : null,
  ]);
  const rows = filterProductionOrigin(includeGoalContext ? normalizeDashboardProduction(rawRows) : rawRows, filters.origin);
  const entries = rows.filter(entry => entry.date >= normalizedPeriod.from && entry.date <= normalizedPeriod.to);
  const comparisonEntries = comparisonPeriod
    ? rows.filter(entry => entry.date >= comparisonPeriod.from && entry.date <= comparisonPeriod.to) : [];
  return {
    generatedAt: snapshotAt, period: normalizedPeriod, comparisonPeriod,
    filters: { ...filters }, entries, comparisonEntries, fetchedRowCount: rawRows.length,
    ...(includeGoalContext ? { goalContext: { ...applyMachineGoals(goalContext, rows, { from: queryFrom, to: normalizedPeriod.to }), status: 'ready' } } : {}),
  };
}
