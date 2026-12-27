import { createRegisteredPeopleTeamReader } from './peopleRegisteredTeam';
import { validPeopleDateRange } from './peopleDashboardNavigation';
const confirmed = row => row.control_confirmed === true || ['approved', 'in_progress', 'completed'].includes(row.status);
const cancelled = row => ['cancelled', 'rejected'].includes(row.status);
const dayFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });
const dayOf = value => dayFormatter.format(new Date(value));
const nextDay = value => new Date(Date.parse(value + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);

export function buildPeopleControlImpact(data = {}, filters = {}, { teamReader = null } = {}) {
  if (!validPeopleDateRange(filters.from, filters.to)) return { team: [], vacations: [], days: [], registered_people: null, peak_vacation_people: null, peak_planned_people: null, min_available_people: null };
  const readTeam = teamReader || createRegisteredPeopleTeamReader(data);
  const team = readTeam(filters).filter(row => (!filters.employee || row.id === filters.employee) && (!filters.operator || data.employees?.some(person => person.id === row.id && person.operator_id === filters.operator)));
  const ids = new Set(team.map(person => person.id));
  const vacations = (data.vacations || []).filter(row => ids.has(row.employee_id) && !cancelled(row) && row.start_date <= filters.to && row.end_date >= filters.from);
  const absences = (data.absences || []).filter(row => ids.has(row.employee_id) && ['confirmed', 'closed', 'open'].includes(row.status)).map(row => ({ ...row, first: dayOf(row.starts_at), last: row.ends_at ? dayOf(new Date(Date.parse(row.ends_at) - 1)) : filters.to }));
  // Membership only changes at allocation, directory or schedule boundaries.
  // Unfiltered headcount does not need to rebuild/sort the roster every day.
  const scopedRoster = filters.from !== filters.to && (filters.cells?.length > 0 || filters.shifts?.length > 0);
  const rosterEdges = new Set([filters.from]);
  const edge = value => { if (value && value >= filters.from && value <= filters.to) rosterEdges.add(value); };
  if (scopedRoster) {
    for (const row of data.allocations || []) { edge(row.valid_from); if (row.valid_until) edge(nextDay(row.valid_until)); }
    for (const row of data.schedules || []) { edge(row.work_date); if (row.work_date) edge(nextDay(row.work_date)); }
    for (const person of data.employees || []) edge(person.source_details?.operator_directory?.[data.sector_id]?.operator_updated_on || person.source_details?.operator_updated_on);
  }
  const days = [];
  let dayIds = ids;
  for (let day = filters.from; /^\d{4}-\d{2}-\d{2}$/.test(day || '') && day <= filters.to && days.length < 366; day = nextDay(day)) {
    if (scopedRoster && rosterEdges.has(day)) dayIds = new Set(readTeam({ ...filters, from: day, to: day }).filter(person => ids.has(person.id)).map(person => person.id));
    const current = vacations.filter(row => dayIds.has(row.employee_id) && row.start_date <= day && row.end_date >= day);
    const away = new Set(current.filter(confirmed).map(row => row.employee_id));
    const planning = new Set(current.filter(row => !confirmed(row)).map(row => row.employee_id));
    const fullAbsences = new Set(absences.filter(row => dayIds.has(row.employee_id) && row.first <= day && row.last >= day && (['falta', 'afastamento'].includes(row.type) || row.source === 'manual_daily_report' && row.interval_basis === 'work_date')).map(row => row.employee_id));
    const unavailable = new Set([...away, ...fullAbsences]);
    days.push({ id: day, date: day, registered_people: dayIds.size, vacation_people: away.size, planned_people: [...planning].filter(id => !unavailable.has(id)).length, absence_people: fullAbsences.size, available_people: Math.max(0, dayIds.size - unavailable.size), projected_people: Math.max(0, dayIds.size - new Set([...unavailable, ...planning]).size) });
  }
  return { team, vacations, days, registered_people: ids.size, peak_vacation_people: Math.max(0, ...days.map(row => row.vacation_people)), peak_planned_people: Math.max(0, ...days.map(row => row.planned_people)), min_available_people: days.length ? Math.min(...days.map(row => row.available_people)) : null };
}
