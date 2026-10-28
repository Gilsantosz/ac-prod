import { describe, expect, it } from 'vitest';
import { buildPeopleCapacityPageAnalysis } from './peopleCapacityPageAnalysis';
import { buildPeopleCapacitySnapshot } from './peopleCapacitySnapshot';
import { buildOperationalCapacity } from './peopleOperationalCapacity';

const filters = { from: '2026-10-01', to: '2026-10-02', cells: [], shifts: [] };
const data = { sector_id: 'LSM', timezone: 'America/Sao_Paulo', config: { revision: 1 }, permissions: { view_capacity: true }, cells: [{ id: 'cut', name: 'Corte', active: true }],
  employees: [{ id: 'p', name: 'Pessoa sintética', active: true, source_details: { cell_name: 'Corte', shift: '1º Turno' } }],
  employments: [], allocations: [], schedules: [], vacations: [], absences: [], capacity_models: [], employee_skills: [],
  goalContext: { goals: [], calendar: [] }, goalError: null };
describe('capacity page calculation boundary', () => {
  it('preserves the exact existing results while moving calculations out of rendering', () => {
    const original = structuredClone(data);
    const result = buildPeopleCapacityPageAnalysis({ data, filters, advanced: true });
    expect(result.operationalRows).toEqual(buildOperationalCapacity(data, filters));
    expect(result.capacity).toEqual(buildPeopleCapacitySnapshot(data, { ...filters, goalContext: data.goalContext }));
    expect(data).toEqual(original);
  });
  it('calculates detailed hours/models only when the user opens that analysis', () => {
    const result = buildPeopleCapacityPageAnalysis({ data, filters, advanced: false });
    expect(result.capacity).toBeNull();
    expect(result.team).toHaveLength(1);
  });
  it('keeps base projections available when detailed calculation refuses an oversized period', () => {
    const result = buildPeopleCapacityPageAnalysis({ data, filters: { ...filters, to: '2028-10-02' }, advanced: true });
    expect(result.capacity).toBeNull();
    expect(result.advancedError).toMatch(/366/);
  });
});
