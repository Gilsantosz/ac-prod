import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
import { pcpLotProductionState } from './pcpOrderLoadService';

describe('situação do lote no Histórico do PCP', () => {
  it('distingue aguardando, em andamento, finalizado e encerrado', () => {
    expect(pcpLotProductionState({ general_lot_code: '1', status: 'processed', progress_percent: 0 })).toMatchObject({ key: 'waiting' });
    expect(pcpLotProductionState({ general_lot_code: '1', status: 'processed', progress_percent: 46.4 })).toMatchObject({ key: 'running', progress: 46 });
    expect(pcpLotProductionState({ general_lot_code: '1', status: 'processed', completed_parts: 3 })).toMatchObject({ key: 'running' });
    expect(pcpLotProductionState({ general_lot_code: '1', status: 'completed', production_archived: true })).toMatchObject({ key: 'done', label: 'Finalizado' });
    expect(pcpLotProductionState({ general_lot_code: '1', production_archived: true, production_closed_at: '2026-11-22T10:00:00Z' })).toMatchObject({ key: 'closed' });
  });
  it('não marca importações com erro, canceladas ou sem lote', () => {
    expect(pcpLotProductionState({ general_lot_code: '1', status: 'error', progress_percent: 10 })).toBeNull();
    expect(pcpLotProductionState({ general_lot_code: '1', status: 'cancelled' })).toBeNull();
    expect(pcpLotProductionState({ status: 'processed' })).toBeNull();
  });
});
