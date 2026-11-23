import { describe, expect, it } from 'vitest';
import { registeredPeopleTeam } from './peopleRegisteredTeam';

const data = {
  cells: [{ id: 'emb', name: 'Embalagem' }],
  employees: [
    { id: 'new', name: 'Ana Nova', corporate_id: '000123', active: true, source_details: { cell_name: 'Embalagem', shift: '2º Turno', operator_updated_on: '2026-10-22' } },
    { id: 'adm', name: 'Bruno ADM', corporate_id: '00456', active: true, source_details: { cell_name: 'ADM', shift: '1º Turno' } },
    { id: 'inactive', name: 'Inativo', active: false },
  ], allocations: [], schedules: [],
};
describe('registered team shared with capacity', () => {
  it('includes a newly registered person before a daily schedule exists and preserves the personnel number', () => {
    const rows = registeredPeopleTeam(data, { from: '2026-10-22', to: '2026-10-22', cells: ['emb'], shifts: ['2'] });
    expect(rows).toEqual([{ id: 'new', employee_id: 'new', name: 'Ana Nova', corporate_id: '000123', cell_name: 'Embalagem', shift: '2º Turno', planning: 'Escala pendente' }]);
    expect(rows[0]).not.toHaveProperty('available_hours');
  });
  it('keeps administrative areas and excludes inactive people', () => {
    expect(registeredPeopleTeam(data).map(row => row.name)).toEqual(['Ana Nova', 'Bruno ADM']);
    expect(registeredPeopleTeam(data, { cells: ['ADM'] })[0].corporate_id).toBe('00456');
  });
  it('uses the historical allocation before an operator edit becomes effective', () => {
    const allocated = { ...data, allocations: [{ employee_id: 'new', cell_id: 'emb', cell_name: 'Embalagem', shift: '1º Turno', valid_from: '2026-01-01' }] };
    expect(registeredPeopleTeam(allocated, { from: '2026-10-21', to: '2026-10-21', shifts: ['1'] })).toHaveLength(2);
    expect(registeredPeopleTeam(allocated, { from: '2026-10-22', to: '2026-10-22', shifts: ['2'] }).map(row => row.id)).toEqual(['new']);
  });
  it('identifies a confirmed schedule only in its selected period and context', () => {
    const scheduled = { ...data, schedules: [{ employee_id: 'new', work_date: '2026-10-22', cell_id: 'emb', shift: '2º Turno' }] };
    expect(registeredPeopleTeam(scheduled, { from: '2026-10-22', to: '2026-10-22', cells: ['emb'], shifts: ['2'] })[0].planning).toBe('Com escala no período');
    expect(registeredPeopleTeam(scheduled, { from: '2026-10-23', to: '2026-10-23', cells: ['emb'] })[0].planning).toBe('Escala pendente');
  });
  it('keeps shared employee references within the selected sector', () => {
    const shared = { sector_id: 'cs', employees: [{ id: 'shared', name: 'Ana', sector_id: 'lsm', source_details: { cell_name: 'Embalagem', shift: '2º Turno', operator_directory: { cs: { cell_name: 'Corte', shift: '1º Turno' } } } }] };
    expect(registeredPeopleTeam(shared, { cells: ['Embalagem'] })).toHaveLength(0);
    expect(registeredPeopleTeam(shared, { cells: ['Corte'], shifts: ['1'] })).toHaveLength(1);
  });
});

it('uses a newer explicit allocation after the operator directory was last changed', () => {
  const rows = registeredPeopleTeam({ ...data, allocations: [{ employee_id: 'new', cell_id: 'emb', shift: '1', valid_from: '2026-11-23' }] }, { from: '2026-11-23', to: '2026-11-23', shifts: ['1'] });
  expect(rows.find(row => row.id === 'new')?.shift).toBe('1º Turno');
});
it('deduplicates a person and keeps simultaneous cell conflicts visible after filtering', () => {
  const fixture = { cells: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], employees: [{ id: 'p', name: 'Pessoa' }],
    allocations: [{ employee_id: 'p', cell_id: 'a', shift: '2', valid_from: '2026-01-01' }, { employee_id: 'p', cell_id: 'b', shift: '2º Turno', valid_from: '2026-01-01' }] };
  expect(registeredPeopleTeam(fixture, { from: '2026-11-23', to: '2026-11-23', cells: ['a'] })).toEqual([expect.objectContaining({ id: 'p', allocation_conflict: true })]);
  expect(registeredPeopleTeam({ ...fixture, allocations: [fixture.allocations[0], fixture.allocations[0]] }, { from: '2026-11-23', to: '2026-11-23' })).toHaveLength(1);
});
