import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getPieceEvents } from './productionPieceService';
import { fetchExternalPackagingHistory } from './externalPackagingHistory';

const state = vi.hoisted(() => ({ context: { id: 'sector-a', generation: 1 }, legacy: [], external: [], rpcError: null, tableError: null, switchSector: false }));
const from = vi.hoisted(() => vi.fn());
const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from, rpc } }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({
  getWorkspaceContext: () => state.context,
  workspaceError: () => Object.assign(new Error('O setor mudou.'), { code: 'SECTOR_CONTEXT_CHANGED' }),
}));
const externalEvent = (extra = {}) => ({
  id: 'external-packaging-1', piece_id: 'piece-1', lot_id: 'lot-1',
  event_type: 'external_reconciliation', event_label: 'Conclusão por conciliação externa',
  created_at: '2026-10-17T12:00:00Z', notes: 'faltantes.csv: embalagem confirmada; etapas anteriores inferidas.',
  metadata: { action: 'complete', import_id: 'import-1', file_hash: 'file-hash', source_row: null }, ...extra,
});
beforeEach(() => {
  state.context = { id: 'sector-a', generation: 1 }; state.legacy = []; state.external = [];
  state.rpcError = null; state.tableError = null; state.switchSector = false;
  from.mockImplementation(() => {
    const query = { select: vi.fn(() => query), eq: vi.fn(() => query),
      order: vi.fn(async () => ({ data: state.legacy, error: state.tableError })) };
    return query;
  });
  rpc.mockImplementation(async () => {
    if (state.switchSector) state.context = { id: 'sector-b', generation: 2 };
    return { data: state.external, error: state.rpcError };
  });
});
describe('external packaging history integration', () => {
  it('merges own external evidence with real events in chronological order', async () => {
    state.external = [externalEvent()];
    state.legacy = [{ id: 'reading-event', event_type: 'reading', created_at: '2026-10-17T11:00:00Z' },
      { id: 'later-reading', event_type: 'reading', created_at: '2026-10-17T13:00:00Z' }];
    expect((await getPieceEvents('piece-1')).map(event => event.id)).toEqual(['reading-event','external-packaging-1','later-reading']);
    expect(rpc).toHaveBeenCalledWith('get_external_packaging_history_v1', { p_piece_id: 'piece-1', p_lot_id: null });
  });
  it('does not silently omit unavailable external history or failed legacy history', async () => {
    state.rpcError = { message: 'Acesso negado.' };
    await expect(getPieceEvents('piece-1')).rejects.toThrow('histórico de conciliação externa');
    state.rpcError = null; state.tableError = { message: 'Falha da conexão.' };
    await expect(getPieceEvents('piece-1')).rejects.toThrow('Falha ao buscar eventos');
  });
  it('rejects stale results when the sector changes while either history is loading', async () => {
    state.switchSector = true;
    await expect(getPieceEvents('piece-1')).rejects.toMatchObject({ code: 'SECTOR_CONTEXT_CHANGED' });
  });
  it('accepts a lot scope but refuses a mixed or absent target before calling the server', async () => {
    state.external = [externalEvent()];
    expect(await fetchExternalPackagingHistory({ lotId: 'lot-1' })).toHaveLength(1);
    expect(rpc).toHaveBeenLastCalledWith('get_external_packaging_history_v1', { p_piece_id: null, p_lot_id: 'lot-1' });
    await expect(fetchExternalPackagingHistory()).rejects.toThrow('Informe uma peça ou um lote');
    await expect(fetchExternalPackagingHistory({ pieceId: 'piece-1', lotId: 'lot-1' })).rejects.toThrow('Informe uma peça ou um lote');
  });
  it('rejects malformed, different-piece and different-lot responses instead of showing a partial history', async () => {
    for (const data of [null, {}, [externalEvent({ event_type: 'reading' })], [externalEvent({ piece_id: 'piece-2' })]]) {
      state.external = data;
      await expect(fetchExternalPackagingHistory({ pieceId: 'piece-1' })).rejects.toThrow('Resposta inválida');
    }
    state.external = [externalEvent({ lot_id: 'lot-2' })];
    await expect(fetchExternalPackagingHistory({ lotId: 'lot-1' })).rejects.toThrow('Resposta inválida');
  });
  it('preserves missing-piece replacement provenance without marking it as a collector reading', async () => {
    state.external = [externalEvent({ event_label: 'Reposição por conciliação externa',
      metadata: { action: 'missing', source_row: 3, proven_stage: null, inferred_stages: [] } })];
    const [event] = await getPieceEvents('piece-1');
    expect(event.event_type).toBe('external_reconciliation');
    expect(event.metadata).toMatchObject({ action: 'missing', source_row: 3, proven_stage: null, inferred_stages: [] });
  });
  it('preserves logical quantity provenance without promoting aggregate packaging evidence to a unit scan', async () => {
    const metadata = { action: 'complete', source_quantity: 3, source_unit: 1,
      proven_stage: null, inferred_stages: ['cut', 'packaging'],
      aggregate_packaging_proven: true, unit_identity_proven: false,
      match_context: { group_key: 'full-spec-hash', group_population: 10, group_missing_requested: 3, allocation_order: 'root_piece_id' } };
    state.external = [externalEvent({ event_label: 'Conclusão por quantidade equivalente', quantity: 0,
      notes: 'Conciliação por quantidade de peças equivalentes; identidade unitária não comprovada.', metadata })];
    const [event] = await getPieceEvents('piece-1');
    expect(event.event_type).toBe('external_reconciliation');
    expect(event.quantity).toBe(0);
    expect(event.event_label).toBe('Conclusão por quantidade equivalente');
    expect(event.metadata).toEqual(metadata);
  });
});
