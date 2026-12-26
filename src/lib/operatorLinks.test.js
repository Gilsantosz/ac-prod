import { describe, expect, it } from 'vitest';
import { linkedCellIds, linkedMachineIds, linkedPrimaryMachineId, retiredMachines, withMachineCells } from './operatorLinks';

const operator = { primary_cell_id: 'c1', primary_machine_id: 'm1', primary_machine: { id: 'm1', name: 'Serra 1', active: false },
  cell_assignments: [{ cell_id: 'c1', active: true }, { cell_id: 'c9', active: false }],
  machine_assignments: [{ machine_id: 'm1', active: true, production_machines: { name: 'Serra 1', active: false } }, { machine_id: 'm2', active: true, production_machines: { name: 'Serra 2', active: true } }] };

describe('vínculos que o banco aceita', () => {
  it('máquina fora de uso não vai no salvamento, e a tela sabe qual foi', () => {
    expect(retiredMachines(operator)).toEqual([{ id: 'm1', name: 'Serra 1' }]);
    expect(linkedMachineIds(operator)).toEqual(['m2']);
    expect(linkedPrimaryMachineId(operator)).toBeNull();
    expect(linkedCellIds(operator)).toEqual(['c1']);
  });
  it('posto que mudou de célula libera a célula nova', () => {
    expect(withMachineCells(['c1'], ['m2', 'm3'], { m2: 'c4', m3: 'c1' })).toEqual(['c1', 'c4']);
  });
  it('colaborador novo não tem vínculo nenhum', () => {
    expect([linkedCellIds(null), linkedMachineIds(null), linkedPrimaryMachineId(undefined), retiredMachines(null)]).toEqual([[], [], null, []]);
  });
});
