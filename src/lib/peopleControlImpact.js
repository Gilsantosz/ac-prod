import { createRegisteredPeopleTeamReader } from './peopleRegisteredTeam';
import { validPeopleDateRange } from './peopleDashboardNavigation';
const confirmed = row => row.control_confirmed === true || ['approved', 'in_progress', 'completed'].includes(row.status);
const cancelled = row => ['cancelled', 'rejected'].includes(row.status);
const dayFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });
const dayOf = value => dayFormatter.format(new Date(value));
const nextDay = value => new Date(Date.parse(value + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);

export function buildPeopleControlImpact(data = {}, filters = {}, { teamReader = null } = {}) {
  if (!validPeopleDateRange(filters.from, filters.to)) return { team: [], vacations: [], days: [], registered_people: null, peak_vacation_people: null, peak_planned_people: null, min_available_people: null };
  const team = (teamReader || createRegisteredPeopleTeamReader(data))(filters).filter(row => (!filters.employee || row.id === filters.employee) && (!filters.operator || data.employees?.some(person => person.id === row.id && person.operator_id === filters.operator)));
  const ids = new Set(team.map(person => person.id));
  const vacations = (data.vacations || []).filter(row => ids.has(row.employee_id) && !cancelled(row) && row.start_date <= filters.to && row.end_date >= filters.from);
  const absences = (data.absences || []).filter(row => ids.has(row.employee_id) && ['confirmed', 'closed', 'open'].includes(row.status)).map(row => ({ ...row, first: dayOf(row.starts_at), last: row.ends_at ? dayOf(new Date(Date.parse(row.ends_at) - 1)) : filters.to }));
  const days = [];
  for (let day = filters.from; /^\d{4}-\d{2}-\d{2}$/.test(day || '') && day <= filters.to && days.length < 366; day = nextDay(day)) {
    const current = vacations.filter(row => row.start_date <= day && row.end_date >= day);
    const away = new Set(current.filter(confirmed).map(row => row.employee_id));
    const planning = new Set(current.filter(row => !confirmed(row)).map(row => row.employee_id));
    const fullAbsences = new Set(absences.filter(row => row.first <= day && row.last >= day && (['falta', 'afastamento'].includes(row.type) || row.source === 'manual_daily_report' && row.interval_basis === 'work_date')).map(row => row.employee_id));
    const unavailable = new Set([...away, ...fullAbsences]);
    days.push({ id: day, date: day, registered_people: ids.size, vacation_people: away.size, planned_people: [...planning].filter(id => !unavailable.has(id)).length, absence_people: fullAbsences.size, available_people: Math.max(0, ids.size - unavailable.size), projected_people: Math.max(0, ids.size - new Set([...unavailable, ...planning]).size) });
  }
  return { team, vacations, days, registered_people: ids.size, peak_vacation_people: Math.max(0, ...days.map(row => row.vacation_people)), peak_planned_people: Math.max(0, ...days.map(row => row.planned_people)), min_available_people: days.length ? Math.min(...days.map(row => row.available_people)) : null };
}

