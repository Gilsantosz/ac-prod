import { describe, it, expect } from 'vitest';
import { allocationPeak, allocationPlanningPreview, planningShiftLabel, savedPlanningWarnings } from './peopleAllocationPlanning';
const data = {
  employees: [{ id: 'ana', name: 'Ana' }], employments: [{ id: 'contract', employee_id: 'ana' }],
  cells: [{ id: 'packing', name: 'Embalagem' }],
  allocations: [{ id: 'old', employee_id: 'ana', cell_id: 'packing', shift: '2', valid_from: '2026-10-12' }],
};
const form = { cell_id: 'packing', shift: '2º Turno', valid_from: '2026-11-23', valid_until: '2026-11-23', allocation_percent: 100 };
describe('advisory allocation planning', () => {
  it('shows an old cell assignment before adding a machine, even without schedules', () => {
    expect(allocationPlanningPreview(data, form, ['contract'])).toEqual([
      { employee_id: 'ana', name: 'Ana', percentage: 200, assignments: ['Embalagem · 2º Turno · vínculo da célula · desde 12/10/2026, sem término'] },
    ]);
    expect(planningShiftLabel('2')).toBe('2º Turno');
  });
  it('does not manufacture a conflict from a missing schedule, another shift or an edit of the same allocation', () => {
    expect(allocationPlanningPreview({ ...data, allocations: [] }, form, ['contract'])).toEqual([]);
    expect(allocationPlanningPreview(data, { ...form, shift: '1º Turno' }, ['contract'])).toEqual([]);
    expect(allocationPlanningPreview(data, form, ['contract'], 'old')).toEqual([]);
  });
  it('uses simultaneous load, inclusive end dates and open-ended periods', () => {
    const rows = [{ valid_from: '2026-01-01', valid_until: '2026-01-10', allocation_fraction: 0.5 },
      { valid_from: '2026-01-11', valid_until: '2026-01-20', allocation_fraction: 0.5 }];
    expect(allocationPeak(rows, '2026-01-01', '2026-01-20')).toBe(0.5);
    expect(allocationPeak([...rows, { valid_from: '2026-01-10', allocation_fraction: 0.5 }], '2026-01-01')).toBe(1);
  });
  it('indexes a large selection without comparing every pair', () => {
    const rows = Array.from({ length: 5000 }, (_, i) => ({ employee_id: 'other-' + i, shift: '2', valid_from: '2026-01-01' }));
    expect(allocationPlanningPreview({ ...data, allocations: [...rows, ...data.allocations] }, form, ['contract'])).toHaveLength(1);
  });
  it('collects confirmed warnings from single and group receipts', () => {
    expect(savedPlanningWarnings({ warnings: [{ code: 'single' }], records: [{ planning_warnings: [{ code: 'group' }] }] })).toEqual([{ code: 'single' }, { code: 'group' }]);
  });
});
