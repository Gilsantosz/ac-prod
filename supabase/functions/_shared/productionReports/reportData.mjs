import { analyzeGoalProgress, summaryFromGoalProgress } from './goalProgress.js';
import { isValidProductionEntry } from './productionMetrics.js';
import { localDate, resolveReportPeriod } from '../reportTime.mjs';
export const CALCULATION_VERSION = 'goal-summary-v1';
const PAGE_SIZE = 1000;
// The workspace client enforces the sector. Use the same approval rule as
// DailySummary, and search before the local day so an unfinished day is excluded.
export async function resolveProductionReportPeriod(client, schedule, reference = new Date(), override = {}, signal) {
  if (schedule.period_mode !== 'last_productive_day' || override.date || schedule.report_date) return resolveReportPeriod(schedule, reference, override);
  const before = localDate(reference, schedule.timezone);
  for (let offset = 0; offset < 500000; offset += PAGE_SIZE) {
    let query = client.from('production_entries').select('id,date,approval_status').lt('date', before)
      .order('date', { ascending: false }).order('id', { ascending: false }).range(offset, offset + PAGE_SIZE - 1);
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    if (error || !Array.isArray(data)) throw new Error('REPORT_QUERY_INCOMPLETE');
    const entry = data.find(isValidProductionEntry);
    if (entry) return resolveReportPeriod(schedule, reference, { ...override, date: entry.date });
    if (data.length < PAGE_SIZE) throw new Error('REPORT_PRODUCTIVE_DAY_UNAVAILABLE');
  }
  throw new Error('REPORT_QUERY_TOO_LARGE');
}
export async function fetchReportPages(build, signal) {
  const rows = [];
  for (let offset = 0; offset < 500000; offset += PAGE_SIZE) {
    let query = build().range(offset, offset + PAGE_SIZE - 1);
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    if (error || !Array.isArray(data)) throw new Error('REPORT_QUERY_INCOMPLETE');
    rows.push(...data);
    if (data.length < PAGE_SIZE) return rows;
  }
  throw new Error('REPORT_QUERY_TOO_LARGE');
}
export const PRODUCTION_REPORT_COLUMNS = 'id,date,shift,cell,produced,target,scrap,downtime,created_at,metric_unit,metric_name,process_step,operation_name,route_name,approval_status,entry_mode,source,pieces_quantity,edge_meters,sheet_count,covers_quantity';
export async function fetchCanonicalReportData(client, from, to, signal) {
  const [entries, goals, calendar, cells] = await Promise.all([
    fetchReportPages(() => client.from('production_entries').select(PRODUCTION_REPORT_COLUMNS).gte('date', from).lte('date', to).order('created_at').order('id'), signal),
    fetchReportPages(() => client.from('production_daily_goals').select('id,date,shift,cell_name,metric_unit,target,capacity,updated_at').lte('date', to).order('date').order('updated_at').order('id'), signal),
    fetchReportPages(() => client.from('workday_calendar').select('id,date,cell,shift,is_workday,updated_at').gte('date', from).lte('date', to).order('date').order('id'), signal),
    fetchReportPages(() => client.from('cells').select('id,name,active').order('id'), signal),
  ]);
  return { entries, goals, calendar, cells };
}
export function buildReportSnapshot(data, period, sector, { generatedAt = new Date().toISOString(), revision = 1, reportId = null } = {}) {
  if (!sector?.id || sector.active !== true) throw new Error('WORKSPACE_ACCESS_DENIED');
  const permitted = data.cells.map(c => c.name);
  if (period.cells.some(name => !permitted.includes(name))) throw new Error('REPORT_CELL_DENIED');
  const cellNames = period.cells.length ? period.cells : data.cells.filter(c => c.active !== false).map(c => c.name);
  const analysis = analyzeGoalProgress(data.entries, data, { period: { from: period.from, to: period.to }, status: 'ready', shifts: period.shifts, ...(period.cells.length ? { cellNames } : {}), includeInsights: false });
  const { analysis: _sourceRows, ...summary } = summaryFromGoalProgress(analysis, { activeCells: cellNames, shifts: period.shifts });
  return { calculationVersion: CALCULATION_VERSION, reportId, revision, sector: { id: sector.id, name: sector.name }, productiveDate: period.date, timezone: period.timezone, period,
    filters: { cells: period.cells, shifts: period.shifts }, generatedAt, summary,
    coverage: { complete: true, productionRows: data.entries.length, eligibleRows: analysis.entries.length, excludedRows: analysis.excludedCount, goalRevisions: data.goals.length, ...analysis.goalCoverage },
    observations: summary.totalsByUnit.filter(r => r.missingTargets || r.measurementPending).map(r => `${r.unitLabel}: há produção sem meta comparável ou medição pendente.`) };
}
