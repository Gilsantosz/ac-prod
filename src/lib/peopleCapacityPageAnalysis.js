import { buildOperationalCapacity } from './peopleOperationalCapacity';
import { buildPeopleCapacitySnapshot } from './peopleCapacitySnapshot';
import { buildPeopleControlImpact } from './peopleControlImpact';
import { registeredPeopleTeam } from './peopleRegisteredTeam';

// Pure calculation boundary: no auth clients, network calls, global caches or UI.
// Production runs this module exclusively inside the capacity page's Worker.
export function buildPeopleCapacityPageAnalysis({ data, filters, advanced }) {
  const result = {
    operationalRows: buildOperationalCapacity(data, filters),
    team: registeredPeopleTeam(data, filters),
    impact: buildPeopleControlImpact(data, filters),
    capacity: null,
    advancedError: null,
  };
  if (advanced) {
    try {
      result.capacity = buildPeopleCapacitySnapshot(data, {
        from: filters.from, to: filters.to, cell: filters.cells, shift: filters.shifts,
        goalContext: data.goalContext || {}, goalError: data.goalError || null,
      });
    } catch (error) { result.advancedError = error.message || 'Não foi possível calcular a análise detalhada.'; }
  }
  return result;
}
