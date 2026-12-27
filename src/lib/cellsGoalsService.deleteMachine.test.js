import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ result: null, calls: [] }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: (table) => ({
  delete: () => ({ eq: (column, value) => ({ select: async () => { state.calls.push([table, column, value]); return state.result; } }) }),
}) } }));
const { deleteCell, deleteWorkstation } = await import('./cellsGoalsService');

beforeEach(() => { state.calls = []; });

describe('deleteWorkstation', () => {
  it('exclui a máquina e confirma pela linha devolvida', async () => {
    state.result = { data: [{ id: 'm1' }], error: null };
    await expect(deleteWorkstation('m1')).resolves.toBe(true);
    expect(state.calls).toEqual([['production_machines', 'id', 'm1']]);
  });
  it('traduz a recusa do banco nos motivos, sem texto técnico', async () => {
    state.result = { data: null, error: { code: '23503', hint: 'MACHINE_IN_USE', details: '["production","operators"]', message: 'x' } };
    await expect(deleteWorkstation('m1')).rejects.toMatchObject({ name: 'MachineInUseError', reasons: ['production', 'operators'] });
  });
  it('chave estrangeira sem detalhe também vira aviso legível', async () => {
    state.result = { data: null, error: { code: '23503', message: 'update or delete on table "production_machines" violates foreign key constraint' } };
    const error = await deleteWorkstation('m1').catch((reason) => reason);
    expect(error).toMatchObject({ name: 'MachineInUseError', reasons: [] });
    expect(error.message).not.toMatch(/foreign key/);
  });
  it('avisa quando a regra de acesso barra a exclusão em silêncio', async () => {
    state.result = { data: [], error: null };
    await expect(deleteWorkstation('m1')).rejects.toThrow(/Sem permissão/);
  });
  it('repassa os outros erros', async () => {
    state.result = { data: null, error: { code: '42501', message: 'WORKSPACE_WRITE_DENIED' } };
    await expect(deleteWorkstation('m1')).rejects.toMatchObject({ code: '42501' });
  });
});

describe('deleteCell', () => {
  it('célula em uso volta com os motivos do banco', async () => {
    state.result = { data: null, error: { code: '23503', hint: 'CELL_IN_USE', details: '["machines","operators"]', message: 'x' } };
    await expect(deleteCell('c1')).rejects.toMatchObject({ name: 'CellInUseError', reasons: ['machines', 'operators'] });
    expect(state.calls).toEqual([['cells', 'id', 'c1']]);
  });
  it('célula sem uso é excluída', async () => {
    state.result = { data: [{ id: 'c1' }], error: null };
    await expect(deleteCell('c1')).resolves.toBe(true);
  });
});
