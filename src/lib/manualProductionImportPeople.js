import { normalizedName } from './manualDailyReport';
import { filterManualReportPeople, reportCellKey } from './manualReportPeople';

const personName = value => normalizedName(value).replace(/\s+/g, ' ');
export const manualImportPersonKey = person => person.employee_id ? 'employee:' + person.employee_id : person.operator_id ? 'operator:' + person.operator_id : '';
export function chooseManualImportPerson(item, person, matchFrom = 'selected') {
  return { ...item, sourceName: item.sourceName || item.name, name: person.name,
    employee_id: person.employee_id || null, operator_id: person.operator_id || null, registration: person.registration || '',
    cell_id: person.cell_id || null, cell_name: person.cell_name || item.cell_name,
    registeredCell: person.registeredCell || '', personMatch: 'matched', matchFrom };
}

/** The authorized RPC supplies the roster for this sector and source date.
 * Match within the reported shift; the reported work cell disambiguates names
 * but never changes a person's primary HR allocation. */
export function resolveManualImportPeople(analysis, { people = [], cells = [] } = {}) {
  return { ...analysis, absences: (analysis.absences || []).map(item => {
    if (item.selected === false) return item;
    const unique = new Map();
    for (const person of filterManualReportPeople(people, { shift: item.shift })) {
      const key = manualImportPersonKey(person);
      if (key && person.name) unique.set(key, person);
    }
    const eligible = [...unique.values()];
    const targetCell = cells.find(cell => reportCellKey(cell.name) === reportCellKey(item.cell_name));
    const option = person => ({ name: person.name, employee_id: person.employee_id, operator_id: person.operator_id, registration: person.registration,
      cell_name: targetCell?.name || item.cell_name, cell_id: targetCell?.id || null, registeredCell: person.cell_name || '' });
    const needle = personName(item.sourceName || item.name);
    const identified = Boolean(item.employee_id || item.operator_id);
    let matches;
    if (identified) matches = eligible.filter(person => (!item.employee_id || person.employee_id === item.employee_id) && (!item.operator_id || person.operator_id === item.operator_id));
    else {
      matches = eligible.filter(person => personName(person.name) === needle);
      if (!matches.length && needle) matches = eligible.filter(person => personName(person.name).startsWith(needle + ' '));
      if (matches.length > 1) {
        const inCell = filterManualReportPeople(matches, { cell: item.cell_name });
        if (inCell.length) matches = inCell;
      }
    }
    const candidates = (matches.length ? matches : eligible).map(option);
    if (matches.length === 1) return { ...chooseManualImportPerson(item, option(matches[0]), identified ? item.matchFrom || 'selected' : 'unique'), personCandidates: candidates };
    return { ...item, sourceName: item.sourceName || item.name, personMatch: matches.length ? 'ambiguous' : 'missing', personCandidates: candidates };
  }) };
}

export function manualImportPeopleIssue(analysis) {
  const item = (analysis.absences || []).find(person => person.selected !== false && person.personMatch && person.personMatch !== 'matched');
  if (!item) return '';
  return item.personMatch === 'ambiguous'
    ? `Há mais de um colaborador para ${item.sourceName || item.name} no ${item.shift}. Escolha a pessoa na prévia.`
    : `Confira o colaborador ${item.sourceName || item.name} no cadastro do ${item.shift}. Escolha a pessoa na prévia.`;
}
