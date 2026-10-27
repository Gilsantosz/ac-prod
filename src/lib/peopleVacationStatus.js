import { isImportedVacationSchedule } from './vacationSchedule';
export const isDefinitiveVacation = row => ['approved', 'in_progress', 'completed'].includes(row.status) && !isImportedVacationSchedule(row);
export const vacationStage = row => isDefinitiveVacation(row) ? 'Definitivas' : isImportedVacationSchedule(row) ? 'Importadas · conferir' : row.control_confirmed ? 'Reservadas na equipe' : 'Planejamento';

export function vacationConflicts(events = [], team = [], { from, to } = {}) {
  const people = new Map(team.map(p => [p.id, p]));
  const rows = events.filter(e => e.category === 'vacation' && people.has(e.employee_id) && (!from || !e.ends || e.ends >= from) && (!to || e.starts <= to));
  const result = [];
  for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
    const a = rows[i], b = rows[j], pa = people.get(a.employee_id), pb = people.get(b.employee_id);
    const start = [a.starts, b.starts, from].filter(Boolean).sort().at(-1);
    const end = [a.ends, b.ends, to].filter(Boolean).sort()[0];
    if (!start || !end || start > end) continue;
    const samePerson = a.employee_id === b.employee_id;
    const commonCell = pa.cell_name?.split(', ').find(c => c !== 'A definir' && pb.cell_name?.split(', ').includes(c));
    const commonShift = pa.shift?.split(', ').find(s => s !== 'A definir' && pb.shift?.split(', ').includes(s));
    if (!samePerson && (!commonCell || !commonShift)) continue;
    result.push({ id: `${a.id}/${b.id}`, names: samePerson ? a.name : `${a.name} e ${b.name}`, start, end,
      cell: commonCell || pa.cell_name, shift: commonShift || pa.shift,
      stage: `${vacationStage(a)} / ${vacationStage(b)}`, samePerson,
    });
  }
  return result.sort((a, b) => a.start.localeCompare(b.start) || a.names.localeCompare(b.names, 'pt-BR'));
}
