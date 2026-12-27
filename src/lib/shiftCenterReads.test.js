import { beforeEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '@/lib/supabaseClient';
import { fetchLotRouteMetrics } from './shiftCenter';

vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: vi.fn() } }));

const route = () => ({
  batch_id: 'batch-a',
  batch_stages: [{ stage_code: 'edge', required_pieces: 100, completed_pieces: 60, replacement_pending_pieces: 5, manual_quantity: 10 }],
  lot_stages: { 'order-a': [{ stage_code: 'edge', required_pieces: 40, completed_pieces: 25, replacement_pending_pieces: 5 }] },
});

describe('leitura enxuta do roteiro da Central do Turno', () => {
  beforeEach(() => vi.clearAllMocks());

  it('consulta só as etapas necessárias e preserva os valores e pedidos completos', async () => {
    const data = route();
    const abortSignal = vi.fn().mockResolvedValue({ data, error: null });
    supabase.rpc.mockReturnValue({ abortSignal });
    const signal = new AbortController().signal;
    expect(await fetchLotRouteMetrics('batch-a', { signal })).toEqual(data);
    expect(supabase.rpc).toHaveBeenCalledExactlyOnceWith('get_lot_route_stage_progress', { p_batch_id: 'batch-a' });
    expect(abortSignal).toHaveBeenCalledWith(signal);
  });

  it.each([
    null,
    { ...route(), batch_id: 'another-batch' },
    { ...route(), batch_stages: null },
    { ...route(), lot_stages: null },
    { ...route(), lot_stages: [] },
  ])('recusa resposta incompleta ou de outro lote: %j', async data => {
    supabase.rpc.mockResolvedValue({ data, error: null });
    await expect(fetchLotRouteMetrics('batch-a')).rejects.toThrow('Roteiro do lote incompleto');
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
  });

  it('mantém a recusa de acesso sem buscar outra fonte ou fabricar uma resposta vazia', async () => {
    const error = { code: '42501', message: 'WORKSPACE_ACCESS_DENIED' };
    supabase.rpc.mockResolvedValue({ data: null, error });
    await expect(fetchLotRouteMetrics('batch-a')).rejects.toBe(error);
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
  });
});
