import { beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ error: null, rows: [], sent: [] }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: () => {
  const write = (payload) => { state.sent.push(payload); return { eq: () => write.reply, ...write.reply }; };
  write.reply = { select: () => ({ single: async () => ({ data: state.error ? null : { id: 'new' }, error: state.error }) }) };
  return { insert: (rows) => write(rows[0]), update: write, select: () => ({ eq: async () => ({ data: state.rows, error: null }) }) };
} } }));
import { WorkstationExistsError, createWorkstation, findSameWorkstation, updateWorkstation } from './cellsGoalsService';

const taken = { code: '23505', message: 'duplicate key value violates unique constraint "production_machines_name_cell_name_key"' };
describe('cadastro de máquina ou posto repetido', () => {
  beforeEach(() => { state.error = null; state.rows = []; state.sent = []; });
  it('limpa espaços do nome antes de gravar', async () => {
    await createWorkstation({ name: '  Posto   de  Limpeza ', cell_name: 'Corte' });
    expect(state.sent[0]).toMatchObject({ name: 'Posto de Limpeza', cell_name: 'Corte', active: true });
  });
  it('devolve o cadastro que já existe, dizendo se está fora de uso', async () => {
    state.error = taken; state.rows = [{ id: 'm1', name: 'Posto de Limpeza', cell_name: 'Corte', active: false }];
    const error = await createWorkstation({ name: 'POSTO DE LIMPEZA', cell_name: 'Corte' }).catch((reason) => reason);
    expect(error).toBeInstanceOf(WorkstationExistsError);
    expect(error.existing.id).toBe('m1');
    expect(error.message).toBe('Posto de Limpeza já está cadastrada em Corte, fora de uso. Abra esse cadastro em vez de criar outro.');
  });
  it('quando o cadastro existente não é visível, explica sem expor o texto do banco', async () => {
    state.error = taken;
    await expect(createWorkstation({ name: 'Serra', cell_name: 'Corte' })).rejects.toThrow(/Já existe Serra em Corte, mas o cadastro está ligado a outro setor/);
  });
  it('ao renomear, a própria máquina não conta como repetida', async () => {
    state.error = taken; state.rows = [{ id: 'm1', name: 'Serra', cell_name: 'Corte' }, { id: 'm2', name: 'serra ', cell_name: 'Corte' }];
    await expect(updateWorkstation('m1', { name: 'Serra', cell_name: 'Corte' })).rejects.toMatchObject({ existing: { id: 'm2' } });
  });
  it('acento, maiúscula e espaço não fazem outra máquina; outra célula faz', () => {
    const machines = [{ id: 'm1', name: 'Furadeira  Múltipla', cell_name: 'Furação ' }];
    expect(findSameWorkstation(machines, { name: 'furadeira multipla', cell_name: 'Furacao' })?.id).toBe('m1');
    expect(findSameWorkstation(machines, { name: 'furadeira multipla', cell_name: 'Corte' })).toBeNull();
  });
});
