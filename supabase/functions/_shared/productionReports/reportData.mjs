import { analyzeGoalProgress, summaryFromGoalProgress } from './goalProgress.js';
import { isValidProductionEntry } from './productionMetrics.js';
import { localDate, localInstant, resolveReportPeriod } from '../reportTime.mjs';
import { CLOSED_SHIFT_CALCULATION_VERSION } from '../reportPeriodFreeze.mjs';
export const CALCULATION_VERSION = 'goal-summary-v1';
const PAGE_SIZE = 1000;
const CAPTURE_BATCH_SIZE = 100;
const selectedEntry = (entry, period) => (!period.cells?.length || period.cells.includes(entry.cell))
  && (!period.shifts?.length || period.shifts.includes(entry.shift));
function closedShiftWindow(period) {
  const start = Date.parse(period?.start), end = Date.parse(period?.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) throw new Error('REPORT_PERIOD_INVALID');
  return { start, end };
}
export function reportEntryQueryDates(from, to, period) {
  if (period?.mode !== 'closed_shift') return { from, to };
  const { start, end } = closedShiftWindow(period);
  // The V3 ledger date follows the database timezone. Fetch both UTC dates and
  // local calendar dates, then select by the canonical client capture instant.
  const dates = [from, to, new Date(start).toISOString().slice(0, 10),
    new Date(end - 1).toISOString().slice(0, 10),
    localDate(start, period.timezone), localDate(end - 1, period.timezone)].sort();
  return { from: dates[0], to: dates.at(-1) };
}
export async function attachReportCaptureTimes(client, entries, period, signal) {
  if (period?.mode !== 'closed_shift') return entries;
  closedShiftWindow(period);
  const ids = [...new Set(entries.filter(entry => selectedEntry(entry, period))
    .map(entry => entry.client_event_id).filter(Boolean))];
  const captured = new Map();
  for (let offset = 0; offset < ids.length; offset += CAPTURE_BATCH_SIZE) {
    const batch = ids.slice(offset, offset + CAPTURE_BATCH_SIZE);
    const allowed = new Set(batch);
    const events = await fetchReportPages(() => client.from('production_collection_events')
      .select('id,client_event_id,created_at_client').in('client_event_id', batch).order('id'), signal);
    for (const event of events) {
      if (!allowed.has(event.client_event_id) || captured.has(event.client_event_id)) throw new Error('REPORT_ENTRY_TIMESTAMP_AMBIGUOUS');
      captured.set(event.client_event_id, event.created_at_client);
    }
  }
  return entries.map(entry => ({ ...entry, report_captured_at: captured.get(entry.client_event_id) || null }));
}
export function selectClosedShiftEntries(entries, period) {
  if (period?.mode !== 'closed_shift') return entries;
  const { start, end } = closedShiftWindow(period);
  return entries.flatMap(entry => {
    if (!selectedEntry(entry, period)) return [];
    const capture = entry.report_captured_at;
    const instant = typeof capture === 'string' && /(Z|[+-]\d{2}:\d{2})$/i.test(capture)
      ? Date.parse(capture) : NaN;
    let precision = 'client_capture';
    if (!Number.isFinite(instant)) {
      if (!isValidProductionEntry(entry)) return [];
      // The manual writers allocate production to an explicit local date/hour.
      // Include a whole declared bucket; never fabricate an instant or split
      // its quantity when the requested cutoff intersects only part of it.
      const hourBucket = entry.source === 'manual_entry' && /^([01]\d|2[0-3]):00$/.test(entry.hour || '');
      const minuteBucket = entry.source === 'manual_untraceable_stage' && /^([01]\d|2[0-3]):[0-5]\d$/.test(entry.hour || '');
      if (!hourBucket && !minuteBucket) throw new Error('REPORT_ENTRY_TIMESTAMP_REQUIRED');
      let bucketStart;
      try { bucketStart = +localInstant(entry.report_original_date || entry.date, entry.hour, period.timezone); }
      catch { throw new Error('REPORT_ENTRY_TIMESTAMP_REQUIRED'); }
      const bucketEnd = bucketStart + (hourBucket ? 3600000 : 60000);
      if (bucketEnd <= start || bucketStart >= end) return [];
      if (bucketStart < start || bucketEnd > end) throw new Error('REPORT_ENTRY_TIME_BUCKET_AMBIGUOUS');
      precision = hourBucket ? 'declared_hour_bucket' : 'declared_minute_bucket';
    } else if (instant < start || instant >= end) return [];
    return [{ ...entry, report_original_date: entry.report_original_date || entry.date, date: period.date, report_time_precision: precision }];
  });
}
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
export const PRODUCTION_REPORT_COLUMNS = 'id,date,shift,cell,hour,produced,target,scrap,downtime,created_at,client_event_id,metric_unit,metric_name,process_step,operation_name,route_name,approval_status,entry_mode,source,pieces_quantity,edge_meters,sheet_count,covers_quantity';
export async function fetchCanonicalReportData(client, from, to, signal, period) {
  const queryDates = reportEntryQueryDates(from, to, period);
  const [entries, goals, calendar, cells] = await Promise.all([
    fetchReportPages(() => client.from('production_entries').select(PRODUCTION_REPORT_COLUMNS).gte('date', queryDates.from).lte('date', queryDates.to).order('created_at').order('id'), signal),
    fetchReportPages(() => client.from('production_daily_goals').select('id,date,shift,cell_name,metric_unit,target,capacity,updated_at').lte('date', to).order('date').order('updated_at').order('id'), signal),
    fetchReportPages(() => client.from('workday_calendar').select('id,date,cell,shift,is_workday,updated_at').gte('date', from).lte('date', to).order('date').order('id'), signal),
    fetchReportPages(() => client.from('cells').select('id,name,active').order('id'), signal),
  ]);
  const capturedEntries = await attachReportCaptureTimes(client, entries, period, signal);
  return { entries: selectClosedShiftEntries(capturedEntries, period), goals, calendar, cells };
}
export function buildReportSnapshot(data, period, sector, { generatedAt = new Date().toISOString(), revision = 1, reportId = null } = {}) {
  if (!sector?.id || sector.active !== true) throw new Error('WORKSPACE_ACCESS_DENIED');
  const permitted = data.cells.map(c => c.name);
  if (period.cells.some(name => !permitted.includes(name))) throw new Error('REPORT_CELL_DENIED');
  const cellNames = period.cells.length ? period.cells : data.cells.filter(c => c.active !== false).map(c => c.name);
  const entries = selectClosedShiftEntries(data.entries, period);
  const analysis = analyzeGoalProgress(entries, data, { period: { from: period.from, to: period.to }, status: 'ready', shifts: period.shifts, ...(period.cells.length ? { cellNames } : {}), includeInsights: false });
  const { analysis: _sourceRows, ...summary } = summaryFromGoalProgress(analysis, { activeCells: cellNames, shifts: period.shifts });
  return { calculationVersion: period.mode === 'closed_shift' ? CLOSED_SHIFT_CALCULATION_VERSION : CALCULATION_VERSION, reportId, revision, sector: { id: sector.id, name: sector.name }, productiveDate: period.date, timezone: period.timezone, period,
    filters: { cells: period.cells, shifts: period.shifts }, generatedAt, summary,
    coverage: { complete: true, productionRows: entries.length, eligibleRows: analysis.entries.length, excludedRows: analysis.excludedCount, goalRevisions: data.goals.length, ...analysis.goalCoverage,
      ...(period.mode === 'closed_shift' ? { timeBasis: { interval: '[start,end)',
        exactCaptureRows: entries.filter(entry => entry.report_time_precision === 'client_capture').length,
        containedHourBucketRows: entries.filter(entry => entry.report_time_precision === 'declared_hour_bucket').length,
        containedMinuteBucketRows: entries.filter(entry => entry.report_time_precision === 'declared_minute_bucket').length } } : {}) },
    // Por célula, e não pelo total: a falta de meta numa etapa anterior também precisa aparecer.
    observations: [...new Set(summary.totalsByUnit.map(r => r.metric_unit))].filter(unit => summary.byCell.some(r => r.metric_unit === unit && (r.missingTargets || r.measurementPending)))
      .map(unit => `${summary.totalsByUnit.find(r => r.metric_unit === unit).unitLabel}: há produção sem meta comparável ou medição pendente.`) };
}
