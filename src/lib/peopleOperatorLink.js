const text = (value) => String(value ?? '').trim();

export function employeeOperatorPrefill(employee, cells = []) {
  const cell = cells.find((item) => item.id === employee?.cell_id);
  const shiftMatch = text(employee?.shift || employee?.source_shift).match(/[123]/);
  const shift = shiftMatch ? `${shiftMatch[0]}º Turno` : '';
  const login = text(employee?.name).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '');
  return {
    employee_id: employee?.id || null,
    employee_revision: employee?.revision ?? null,
    name: text(employee?.name),
    corporate_id: text(employee?.corporate_id),
    job_title: text(employee?.job_title),
    contact_phone: text(employee?.contact_phone),
    contact_email: text(employee?.contact_email),
    login_name: login,
    primary_cell_id: cell?.id || '',
    cell_ids: cell ? [cell.id] : [],
    shift,
  };
}

export function availableEmployeeCandidates(candidates, operatorId = null, search = '') {
  const query = text(search).toLocaleLowerCase('pt-BR');
  return (candidates || []).filter((row) =>
    row.active !== false && (!row.operator_id || row.operator_id === operatorId) &&
    `${row.name} ${row.corporate_id || ''}`.toLocaleLowerCase('pt-BR').includes(query));
}

const slug = value => text(value).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * Collection login: first letter of the name followed by the work station (machine) or,
 * without one, the cell. Ex.: "João Silva" + "Seccionadora 1" → "jseccionadora1".
 * A login already used by another operator gets a number: "jseccionadora12".
 */
export function generateOperatorLogin(name, station, takenLogins = [], ownLogin = '') {
  const initial = slug(text(name).split(/\s+/)[0]).charAt(0);
  const place = slug(station);
  if (!initial || !place) return '';
  const base = `${initial}${place}`.slice(0, 150);
  const taken = new Set((takenLogins || []).map(login => text(login).toLowerCase()).filter(login => login && login !== text(ownLogin).toLowerCase()));
  if (!taken.has(base)) return base;
  for (let index = 2; index < 1000; index++) if (!taken.has(`${base}${index}`)) return `${base}${index}`;
  return '';
}
