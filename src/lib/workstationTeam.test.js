import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/operatorAdminService', () => ({ updateOperator: vi.fn() }));
import { linkChanges, operatorSavePayload, saveWorkstationTeam, unlinkChanges, workstationTeam } from './workstationTeam';

const person = (id, extra = {}) => ({ id, name: `Pessoa ${id}`, shift: '1º Turno', active: true, primary_cell_id: 'c1', primary_machine_id: 'm1',
  cell_assignments: [{ cell_id: 'c1', active: true }], machine_assignments: [{ machine_id: 'm1', active: true }], ...extra });

describe('equipe do posto', () => {
  it('separa quem é do posto de quem só está autorizado e ignora vínculo ou pessoa inativa', () => {
    const people = [person('a', { primary_machine_id: 'm2', machine_assignments: [{ machine_id: 'm1', active: true }] }), person('b'), person('c', { active: false }), person('d', { primary_machine_id: null, machine_assignments: [{ machine_id: 'm1', active: false }] })];
    expect(workstationTeam(people, 'm1').map((item) => [item.operator.id, item.principal])).toEqual([['b', true], ['a', false]]);
    expect(workstationTeam(people, null)).toEqual([]);
  });
  it('entrar no posto novo guarda as células e os postos que a pessoa já tinha', () => {
    expect(linkChanges(person('a'), { cellId: 'c2', machineId: 'm9', principal: true })).toEqual({ primary_cell_id: 'c2', primary_machine_id: 'm9', cell_ids: ['c1', 'c2'], machine_ids: ['m1', 'm9'] });
    expect(linkChanges(person('a'), { cellId: 'c2', machineId: 'm9', principal: false })).toEqual({ cell_ids: ['c1', 'c2'], machine_ids: ['m1', 'm9'] });
  });
  it('sair do posto não mexe nos outros', () => {
    expect(unlinkChanges(person('a', { machine_assignments: [{ machine_id: 'm1', active: true }, { machine_id: 'm2', active: true }] }), 'm1')).toEqual({ primary_machine_id: null, machine_ids: ['m2'] });
  });
  it('quem tem cadastro de pessoas vai com a revisão, para não gravar por cima de outra alteração', () => {
    expect(operatorSavePayload(person('a', { employee_id: 'e1', employee_revision: 4, corporate_id: 'x' }))).toMatchObject({ employee_id: 'e1', employee_revision: 4, employee_request_id: expect.any(String) });
    expect(operatorSavePayload(person('a'))).not.toHaveProperty('employee_id');
  });
  it('uma pessoa que falha não impede as outras e volta com o motivo em português', async () => {
    const save = vi.fn(async (id) => { if (id === 'b') throw new Error('HR_STALE_REVISION'); });
    const { saved, failed } = await saveWorkstationTeam({ operators: [person('a'), person('b'), person('c')], cellId: 'c1', machineId: 'm9', add: [{ id: 'a' }, { id: 'b' }], remove: ['c'], save });
    expect(saved.map((item) => item.id)).toEqual(['c', 'a']);
    expect(failed).toEqual([expect.objectContaining({ operator: expect.objectContaining({ id: 'b' }), message: expect.stringMatching(/Outra pessoa alterou/) })]);
  });
  it('quem está ligado a uma máquina desativada ou que mudou de célula consegue entrar no posto novo', async () => {
    const save = vi.fn(async () => ({}));
    const stuck = person('a', { primary_machine_id: 'm2', machine_assignments: [{ machine_id: 'm2', active: true, production_machines: { name: 'Serra', active: false } }, { machine_id: 'm3', active: true, production_machines: { name: 'Prensa', active: true } }] });
    await saveWorkstationTeam({ operators: [stuck], cellId: 'c1', machineId: 'm9', add: [{ id: 'a', principal: false }], cellOfMachine: { m3: 'c7' }, save });
    expect(save).toHaveBeenCalledWith('a', expect.objectContaining({ primary_machine_id: null, machine_ids: ['m3', 'm9'], cell_ids: ['c1', 'c7'] }));
  });
});
