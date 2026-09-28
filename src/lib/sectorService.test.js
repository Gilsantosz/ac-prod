import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSectors, getSectorOptions, saveSector, getSectorAccessStatus, activateSectorAccess } from './sectorService';
import { supabase } from '@/lib/supabaseClient';
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: vi.fn() } }));
beforeEach(() => supabase.rpc.mockReset());

describe('autorização de setores', () => {
  it('valida modo de preparação e só aceita ativação confirmada pelo servidor', async () => {
    supabase.rpc.mockResolvedValueOnce({ data: { enforced: false, can_manage: true, unassigned_profile_count: 3 } });
    expect(await getSectorAccessStatus()).toMatchObject({ enforced: false, unassigned_profile_count: 3 });
    supabase.rpc.mockResolvedValueOnce({ data: { enforced: true, can_manage: true } });
    expect(await activateSectorAccess()).toMatchObject({ enforced: true });
    supabase.rpc.mockResolvedValueOnce({ data: { can_manage: true } });
    await expect(getSectorAccessStatus()).rejects.toThrow('validar');
    supabase.rpc.mockResolvedValueOnce({ data: { enforced: false, can_manage: true } });
    await expect(activateSectorAccess()).rejects.toThrow('confirmou');
  });
  it('aceita somente a lista autorizada retornada pelo servidor', async () => {
    supabase.rpc.mockResolvedValue({ data: [{ id: 's1', name: 'Corte' }], error: null });
    expect(await getSectors()).toEqual([{ id: 's1', name: 'Corte', cells: [], operators: [], profile_ids: [] }]);
    expect(supabase.rpc).toHaveBeenCalledWith('list_sectors_v1');
  });
  it('bloqueia resposta inválida ou ambiente sem migração sem fallback global', async () => {
    supabase.rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(getSectors()).rejects.toThrow('Resposta inválida');
    supabase.rpc.mockResolvedValueOnce({ error: { code: 'PGRST202', message: 'missing RPC' } });
    await expect(getSectors()).rejects.toMatchObject({ code: 'SECTORS_NOT_INSTALLED' });
  });
  it('propaga erros desconhecidos e autorização negada', async () => {
    const error = { code: '42501', message: 'permission denied' };
    supabase.rpc.mockResolvedValue({ error });
    await expect(getSectors()).rejects.toBe(error);
    await expect(getSectorOptions()).rejects.toBe(error);
  });
  it('salva todos os vínculos numa chamada atômica com versão', async () => {
    supabase.rpc.mockResolvedValue({ data: { id: 's1' }, error: null });
    await saveSector({ id: 's1', name: ' Corte  e  Borda ', cellIds: ['c1', 'c1'], operatorIds: ['o1'],
      profileIds: ['u1'], expectedUpdatedAt: '2026-09-27T10:00:00Z' });
    expect(supabase.rpc).toHaveBeenCalledWith('save_sector_v1', { p_payload: {
      id: 's1', name: 'Corte e Borda', description: '', active: true,
      cell_ids: ['c1'], operator_ids: ['o1'], profile_ids: ['u1'], expected_updated_at: '2026-09-27T10:00:00Z',
    } });
  });
  it('não concede autorização automaticamente ao vincular operador', async () => {
    supabase.rpc.mockResolvedValue({ data: { id: 's1' }, error: null });
    await saveSector({ name: 'Borda', operatorIds: ['o1'] });
    expect(supabase.rpc.mock.calls[0][1].p_payload.profile_ids).toEqual([]);
  });
  it('recusa edição sem versão e conflitos concorrentes', async () => {
    await expect(saveSector({ id: 's1', name: 'Corte' })).rejects.toThrow('Atualize');
    expect(supabase.rpc).not.toHaveBeenCalled();
    supabase.rpc.mockResolvedValue({ error: { code: '40001', message: 'SECTOR_EDIT_CONFLICT' } });
    await expect(saveSector({ id: 's1', name: 'Corte', expectedUpdatedAt: 'v1' })).rejects.toThrow('outra pessoa');
  });
  it('rejeita opções incompletas sem limpar permissões salvas', async () => {
    supabase.rpc.mockResolvedValue({ data: { cells: [], operators: [] } });
    await expect(getSectorOptions()).rejects.toThrow('vínculos');
  });
});
