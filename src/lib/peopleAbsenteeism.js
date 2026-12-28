import { buildPeopleCapacitySnapshot } from './peopleCapacitySnapshot';
import { isManualReportAbsence } from './manualReportAbsenceProjection';
import { civilVacationInterval } from './peopleCapacityDomain';
import { registeredPlacement } from './peopleRegisteredTeam';

const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
const statusMatches = (row, status) => !status || (status === 'open' ? !row.ends_at && row.status !== 'cancelled' : row.status === status);
const personId = (data, row) => row.employee_id || data.employments?.find(item => item.id === row.employment_id)?.employee_id;

/** Listing and occurrence counts include the complete selected operational shift. */
export function selectPeopleAbsenceRows(data, filters, { search = '', status = '' } = {}) {
  const zone = data.timezone || 'America/Sao_Paulo';
  const window = civilVacationInterval(filters.from, filters.to, zone);
  const day = value => new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(new Date(value));
  const cells = filters.cells?.length ? filters.cells : filters.cell ? [filters.cell] : [];
  const shifts = filters.shifts?.length ? filters.shifts : filters.shift ? [filters.shift] : [];
  const cellKey = value => data.cells?.find(cell => cell.name === value)?.id || value;
  const shiftKey = value => String(value || '').match(/^[123]/)?.[0] || value;
  const contextMatches = row => (!cells.length || cells.some(value => value === 'all' || cellKey(value) === cellKey(row.cell_id || row.cell_name || row.cell))) &&
    (!shifts.length || shifts.some(value => value === 'all' || shiftKey(value) === shiftKey(row.shift)));
  const inSector = row => !row.sector_id || row.sector_id === data.sector_id;
  const overlaps = (row, start, end) => Date.parse(row.starts_at) < Date.parse(end) && (!row.ends_at || Date.parse(row.ends_at) > Date.parse(start));
  const schedules = (data.schedules || []).filter(row => {
    const date = row.work_date || day(row.starts_at);
    return inSector(row) && date >= filters.from && date <= filters.to && contextMatches(row);
  });
  return (data.absences || []).filter(row => {
    const id = personId(data, row), person = data.employees?.find(item => item.id === id);
    if (!inSector(row) || !statusMatches(row, status) || filters.employee && filters.employee !== id || filters.operator && filters.operator !== person?.operator_id) return false;
    if (!normalize(`${person?.name || row.reported_name || 'Colaborador indisponível'} ${person?.corporate_id || ''}`).includes(normalize(search))) return false;
    if (isManualReportAbsence(row)) return contextMatches(row) && row.started_on <= filters.to && (!row.ended_on || row.ended_on > filters.from);
    const ownSchedules = schedules.filter(schedule => personId(data, schedule) === id);
    if (ownSchedules.some(schedule => overlaps(row, schedule.starts_at, schedule.ends_at))) return true;
    if (!overlaps(row, window.start, window.end)) return false;
    // Keep unscheduled records visible for correction; they cannot invent hours.
    if (!cells.length && !shifts.length || ownSchedules.length > 0) return true;
    const allocations = (data.allocations || []).filter(allocation => personId(data, allocation) === id && inSector(allocation));
    if (allocations.some(allocation => contextMatches(allocation) && allocation.valid_from <= filters.to && (!allocation.valid_until || allocation.valid_until >= filters.from))) return true;
    // Sem alocação nem jornada, vale a célula e o turno do cadastro: o lançamento não some ao filtrar.
    const placement = !allocations.length && !(data.schedules || []).some(schedule => personId(data, schedule) === id) ? registeredPlacement(person, data.sector_id) : {};
    return !!(placement.cell_name || placement.shift) && contextMatches(placement);
  });
}

export function buildPeopleAbsenteeism(data, filters, { search = '', status = '' } = {}) {
  const employees = (data.employees || []).filter(person => (!filters.employee || person.id === filters.employee) &&
    (!filters.operator || person.operator_id === filters.operator) && normalize(`${person.name} ${person.corporate_id || ''}`).includes(normalize(search)));
  const ids = new Set(employees.map(person => person.id));
  const employmentIds = new Set((data.employments || []).filter(row => ids.has(row.employee_id)).map(row => row.id));
  const keep = row => ids.has(row.employee_id) || employmentIds.has(row.employment_id);
  const scoped = { ...data, employees, employments: (data.employments || []).filter(keep), allocations: (data.allocations || []).filter(keep), schedules: (data.schedules || []).filter(keep),
    vacations: (data.vacations || []).filter(keep), absences: (data.absences || []).filter(row => (keep(row) || !row.employee_id && !row.employment_id) && statusMatches(row, status)) };
  const snapshot = buildPeopleCapacitySnapshot(scoped, { from: filters.from, to: filters.to, cells: filters.cells, shifts: filters.shifts });
  const confirmed = selectPeopleAbsenceRows(data, filters, { search, status }).filter(row => ['confirmed', 'closed', 'approved', 'in_progress', 'completed'].includes(row.status));
  const group = keyOf => {
    const groups = new Map();
    for (const row of snapshot.rows) {
      const key = keyOf(row);
      const previous = groups.get(key) || { id: key, label: key, expected_hours: 0, absence_hours: 0, known: true };
      previous.known &&= row.expected_hours != null && row.absence_hours != null;
      previous.expected_hours += row.expected_hours || 0;
      previous.absence_hours += row.absence_hours || 0;
      groups.set(key, previous);
    }
    return [...groups.values()].map(row => ({ ...row, absenteeism_pct: row.known && row.expected_hours > 0 ? row.absence_hours / row.expected_hours * 100 : null })).sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'));
  };
  return { totals: snapshot.totals, occurrences: confirmed.length, affected: new Set(confirmed.map(row => personId(data, row)).filter(Boolean)).size,
    byCellShift: group(row => `${row.cell_name || 'Célula pendente'} · ${row.shift || 'Turno pendente'}`), byDay: group(row => row.date),
    pending: snapshot.totals.absenteeism_pct == null,
  };
}
