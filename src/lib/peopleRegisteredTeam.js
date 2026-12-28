import { allocationPeak, planningShiftKey, planningShiftLabel } from './peopleAllocationPlanning';
const shiftKey = planningShiftKey;
const includes = (values, value, key = item => item) => !values?.length || values.includes('all') || values.some(item => key(item) === key(value));

/** Célula e turno do cadastro da pessoa no setor (o que foi salvo em Operadores ou no lançamento). */
export function registeredPlacement(person, sectorId) {
  const details = person?.source_details || {};
  return details.operator_directory?.[sectorId] || (person?.sector_id && sectorId && person.sector_id !== sectorId ? {} : details);
}

// Registered personnel are visible before their daily working schedule is confirmed.
// This directory never contributes hours or nominal production capacity.
export function createRegisteredPeopleTeamReader(data = {}) {
  const cellNames = new Map((data.cells || []).map(row => [row.id, row.name]));
  const byPerson = rows => {
    const result = new Map();
    for (const row of rows || []) {
      if (!result.has(row.employee_id)) result.set(row.employee_id, []);
      result.get(row.employee_id).push(row);
    }
    return result;
  };
  const allocationsByPerson = byPerson(data.allocations);
  const schedulesByPerson = byPerson(data.schedules);
  // An explicit per-calculation index avoids a global cache that could retain
  // another sector or serve stale mutable records after an edit.
  return ({ from, to, cells = [], shifts = [] } = {}) => (data.employees || []).filter(person => person.active !== false).map(person => {
    const allocations = (allocationsByPerson.get(person.id) || []).filter(row => (!to || row.valid_from <= to) && (!from || !row.valid_until || row.valid_until >= from));
    const source = registeredPlacement(person, data.sector_id);
    const currentReference = source.operator_updated_on && (!to || to >= source.operator_updated_on);
    const personSchedules = schedulesByPerson.get(person.id) || [];
    const scheduleContexts = personSchedules.filter(row => (!from || row.work_date >= from) && (!to || row.work_date <= to));
    const newerAllocations = currentReference ? allocations.filter(row => row.valid_from >= source.operator_updated_on) : allocations;
    const contexts = newerAllocations.length ? newerAllocations : source.cell_name || source.shift ? [{ cell_name: source.cell_name, shift: source.shift }] : scheduleContexts.length ? scheduleContexts : [{ cell_name: null, shift: null }];
    const byShift = new Map();
    for (const row of contexts) {
      const key = shiftKey(row.shift);
      if (!byShift.has(key)) byShift.set(key, []);
      byShift.get(key).push(row);
    }
    // Check before cell filtering so a second simultaneous cell cannot disappear.
    const allocationShared = [...byShift.values()].some(rows =>
      new Set(rows.map(row => cellNames.get(row.cell_id) || row.cell_name)).size > 1);
    const allocationConflict = allocationShared && [...byShift.values()].some(rows =>
      new Set(rows.map(row => cellNames.get(row.cell_id) || row.cell_name)).size > 1 &&
      allocationPeak(rows, from || rows.map(row => row.valid_from).filter(Boolean).sort()[0], to || undefined) > 1.000001);
    const matching = contexts.filter(row => includes(cells, row.cell_id || row.cell_name, value => cellNames.get(value) || value) && includes(shifts, row.shift, shiftKey));
    if (!matching.length) return null;
    const schedules = scheduleContexts.filter(row => includes(cells, row.cell_id || row.cell_name, value => cellNames.get(value) || value) && includes(shifts, row.shift, shiftKey));
    return {
      id: person.id, employee_id: person.id, name: person.name, corporate_id: person.corporate_id,
      cell_name: [...new Set(matching.map(row => cellNames.get(row.cell_id) || row.cell_name).filter(Boolean))].join(', ') || 'A definir',
      shift: [...new Set(matching.map(row => planningShiftLabel(row.shift)).filter(Boolean))].join(', ') || 'A definir',
      ...(allocationConflict ? { allocation_conflict: true } : {}),
      ...(allocationShared || matching.some(row => Number(row.allocation_fraction ?? 1) < 1) ? { allocation_partial: true } : {}),
      planning: schedules.length ? 'Com escala no período' : 'Escala pendente',
    };
  }).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

export function registeredPeopleTeam(data = {}, filters = {}) {
  return createRegisteredPeopleTeamReader(data)(filters);
}
