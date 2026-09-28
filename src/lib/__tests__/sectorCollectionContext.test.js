import { beforeEach, describe, expect, it, vi } from 'vitest';

const { rpc, from } = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc, from } }));
import { fetchCollectionContextSummary } from '@/lib/productionHistoryService';

beforeEach(() => { rpc.mockReset(); from.mockReset(); });

describe('contexto de coleta restrito ao setor', () => {
  it('não reintroduz contagens globais pelo enriquecimento direto após receber o DTO autorizado', async () => {
    rpc.mockResolvedValue({ data: { metrics_scope: 'authorized_cells_recorded_volume_v1', contextFound: true,
      lot: { id: 'lot-1', lot_code: 'Pedido 1', planned_quantity: null, approved_quantity: 5 },
      lotProgress: { total: null, completed: 5, approvedReadings: 5, pending: null, percent: null },
    } });
    const summary = await fetchCollectionContextSummary('lot-1');
    expect(summary.lotProgress).toMatchObject({ completed: 5, total: null, percent: null });
    expect(from).not.toHaveBeenCalled();
  });

  it('não tenta consultar tabelas diretamente depois de uma recusa de autorização', async () => {
    const error = { code: '42501', message: 'COLLECTION_LOT_OUTSIDE_CELL_SCOPE' };
    rpc.mockResolvedValue({ error });
    await expect(fetchCollectionContextSummary('outside')).rejects.toEqual(error);
    expect(from).not.toHaveBeenCalled();
  });
});
