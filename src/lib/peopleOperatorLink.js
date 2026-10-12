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
