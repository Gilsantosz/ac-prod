// Manual reports know a productive day/shift, not clock-in/out instants. The
// timestamps in their DTO are civil boundaries for listing only.
import { reportCellKey } from './manualReportPeople';
export const isManualReportAbsence = row => row.source === 'manual_daily_report';
const normalizedShift = value => String(value || '').match(/[123]/)?.[0] || value;
export function manualAbsenceMatchesSchedule(absence, schedule) {
  return isManualReportAbsence(absence) &&
    (!absence.employee_id || absence.employee_id === schedule.employee_id) &&
    (absence.cell_id ? absence.cell_id === schedule.cell_id : reportCellKey(absence.cell_name) === reportCellKey(schedule.cell_name)) &&
    normalizedShift(absence.shift) === normalizedShift(schedule.shift) &&
    schedule.date >= absence.started_on && (!absence.ended_on || schedule.date < absence.ended_on);
}
export function manualAbsenceIntervals(absence, schedules) {
  if (absence.interval_basis !== 'work_date' || !absence.employee_id) return [];
  return schedules.filter(row => manualAbsenceMatchesSchedule(absence, row)).map(row => ({
    start: row.starts_at, end: row.ends_at,
    kind: absence.type === 'afastamento' ? 'leave' : 'full', status: absence.status,
  }));
}
export const absencePersonName = (data, row) =>
  data.employees?.find(person => person.id === row.employee_id)?.name || row.reported_name || 'Colaborador indisponível';
export const manualAbsenceReportLink = row => '/resumo-diario?' + new URLSearchParams({
  date: row.source_edit_date || row.source_report_date, manual: '1', sector: row.sector_id, shift: row.shift,
});
