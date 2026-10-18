import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
const mocks = vi.hoisted(() => ({ requests: [], pages: [], persistedPieces: null }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'packing-user', role: 'user', active: true, permission_version: 1, permissions: { view_traceability: true } } }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: { id: 'sector-lsm' } }) }));
vi.mock('@/lib/lotTrackingService', async original => ({ ...await original(),
  fetchLotTrackingPage: async () => ({ general_lots: [{ batch_id: 'batch-a', general_lot_code: '0015921', catalogOnly: true }], totalBatches: 1 }),
  findTrackingBatch: async () => 'batch-a',
  fetchGeneralLotTracking: async () => ({ general_lots: [{ batch_id: 'batch-a', general_lot_code: '0015921', stages: [], total_pieces: 2, client_lots_count: 1,
    client_lots: [{ lot_id: 'authorized-child-lot', lot_code: '00146389', customer_name: 'Cliente sintético', total_pieces: 2, stages: [] }] }] }),
}));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: table => {
  const request = { table, filters: [] };
  mocks.requests.push(request);
  const query = {
    select(value) { request.select = value; return query; },
    eq(key, value) { request.filters.push(['eq', key, value]); return query; },
    neq(key, value) { request.filters.push(['neq', key, value]); return query; },
    or(value) { request.or = value; return query; },
    order(key) { request.order = key; return query; },
    range(from, to) { request.range = [from, to]; return query; },
    abortSignal(signal) { request.signal = signal; return Promise.resolve(mocks.persistedPieces !== null
      ? { data: request.select.startsWith('id, piece_uid') ? mocks.persistedPieces : [], error: null }
      : mocks.pages.shift() || { data: [], error: null }); },
  };
  return query;
}, rpc: () => ({ abortSignal: () => Promise.resolve({ data: { total_pieces: 2, approved_pieces: 0, pending_pieces: 2 }, error: null }) }) } }));
import LotIntegrity, { fetchLotIntegrityPieces } from './LotIntegrity';

let queryClient;
beforeEach(() => { mocks.requests.length = 0; mocks.pages.length = 0; mocks.persistedPieces = null; });
afterEach(() => { cleanup(); queryClient?.clear(); vi.restoreAllMocks(); });

describe('consulta limitada ao pedido aberto para seus identificadores', () => {
  it('loads both canonical codes and the machining fallback with one query for the opened lot only', async () => {
    const pieces = [{ id: 'piece-one', traceability_code: '000001', piece_code: 'MOD.0001' }];
    mocks.pages.push({ data: pieces, error: null });
    const controller = new AbortController();
    expect(await fetchLotIntegrityPieces('authorized-child-lot', controller.signal)).toEqual(pieces);
    expect(mocks.requests).toHaveLength(1);
    expect(mocks.requests[0]).toMatchObject({ table: 'production_pieces', filters: [['eq', 'lot_id', 'authorized-child-lot'], ['neq', 'status', 'cancelled']], order: 'id', range: [0, 499] });
    expect(mocks.requests[0].select).toContain('traceability_code, piece_code');
    expect(mocks.requests[0].select).toContain('pcp_item:production_lot_items!production_pieces_legacy_production_lot_item_id_fkey(product_code)');
    expect(mocks.requests[0].signal).toBeInstanceOf(AbortSignal);
  });

  it('continues after a full result page instead of silently losing later pieces', async () => {
    const first = Array.from({ length: 500 }, (_, index) => ({ id: `piece-${index}` }));
    const last = { id: 'piece-last', traceability_code: '0000501', piece_code: 'MOD.LAST' };
    mocks.pages.push({ data: first }, { data: [last] });
    const result = await fetchLotIntegrityPieces('authorized-child-lot');
    expect(result).toHaveLength(501);
    expect(result.at(-1)).toEqual(last);
    expect(mocks.requests.map(request => request.range)).toEqual([[0, 499], [500, 999]]);
    expect(mocks.requests.every(request => request.filters[0][2] === 'authorized-child-lot')).toBe(true);
  });

  it('does not swallow row-level authorization errors or turn them into an empty successful list', async () => {
    mocks.pages.push({ data: null, error: new Error('Acesso ao pedido negado.') });
    await expect(fetchLotIntegrityPieces('foreign-child-lot')).rejects.toThrow('Acesso ao pedido negado.');
    expect(mocks.requests).toHaveLength(1);
  });

  it('does not issue an old-scope request after cancellation', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(fetchLotIntegrityPieces('old-scope-lot', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(mocks.requests).toHaveLength(0);
  });

  it('shows both individual codes when an authorized packing profile opens the order detail', async () => {
    mocks.persistedPieces = [
      { id: 'piece-one', piece_name: 'LATERAL UM', traceability_code: '000001', piece_code: 'MOD.0001', status: 'planned' },
      { id: 'piece-two', piece_name: 'LATERAL DOIS', traceability_code: '000002', piece_code: null, pcp_item: { product_code: 'MOD.0002' }, status: 'planned' },
    ];
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={queryClient}><MemoryRouter initialEntries={['/integridade-lote?batchId=batch-a&generalLot=0015921']}><LotIntegrity /></MemoryRouter></QueryClientProvider>);
    await userEvent.click((await screen.findByText('00146389', { exact: true })).closest('button'));
    const title = await screen.findByRole('heading', { name: 'Peças do pedido' });
    const panel = title.closest('[aria-label="Identificação das peças do pedido"]');
    const rows = within(panel).getAllByRole('row');
    expect(within(rows[1]).getByText('LATERAL UM')).toBeInTheDocument();
    expect(within(rows[1]).getByText('000001')).toBeInTheDocument();
    expect(within(rows[1]).getByText('MOD.0001')).toBeInTheDocument();
    expect(within(rows[2]).getByText('000002')).toBeInTheDocument();
    expect(within(rows[2]).getByText('MOD.0002')).toBeInTheDocument();
    const identifierRequests = mocks.requests.filter(request => request.select.startsWith('id, piece_uid'));
    expect(identifierRequests).toHaveLength(1);
    expect(identifierRequests[0].filters[0]).toEqual(['eq', 'lot_id', 'authorized-child-lot']);
  });
});
