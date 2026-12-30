import { newDailyReport } from '@/lib/manualDailyReport';
import { describe, it, expect, vi } from 'vitest';
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
import { manualReportMachineCandidates, machineForReportRow, linkReportMachines, reportUnitForMachine, withRegisteredMachines } from './manualReportMachines';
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

describe('máquinas cadastradas entram sozinhas no relatório novo', () => {
  const cells = [{ id: 'bordo', name: 'Bordo', active: true }, { id: 'emb', name: 'Embalagem', active: true }, { id: 'fur', name: 'Furação ', active: true }, { id: 'old', name: 'Corte', active: false }];
  const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const machines = [
    { id: id(1), name: 'Homag 1', cell_name: 'Bordo', metric_unit: 'metros', active: true },
    { id: id(2), name: 'Coladeira Nova', cell_name: 'bordo', metric_unit: 'peças', active: true },
    { id: id(3), name: 'Furadeira 2', cell_name: 'Furação', metric_unit: 'peças', active: true },
    { id: id(4), name: 'Seladora', cell_name: 'Embalagem', metric_unit: 'peças', active: true },
    { id: id(5), name: 'Parada', cell_name: 'Bordo', metric_unit: 'metros', active: false },
    { id: id(6), name: 'Serra', cell_name: 'Corte', metric_unit: 'chapas', active: true },
  ];

  it('usa a unidade da célula em código, mesmo com o cadastro em português ou divergente', () => {
    expect(reportUnitForMachine({ metric_unit: 'metros' }, 'Bordo')).toBe('meters');
    expect(reportUnitForMachine({ metric_unit: 'peças' }, 'Bordo')).toBe('meters');
    expect(reportUnitForMachine({ metric_unit: 'peças' }, 'Furação')).toBe('pieces');
    expect(reportUnitForMachine({ metric_unit: 'capas' }, 'Embalagem')).toBe('covers');
    expect(reportUnitForMachine({ metric_unit: 'volumes' }, 'Embalagem')).toBe('volumes');
    expect(reportUnitForMachine(null, 'Capas Fechadas ')).toBe('volumes');
    expect(reportUnitForMachine({ metric_unit: 'peças' }, 'Capas Fechadas')).toBe('pieces');
    expect(reportUnitForMachine({ metric_unit: 'metros' }, 'Capas Fechadas')).toBe('volumes');
    expect(reportUnitForMachine(null, 'Corte')).toBe('sheets');
  });

  it('acrescenta só a máquina ativa que ainda não tem linha, junto das irmãs, e não mexe no que aponta por total', () => {
    const report = newDailyReport('2026-12-23', cells);
    const next = withRegisteredMachines(report, cells, machines);
    const added = next.rows.filter(row => row.key.startsWith('custom-'));
    expect(added.map(row => [row.label, row.section, row.unit, row.cell_id, row.machine_id])).toEqual([
      ['Coladeira Nova', 'Coladeira', 'meters', 'bordo', id(2)],
      ['Furadeira 2', 'Furação ', 'pieces', 'fur', id(3)],
    ]);
    // Formato de chave que o banco aceita para linha fora do catálogo.
    for (const row of added) expect(row.key).toMatch(/^custom-[0-9a-f-]{36}$/);
    const sections = next.rows.map(row => row.section);
    expect(sections.indexOf('Coladeira') + sections.filter(item => item === 'Coladeira').length - 1).toBe(next.rows.findIndex(row => row.label === 'Coladeira Nova'));
    expect(next.rows.some(row => row.label === 'Seladora' || row.label === 'Parada' || row.label === 'Serra')).toBe(false);
    expect(report.rows.some(row => row.key.startsWith('custom-'))).toBe(false);
    // Repetir não duplica.
    expect(withRegisteredMachines(next, cells, machines)).toBe(next);
  });
});
