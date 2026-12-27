import { registeredPeopleTeam } from './peopleRegisteredTeam';

const ACTIVE = status => !['cancelled', 'rejected'].includes(status);
const DAY = 86400000;
const civil = value => Date.parse(`${value}T12:00:00Z`);
const iso = time => new Date(time).toISOString().slice(0, 10);

/** Férias da própria pessoa que já ocupam algum desses dias; canceladas e recusadas não contam. */
export const ownVacationOverlap = (data = {}, { employeeId, start, end, excludeId = null } = {}) => !employeeId || !start || !end ? null
  : (data?.vacations || []).filter(row => row.id !== excludeId && row.employee_id === employeeId && ACTIVE(row.status) && row.start_date <= end && row.end_date >= start)
    .sort((a, b) => a.start_date.localeCompare(b.start_date))[0] || null;

/**
 * Preview of a vacation on the person's team (same cell and shift): who else is out on the
 * chosen dates and the lowest share of the team available. Planned, reserved and approved
 * vacations of colleagues all count; cancelled and rejected ones do not.
 */
export function vacationTeamPreview(data = {}, { employeeId, start, end, excludeId = null } = {}) {
  if (!employeeId || !start || !end || end < start) return null;
  const team = registeredPeopleTeam(data, { from: start, to: end });
  const person = team.find(row => row.employee_id === employeeId);
  if (!person) return { known: false, teamSize: 0, colleagues: [], worst: null, level: 'unknown' };
  const members = team.filter(row => row.cell_name === person.cell_name && row.shift === person.shift);
  const memberIds = new Set(members.map(row => row.employee_id));
  const names = new Map(members.map(row => [row.employee_id, row.name]));
  const colleagues = (data.vacations || []).filter(row => row.id !== excludeId && row.employee_id !== employeeId && memberIds.has(row.employee_id)
    && ACTIVE(row.status) && row.start_date <= end && row.end_date >= start)
    .map(row => ({ employee_id: row.employee_id, name: names.get(row.employee_id) || 'Colaborador', start_date: row.start_date, end_date: row.end_date,
      status: row.status, approved: ['approved', 'in_progress', 'completed'].includes(row.status) }))
    .sort((a, b) => a.start_date.localeCompare(b.start_date) || a.name.localeCompare(b.name, 'pt-BR'));
  let worst = null;
  for (let time = civil(start), last = civil(end); time <= last; time += DAY) {
    const day = iso(time);
    const out = new Set([employeeId, ...colleagues.filter(row => row.start_date <= day && row.end_date >= day).map(row => row.employee_id)]);
    const available = members.length - out.size;
    if (!worst || available < worst.available) worst = { date: day, available, out: out.size };
  }
  const share = members.length ? worst.available / members.length : 0;
  return {
    known: true, cell: person.cell_name, shift: person.shift, teamSize: members.length, colleagues, worst,
    availableShare: share,
    level: members.length <= 1 ? 'alone' : share >= 0.75 ? 'ok' : share >= 0.5 ? 'attention' : 'critical',
  };
}
