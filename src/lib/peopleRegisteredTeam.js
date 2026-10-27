const shiftKey = value => String(value || '').match(/^[123]/)?.[0] || '';
const includes = (values, value, key = item => item) => !values?.length || values.includes('all') || values.some(item => key(item) === key(value));

// Registered personnel are visible before their daily working schedule is confirmed.
// This directory never contributes hours or nominal production capacity.
export function registeredPeopleTeam(data = {}, { from, to, cells = [], shifts = [] } = {}) {
  const cellNames = new Map((data.cells || []).map(row => [row.id, row.name]));
  return (data.employees || []).filter(person => person.active !== false).map(person => {
    const allocations = (data.allocations || []).filter(row => row.employee_id === person.id && (!to || row.valid_from <= to) && (!from || !row.valid_until || row.valid_until >= from));
    const details = person.source_details || {};
    const source = details.operator_directory?.[data.sector_id] || (person.sector_id && data.sector_id && person.sector_id !== data.sector_id ? {} : details);
    const currentReference = source.operator_updated_on && (!to || to >= source.operator_updated_on);
    const scheduleContexts = (data.schedules || []).filter(row => row.employee_id === person.id && (!from || row.work_date >= from) && (!to || row.work_date <= to));
    const contexts = allocations.length && !currentReference ? allocations : source.cell_name || source.shift ? [{ cell_name: source.cell_name, shift: source.shift }] : scheduleContexts.length ? scheduleContexts : [{ cell_name: null, shift: null }];
    const matching = contexts.filter(row => includes(cells, row.cell_id || row.cell_name, value => cellNames.get(value) || value) && includes(shifts, row.shift, shiftKey));
    if (!matching.length) return null;
    const schedules = (data.schedules || []).filter(row => row.employee_id === person.id && (!from || row.work_date >= from) && (!to || row.work_date <= to) && includes(cells, row.cell_id || row.cell_name, value => cellNames.get(value) || value) && includes(shifts, row.shift, shiftKey));
    return {
      id: person.id, employee_id: person.id, name: person.name, corporate_id: person.corporate_id,
      cell_name: [...new Set(matching.map(row => cellNames.get(row.cell_id) || row.cell_name).filter(Boolean))].join(', ') || 'A definir',
      shift: [...new Set(matching.map(row => row.shift).filter(Boolean))].join(', ') || 'A definir',
      planning: schedules.length ? 'Com escala no período' : 'Escala pendente',
    };
  }).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}
