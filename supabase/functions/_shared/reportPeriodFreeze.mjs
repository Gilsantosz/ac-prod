import { addDays, localDate, REPORT_TIMEZONE, REPORT_SHIFTS } from './reportTime.mjs';
export const CLOSED_SHIFT_CALCULATION_VERSION = 'goal-summary-v2-closed-shift-time';

export function canonicalReportPeriod(period) {
  if (!period || period.timezone !== REPORT_TIMEZONE) throw new Error('REPORT_TIMEZONE_INVALID');
  addDays(period.date, 0);
  const start = Date.parse(period.start), end = Date.parse(period.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || localDate(start, period.timezone) !== period.date) throw new Error('REPORT_PERIOD_INVALID');
  const shifts = [...new Set(period.shifts || [])].sort(), cells = [...new Set(period.cells || [])].sort();
  if (!shifts.length || shifts.some(s => !REPORT_SHIFTS.includes(s)) || cells.some(c => typeof c !== 'string' || !c.trim())) throw new Error('REPORT_PERIOD_INVALID');
  if (period.mode === 'closed_shift' && shifts.length !== 1) throw new Error('REPORT_SHIFT_REQUIRED');
  return {...period, start: new Date(start).toISOString(), end: new Date(end).toISOString(), shifts, cells};
}
export function frozenDistributionPeriod(parent, schedule) {
  if (parent.distribution_snapshot?.period) return canonicalReportPeriod(parent.distribution_snapshot.period);
  if (!parent.distribution_snapshot || !parent.period_start || !parent.period_end) return null;
  // Preserve already frozen legacy history. Consumers still verify its child
  // snapshot period; a historical default-24h mismatch is never rewritten.
  const date = localDate(parent.period_start, schedule.timezone);
  return canonicalReportPeriod({date,from:date,to:date,timezone:schedule.timezone || REPORT_TIMEZONE,start:parent.period_start,end:parent.period_end,mode:schedule.period_mode || 'current_day',shifts:schedule.shift_filter || REPORT_SHIFTS,cells:schedule.cell_filter || []});
}
export function assertReportPeriodMatches(snapshot, period) {
  const saved = canonicalReportPeriod(snapshot?.period), expected = canonicalReportPeriod(period);
  for (const key of ['date','start','end','timezone','mode']) if (saved[key] !== expected[key]) throw new Error('REPORT_PERIOD_IMMUTABLE');
  for (const key of ['shifts','cells']) if (JSON.stringify(saved[key]) !== JSON.stringify(expected[key])) throw new Error('REPORT_PERIOD_IMMUTABLE');
}
