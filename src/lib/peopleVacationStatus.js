import { isImportedVacationSchedule } from './vacationSchedule';
export const isDefinitiveVacation = row => ['approved', 'in_progress', 'completed'].includes(row.status) && !isImportedVacationSchedule(row);
export const vacationStage = row => row.status === 'cancelled' ? 'Cancelado' : row.status === 'rejected' ? 'Rejeitado' : isDefinitiveVacation(row) ? row.control_confirmed ? 'Aprovadas' : 'Definitivas' : isImportedVacationSchedule(row) ? 'Importadas · conferir' : row.control_confirmed ? 'Reservadas na equipe' : 'Planejamento';

export function vacationTiming(row, today) {
  if (row.status === 'cancelled') return 'Cancelado';
  if (row.status === 'rejected') return 'Rejeitado';
  if (row.status === 'completed') return 'Concluída';
  if (!row.control_confirmed && !isDefinitiveVacation(row) && !isImportedVacationSchedule(row)) return 'Planejamento';
  if (row.start_date > today) return 'Agendado';
  return row.end_date >= today ? 'Em andamento' : 'Concluída';
}

export function vacationTimingStatus(row, today) {
  return { 'Em andamento': 'in_progress', 'Concluída': 'completed', 'Cancelado': 'cancelled', 'Rejeitado': 'rejected', 'Agendado': 'scheduled' }[vacationTiming(row, today)] || 'draft';
}

export function vacationDisplayStatus(row, today) {
  const timing = vacationTiming(row, today);
  if (timing === 'Em andamento') return { key: 'in_progress', label: 'Em andamento' };
  if (timing === 'Concluída') return { key: 'completed', label: 'Concluída' };
  if (row.status === 'cancelled') return { key: 'cancelled', label: 'Cancelada' };
  if (row.status === 'rejected') return { key: 'rejected', label: 'Rejeitada' };
  if (isDefinitiveVacation(row)) return { key: 'approved', label: 'Aprovada' };
  return { key: 'pending', label: 'A aprovar' };
}

export function vacationMatchesTab(row, tab, today) {
  if (tab === 'history') return true;
  if (tab === 'ongoing') return vacationTiming(row, today) === 'Em andamento';
  if (tab === 'approved') return isDefinitiveVacation(row) && ['approved', 'in_progress'].includes(row.status);
  if (tab === 'reserved') return !isDefinitiveVacation(row) && (row.control_confirmed || isImportedVacationSchedule(row)) && !['cancelled', 'rejected'].includes(row.status) && row.end_date >= today;
  const statuses = tab === 'requests' ? ['requested', 'in_review', 'under_review'] : ['draft', 'requested', 'in_review', 'under_review'];
  return statuses.includes(row.status) && !row.control_confirmed && !isDefinitiveVacation(row);
}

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

