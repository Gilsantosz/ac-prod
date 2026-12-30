import { reportCellKey } from './manualReportPeople';
import { isRegisteredReportAbsence } from './manualDailyReport';

/** Explicit refresh changes only the editable report. Saved runs are immutable. */
export function refreshRegisteredAbsences(report, projection, cell = '', cells = []) {
  if (projection?.available === false) throw new Error('Seu perfil não permite consultar as ausências cadastradas. Os registros do relatório foram preservados.');
  const registered = (report.absences || []).filter(isRegisteredReportAbsence);
  const catalogueIds = new Set(cells.map(row => row.id));
  const selectedIds = new Set([...cells, ...registered, ...(projection?.rows || [])]
    .filter(row => reportCellKey(row.cell_name || row.name) === reportCellKey(cell))
    .map(row => row.cell_id || row.id).filter(id => !cells.length || catalogueIds.has(id)));
  const matches = row => !cell || (selectedIds.size && row.cell_id ? selectedIds.has(row.cell_id) : reportCellKey(row.cell_name) === reportCellKey(cell));
  const incoming = (projection?.rows || []).filter(matches);
  const incomingIds = new Set(incoming.map(row => row.id));
  const preserved = (report.absences || []).filter(row => !isRegisteredReportAbsence(row) || (!matches(row) && !incomingIds.has(row.id)));
  if (preserved.length + incoming.length > 200) throw new Error('O relatório permite até 200 ausências por data.');
  return { ...report, absences: [...preserved, ...incoming] };
}

export function registeredAbsenceChanges(report, projection) {
  if (!projection || projection.available === false) return 0;
  const current = new Map((projection?.rows || []).map(row => [row.id, JSON.stringify(row.source_refs)]));
  return (report.absences || []).filter(row => isRegisteredReportAbsence(row) && current.get(row.id) !== JSON.stringify(row.source_refs)).length;
}

/** O relatório guarda da ausência cadastrada só a referência; o tipo, o horário e o banco de horas vêm ao lado,
 * em `details`, sempre os do cadastro atual. Serve para a tela e a mensagem: o que se salva é o relatório puro. */
export function withRegisteredDetails(report, projection) {
  const details = projection?.details || {}, has = row => isRegisteredReportAbsence(row) && details[row.id]?.occurrences?.length > 0;
  if (!(report?.absences || []).some(has)) return report;
  return { ...report, absences: report.absences.map(row => has(row) ? { ...row, occurrences: details[row.id].occurrences } : row) };
}
