import { buildPeopleCapacitySnapshot } from './peopleCapacitySnapshot';

export function buildPeopleAbsenteeism(data, filters, { search = '', absenceIds } = {}) {
  const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
  const employees = (data.employees || []).filter(person => (!filters.employee || person.id === filters.employee) &&
    (!filters.operator || person.operator_id === filters.operator) && normalize(`${person.name} ${person.corporate_id || ''}`).includes(normalize(search)));
  const ids = new Set(employees.map(person => person.id));
  const employmentIds = new Set((data.employments || []).filter(row => ids.has(row.employee_id)).map(row => row.id));
  const keep = row => ids.has(row.employee_id) || employmentIds.has(row.employment_id);
  const scoped = { ...data, employees, employments: (data.employments || []).filter(keep), allocations: (data.allocations || []).filter(keep), schedules: (data.schedules || []).filter(keep),
    vacations: (data.vacations || []).filter(keep), absences: (data.absences || []).filter(row => (keep(row) || !row.employee_id && !row.employment_id) && (!absenceIds || absenceIds.has(row.id))) };
  const snapshot = buildPeopleCapacitySnapshot(scoped, { from: filters.from, to: filters.to, cells: filters.cells, shifts: filters.shifts });
  const confirmed = scoped.absences.filter(row => ['confirmed', 'closed', 'approved', 'in_progress', 'completed'].includes(row.status));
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
  return { totals: snapshot.totals, occurrences: confirmed.length, affected: new Set(confirmed.filter(row => row.employee_id).map(row => row.employee_id)).size,
    byCellShift: group(row => `${row.cell_name || 'Célula pendente'} · ${row.shift || 'Turno pendente'}`), byDay: group(row => row.date),
    pending: snapshot.totals.absenteeism_pct == null,
  };
}
