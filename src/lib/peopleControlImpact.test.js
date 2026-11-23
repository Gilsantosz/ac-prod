import { describe, it, expect } from 'vitest';
import { buildPeopleControlImpact } from './peopleControlImpact';
const data = {
  sector_id: 'lsm', cells: [{ id: 'cut', name: 'Corte' }],
  employees: [{ id: 'a', name: 'Ana', corporate_id: '001', source_details: { cell_name: 'Corte', shift: '1º Turno' } }, { id: 'b', name: 'Bruno', source_details: { cell_name: 'Corte', shift: '1º Turno' } }, { id: 'c', name: 'Carla', source_details: { cell_name: 'Embalagem', shift: '2º Turno' } }],
  vacations: [{ id: 'v1', employee_id: 'a', start_date: '2026-10-01', end_date: '2026-10-02', status: 'draft', control_confirmed: true }, { id: 'v2', employee_id: 'a', start_date: '2026-10-02', end_date: '2026-10-02', status: 'approved' }, { id: 'v3', employee_id: 'b', start_date: '2026-10-01', end_date: '2026-10-02', status: 'draft' }],
};
const filters = { from: '2026-10-01', to: '2026-10-03', cells: ['cut'], shifts: ['1º Turno'] };
describe('operational vacation coverage', () => {
  it('separates confirmed and planned people and counts overlapping periods once per employee', () => {
    const result = buildPeopleControlImpact(data, filters);
    expect(result.registered_people).toBe(2);
    expect(result.days[1]).toMatchObject({ vacation_people: 1, planned_people: 1, available_people: 1, projected_people: 0 });
    expect(result.days[2]).toMatchObject({ vacation_people: 0, available_people: 2 });
    expect(result.min_available_people).toBe(1);
  });
  it('preserves the personnel filter and excludes cancelled vacations', () => {
    const result = buildPeopleControlImpact({ ...data, vacations: data.vacations.map(row => ({ ...row, status: 'cancelled' })) }, { ...filters, employee: 'a' });
    expect(result.registered_people).toBe(1); expect(result.peak_vacation_people).toBe(0);
  });
  it('does not count a partial absence as an entire lost person or extend an absence beyond midnight', () => {
    const result = buildPeopleControlImpact({ ...data, vacations: [], absences: [{ employee_id: 'a', starts_at: '2026-10-01T06:00:00-03:00', ends_at: '2026-10-01T08:00:00-03:00', type: 'falta_parcial', status: 'confirmed' }, { employee_id: 'b', starts_at: '2026-10-01T06:00:00-03:00', ends_at: '2026-10-02T00:00:00-03:00', type: 'afastamento', status: 'confirmed' }] }, filters);
    expect(result.days[0].available_people).toBe(1);
    expect(result.days[1].available_people).toBe(2);
  });
});

it('uses the team effective on each day instead of carrying a future allocation backwards', () => {
  const fixture = { cells: [{ id: 'cut', name: 'Corte' }], employees: [{ id: 'a', name: 'Ana' }],
    allocations: [{ employee_id: 'a', cell_id: 'cut', shift: '1', valid_from: '2026-10-02' }] };
  const result = buildPeopleControlImpact(fixture, filters);
  expect(result.days.map(row => row.registered_people)).toEqual([0, 1, 1]);
});
it('reuses the roster between membership changes in an annual filtered view', () => {
  let reads = 0;
  const teamReader = () => { reads++; return [{ id: 'one' }]; };
  const result = buildPeopleControlImpact({ allocations: [{ valid_from: '2026-06-01' }] }, { from: '2026-01-01', to: '2026-12-31', cells: ['c'] }, { teamReader });
  expect(result.days).toHaveLength(365);
  expect(result.days.every(day => day.registered_people === 1)).toBe(true);
  expect(reads).toBe(3);
});
