import { plainCellName } from '@/lib/cellNames';
import { normalizedName } from '@/lib/manualDailyReport';
export function reportCellKey(value) {
  const key = normalizedName(plainCellName(value)).replace(/[^a-z0-9]/g, '');
  return ({ seccionadora:'corte', seccionadoras:'corte', coladeira:'bordo', coladeiras:'bordo', borda:'bordo', usinagem:'usinagemcnc', cnc:'usinagemcnc', furadeira:'furacao' })[key] || key;
}
export function reportShiftKey(value) {
  return String(value || '').match(/[123]/)?.[0] || '';
}
export function filterManualReportPeople(people, { cell = '', shift = '', search = '' } = {}) {
  const needle = normalizedName(search);
  return (people || []).filter(person => {
    const areas = [person.cell_name, ...(person.cells || [])].filter(Boolean);
    return (!cell || areas.some(area => reportCellKey(area) === reportCellKey(cell)))
      && (!shift || reportShiftKey(person.shift) === reportShiftKey(shift))
      && normalizedName(person.name + ' ' + (person.registration || '')).includes(needle);
  });
}
export function manualReportPersonKey(person) {
  return person.employee_id || person.operator_id;
}

export function sameManualReportPerson(a, b) {
  return Boolean((a.employee_id && a.employee_id === b.employee_id) || (a.operator_id && a.operator_id === b.operator_id)
    || (normalizedName(a.name) && normalizedName(a.name) === normalizedName(b.name)));
}

/** Registered labels take precedence; historical aliases keep the same filter. */
export function manualReportCellOptions(cells = [], otherNames = []) {
  const byKey = new Map();
  for (const raw of [...cells.map(c => c.name), ...otherNames]) {
    const label = String(raw || '').trim();
    const key = reportCellKey(label);
    if (key && !byKey.has(key)) byKey.set(key, label);
  }
  return [...byKey.values()];
}
export function manualReportCellOptionValue(value, options) {
  return options.find(label => reportCellKey(label) === reportCellKey(value)) || value || '';
}
