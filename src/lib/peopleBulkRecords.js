export function matchingScheduleAllocations(data, employmentId, form) {
  const shift = value => String(value || '').trim().replace(/^([123])(?:º Turno)?$/, '$1');
  return (data.allocations || []).filter(row => row.employment_id === employmentId &&
    row.cell_id === form.cell_id && shift(row.shift) === shift(form.shift) && form.work_date &&
    (!row.valid_from || row.valid_from <= form.work_date) && (!row.valid_until || row.valid_until >= form.work_date));
}

export function buildPeopleBulkRecords({ entity, payload, employmentIds, allocationIds = {}, data }) {
  if (!['allocation', 'schedule'].includes(entity) || !employmentIds.length || employmentIds.length > 100 || new Set(employmentIds).size !== employmentIds.length)
    throw new Error('Selecione de 1 a 100 colaboradores diferentes.');
  return employmentIds.map(id => {
    const employment = (data.employments || []).find(row => row.id === id);
    if (!employment || ['terminated', 'cancelled'].includes(employment.status)) throw new Error('Atualize a seleção dos vínculos ativos.');
    const record = { ...payload, employment_id: id };
    if (entity === 'schedule') {
      const options = matchingScheduleAllocations(data, id, payload);
      const selected = options.some(row => row.id === allocationIds[id]) ? allocationIds[id] : options.length === 1 ? options[0].id : '';
      const allocation = options.find(row => row.id === selected);
      if (!allocation) {
        const name = (data.employees || []).find(person => person.id === employment.employee_id)?.name || 'Colaborador';
        throw new Error(`Confira a alocação vigente de ${name} para a data, célula e turno escolhidos.`);
      }
      record.allocation_id = allocation.id;
    }
    return record;
  });
}
