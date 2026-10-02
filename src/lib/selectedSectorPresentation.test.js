import { describe, it, expect } from 'vitest';
import { profileCellNames, visibleProfileCells, visibleOperator, groupOperatorsByCells } from './selectedSectorPresentation';
const cs = { cells: [{ id: 'cs', name: 'Corte CS' }] };
describe('selected-sector presentation', () => {
  it('shows only current-sector profile cells without changing stored assignments', () => {
    const profile = { managed_cells: ['Corte LSM', ' corte cs ', 'Corte CS'] };
    expect(visibleProfileCells(profile, cs)).toEqual(['Corte CS']);
    expect(profile.managed_cells).toEqual(['Corte LSM', ' corte cs ', 'Corte CS']);
    expect(visibleProfileCells(profile, { cells: [] })).toEqual([]);
  });
  it('handles historical scope and JSON cell formats without inventing grants', () => {
    expect(profileCellNames({ cell: '["Corte LSM","Corte CS"]' })).toEqual(['Corte LSM', 'Corte CS']);
    expect(visibleProfileCells({ access_scope: { cells: ['Corte LSM'] } }, cs)).toEqual([]);
  });
  it('does not create a foreign-cell group for a shared operator', () => {
    const operator = { id: 'shared', cells: ['Corte LSM', 'Corte CS', ' corte cs '] };
    const groups = groupOperatorsByCells([operator], cs.cells);
    expect(Object.keys(groups)).toEqual(['Corte CS', 'Outros']);
    expect(groups['Corte CS']).toEqual([operator]);
    expect(groups.Outros).toEqual([]);
  });
  it('supports a legacy primary-cell object and an unassigned local operator', () => {
    const local = { primary_cell: { name: 'Corte CS' } }, foreign = { cells: ['Corte LSM'] };
    const groups = groupOperatorsByCells([local, foreign], cs.cells);
    expect(groups['Corte CS']).toEqual([local]);
    expect(groups.Outros).toEqual([foreign]);
  });
  it('preserves unambiguous local aliases without creating foreign or ambiguous groups', () => {
    const edge = { cells: ['Borda'] }, drill = { cells: ['Furacao'] }, foreign = { cells: ['Corte LSM'] };
    const groups = groupOperatorsByCells([edge, drill, foreign], [{ name: 'Bordo' }, { name: 'Furação' }]);
    expect(groups.Bordo).toEqual([edge]); expect(groups['Furação']).toEqual([drill]);
    expect(groups.Outros).toEqual([foreign]);
    const ambiguous = groupOperatorsByCells([{ cells: ['edge'] }, edge], [{ name: 'Bordo' }, { name: 'Borda' }]);
    expect(ambiguous.Outros).toEqual([{ cells: ['edge'] }]); expect(ambiguous.Borda).toEqual([edge]);
  });
  it('removes foreign primary labels and counts from display without truncating edit data', () => {
    const operator = { cells: ['Corte LSM', 'Corte CS'], primary_cell_id: 'lsm', primary_cell: { id: 'lsm', name: 'Corte LSM' }, primary_machine_id: 'm-lsm', primary_machine: { id: 'm-lsm', name: 'Máquina LSM' }, cell_assignments: [{ cell_id: 'lsm' }, { cell_id: 'cs' }], machine_assignments: [{ machine_id: 'm-lsm' }, { machine_id: 'm-cs' }] };
    const original = structuredClone(operator);
    const display = visibleOperator(operator, cs, [{ id: 'm-cs', cell_id: 'cs' }]);
    expect(display.primary_cell).toBeNull(); expect(display.primary_machine).toBeNull();
    expect(display.cells).toEqual(['Corte CS']);
    expect(display.cell_assignments).toEqual([{ cell_id: 'cs' }]);
    expect(display.machine_assignments).toEqual([{ machine_id: 'm-cs' }]);
    expect(operator).toEqual(original);
  });
});
