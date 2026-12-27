export const REPORT_TIMEZONE = 'America/Sao_Paulo';
export const REPORT_SHIFTS = ['1º Turno', '2º Turno', '3º Turno'];

export function localParts(instant, timezone = REPORT_TIMEZONE) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(instant));
  return Object.fromEntries(parts.filter(p => p.type !== 'literal').map(p => [p.type, p.value]));
}
export function localDate(instant, timezone = REPORT_TIMEZONE) {
  const p = localParts(instant, timezone);
  return `${p.year}-${p.month}-${p.day}`;
}
export function addDays(date, days) {
  const parsed = new Date(`${date}T12:00:00Z`);
  if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== date) throw new Error('REPORT_DATE_INVALID');
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}
export function localInstant(date, time = '00:00:00', timezone = REPORT_TIMEZONE) {
  addDays(date, 0);
  if (!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(time)) throw new Error('REPORT_TIME_INVALID');
  const [h, m, s = 0] = time.split(':').map(Number);
  const [y, month, d] = date.split('-').map(Number);
  const wall = Date.UTC(y, month - 1, d, h, m, s);
  let candidate = wall;
  for (let i = 0; i < 4; i++) {
    const p = localParts(candidate, timezone);
    const observed = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    const difference = wall - observed;
    candidate += difference;
    if (!difference) return new Date(candidate);
  }
  throw new Error('REPORT_TIME_AMBIGUOUS');
}
export function nextReportRun(frequency, time, { timezone = REPORT_TIMEZONE, after = new Date(), daysOfWeek, monthDay, calendarAware = false } = {}) {
  let date = localDate(after, timezone);
  for (let i = 0; i < 370; i++, date = addDays(date, 1)) {
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
    if (frequency === 'workdays' && !calendarAware && [0, 6].includes(weekday)) continue;
    if (frequency === 'weekly' && daysOfWeek?.length && !daysOfWeek.includes(weekday)) continue;
    if (frequency === 'weekly' && !daysOfWeek?.length && i !== 0 && i % 7 !== 0) continue;
    if (frequency === 'monthly' && +date.slice(8) !== (monthDay ?? +localDate(after, timezone).slice(8))) continue;
    // Workdays are dispatched daily, then checked against the sector's productive calendar.
    const instant = localInstant(date, time || '07:00:00', timezone);
    if (+instant > +new Date(after)) return instant;
  }
  throw new Error('REPORT_NEXT_RUN_UNAVAILABLE');
}
// Próximo horário de uma agenda salva: dias escolhidos (weekly) e envio único (once), cuja data
// fica em filter_snapshot.run_date. O calendário produtivo é conferido na hora do envio.
export function nextScheduleRun(schedule, { after = new Date() } = {}) {
  const timezone = schedule.timezone || REPORT_TIMEZONE;
  if (schedule.frequency === 'once') {
    const instant = localInstant(String(schedule.filter_snapshot?.run_date || ''), schedule.time_local, timezone);
    if (+instant <= +new Date(after)) throw new Error('REPORT_RUN_DATE_PAST');
    return instant;
  }
  if (schedule.frequency === 'weekly' && !schedule.days_of_week?.length) throw new Error('REPORT_CONFIGURATION_INVALID');
  return nextReportRun(schedule.frequency, schedule.time_local, { timezone, after, calendarAware: true, ...(schedule.frequency === 'weekly' ? { daysOfWeek: schedule.days_of_week } : {}) });
}
export function resolveReportPeriod(schedule, reference = new Date(), override = {}) {
  const timezone = schedule.timezone || REPORT_TIMEZONE;
  if (timezone !== REPORT_TIMEZONE) throw new Error('REPORT_TIMEZONE_INVALID');
  const mode = schedule.period_mode || 'current_day';
  if (mode === 'last_productive_day' && !override.date && !schedule.report_date) throw new Error('REPORT_PRODUCTIVE_DATE_REQUIRED');
  let date = override.date || schedule.report_date || addDays(localDate(reference, timezone), mode === 'previous_day' ? -1 : 0);
  addDays(date, 0);
  const shifts = [...new Set(override.shifts ?? schedule.shift_filter ?? REPORT_SHIFTS)].sort();
  if (!shifts.length || shifts.some(s => !REPORT_SHIFTS.includes(s))) throw new Error('REPORT_SHIFT_INVALID');
  if (mode === 'closed_shift' && shifts.length !== 1) throw new Error('REPORT_SHIFT_REQUIRED');
  let start = localInstant(date, '00:00:00', timezone), end = localInstant(addDays(date, 1), '00:00:00', timezone);
  if (mode === 'closed_shift') {
    const window = schedule.filter_snapshot?.shift_window;
    if (!window?.start || !window?.end) throw new Error('REPORT_SHIFT_WINDOW_REQUIRED');
    const overnight = window.start >= window.end;
    if (override.date || schedule.report_date) {
      start = localInstant(date, window.start, timezone);
      end = localInstant(overnight ? addDays(date, 1) : date, window.end, timezone);
      if (+end > +new Date(reference)) throw new Error('REPORT_PERIOD_NOT_CLOSED');
    } else {
      end = localInstant(date, window.end, timezone);
      if (+end > +new Date(reference)) date = addDays(date, -1);
      const endDate = date;
      date = overnight ? addDays(endDate, -1) : endDate;
      start = localInstant(date, window.start, timezone); end = localInstant(endDate, window.end, timezone);
    }
  }
  return { date, from: date, to: date, timezone, start: start.toISOString(), end: end.toISOString(), shifts,
    cells: [...new Set(override.cells ?? schedule.cell_filter ?? [])].sort(), mode };
}
