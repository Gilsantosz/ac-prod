import { describe, it, expect, vi } from 'vitest';
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
import { manualReportMachineCandidates, machineForReportRow, linkReportMachines } from './manualReportMachines';
import { machineDayGoal } from './machineGoals';

const cells = [{ id: 'bordo', name: 'Bordo' }, { id: 'corte', name: 'Corte' }, { id: 'usi', name: 'Usinagem CNC' }, { id: 'emb', name: 'Embalagem' }];
describe('máquinas do relatório manual no cadastro', () => {
  it('propõe as máquinas na célula correspondente, sem Embalagem nem duplicar as existentes', () => {
    const list = manualReportMachineCandidates(cells, [{ id: 'm1', name: 'homag  1', cell_name: 'Bordo ' }]);
    expect(list.find((item) => item.name === 'Homag 1')).toMatchObject({ cell_name: 'Bordo', metric_unit: 'metros', existing: { id: 'm1' } });
    expect(list.find((item) => item.name === 'Biesse 1')).toMatchObject({ cell_name: 'Corte', metric_unit: 'chapas', existing: null });
    expect(list.find((item) => item.name === 'Rover A')).toMatchObject({ cell_name: 'Usinagem CNC', metric_unit: 'peças' });
    expect(list.some((item) => item.cell_name === 'Embalagem' || /Sobra/.test(item.name))).toBe(false);
    expect(manualReportMachineCandidates([{ id: 'x', name: 'Outra', active: true }], [])).toEqual([]);
  });

  it('liga linha e máquina pelo nome na mesma célula e preserva vínculo existente', () => {
    const machines = [{ id: 'a', name: 'Nanxing', cell_name: 'Bordo' }, { id: 'b', name: 'Nanxing', cell_name: 'Usinagem CNC' }, { id: 'c', name: 'Velha', cell_name: 'Bordo', active: false }];
    expect(machineForReportRow({ label: 'Nanxing', kind: 'production' }, machines, 'Usinagem CNC').id).toBe('b');
    expect(machineForReportRow({ label: 'Velha', kind: 'production' }, machines, 'Bordo')).toBeNull();
    expect(machineForReportRow({ label: 'Sobra', kind: 'detail' }, machines, 'Bordo')).toBeNull();
    const report = { rows: [{ key: '1', label: 'Nanxing', kind: 'production', cell_id: 'bordo' }, { key: '2', label: 'Nanxing', kind: 'production', cell_id: 'usi', machine_id: 'manual' }, { key: '3', label: 'X', kind: 'production', cell_id: '' }] };
    const linked = linkReportMachines(report, cells, machines);
    expect(linked.rows.map((row) => row.machine_id)).toEqual(['a', 'manual', undefined]);
    expect(linkReportMachines(linked, cells, machines)).toBe(linked);
  });

  it('soma meta e capacidades dos turnos vigentes da máquina na unidade da linha', () => {
    const goals = [
      { machine_id: 'a', shift: '1º Turno', date: '2026-10-01', metric_unit: 'meters', target: 900, capacity: 1000, nominal_capacity: 1200 },
      { machine_id: 'a', shift: '1º Turno', date: '2026-10-20', metric_unit: 'meters', target: 950, capacity: 1050, nominal_capacity: 1200 },
      { machine_id: 'a', shift: '2º Turno', date: '2026-10-01', metric_unit: 'meters', target: 800, capacity: null, nominal_capacity: 1100 },
      { machine_id: 'a', shift: '3º Turno', date: '2026-10-25', metric_unit: 'meters', target: 500 },
    ];
    expect(machineDayGoal(goals, 'a', 'meters', '2026-10-21')).toEqual({ target: 1750, capacity: null, nominal_capacity: 2300, shifts: 2 });
    expect(machineDayGoal(goals, 'a', 'pieces', '2026-10-21')).toBeNull();
    expect(machineDayGoal(goals, 'b', 'meters', '2026-10-21')).toBeNull();
  });
});

import { withNotesOccurrence } from './manualReportOccurrence';
describe('observações do relatório como ocorrência', () => {
  it('sugere a célula Embalagem uma vez e mantém o mesmo ID nas edições', () => {
    const first = withNotesOccurrence({ notes: '' }, 'Texto', cells);
    expect(first.notesOccurrence).toEqual({ id: expect.any(String), cell: 'Embalagem' });
    const again = withNotesOccurrence(first, 'Texto alterado', cells);
    expect(again.notesOccurrence).toBe(first.notesOccurrence);
    expect(withNotesOccurrence({ notes: '' }, '   ', cells).notesOccurrence).toBeUndefined();
  });
});
