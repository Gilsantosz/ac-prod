import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
const mocks = vi.hoisted(() => ({ requests: [], pages: [], persistedPieces: null, problematicPieces: [], integrity: null, clientLotPatch: {} }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'packing-user', role: 'user', active: true, permission_version: 1, permissions: { view_traceability: true } } }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: { id: 'sector-lsm' } }) }));
vi.mock('@/lib/lotTrackingService', async original => ({ ...await original(),
  fetchLotTrackingPage: async () => ({ general_lots: [{ batch_id: 'batch-a', general_lot_code: '0015921', catalogOnly: true }], totalBatches: 1 }),
  findTrackingBatch: async () => 'batch-a',
  fetchGeneralLotTracking: async () => ({ general_lots: [{ batch_id: 'batch-a', general_lot_code: '0015921', stages: [], total_pieces: 2, client_lots_count: 1,
    client_lots: [{ lot_id: 'authorized-child-lot', lot_code: '00146389', customer_name: 'Cliente sintético', total_pieces: 2, stages: [], ...mocks.clientLotPatch }] }] }),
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
      ? { data: request.select.startsWith('id, piece_uid') ? mocks.persistedPieces : request.or ? mocks.problematicPieces : [], error: null }
      : mocks.pages.shift() || { data: [], error: null }); },
  };
  return query;
}, rpc: () => ({ abortSignal: () => Promise.resolve({ data: mocks.integrity || { total_pieces: 2, approved_pieces: 0, pending_pieces: 2 }, error: null }) }) } }));
import LotIntegrity, { fetchLotIntegrityPieces, fetchLotPieceReadings } from './LotIntegrity';

let queryClient;
function LocationProbe() { const location = useLocation(); return <output aria-label="Endereço atual">{location.pathname}{location.search}</output>; }
beforeEach(() => { mocks.requests.length = 0; mocks.pages.length = 0; mocks.persistedPieces = null; mocks.problematicPieces = []; mocks.integrity = null; mocks.clientLotPatch = {}; });
afterEach(() => { cleanup(); queryClient?.clear(); vi.restoreAllMocks(); });

describe('consulta limitada ao pedido aberto para seus identificadores', () => {
  it.each(['authorized-child-lot', '00146389'])('reabre o pedido ao voltar da central por identidade ou código (%s)', async clientLotParam => {
    mocks.persistedPieces = [{ id: 'piece-one', traceability_code: '000001', piece_name: 'LATERAL UM', status: 'planned' }];
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={queryClient}><MemoryRouter initialEntries={['/integridade-lote?batchId=batch-a&generalLot=0015921&clientLot=' + clientLotParam]}><LotIntegrity /></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByRole('heading', { name: 'Peças do pedido' })).toBeInTheDocument();
    expect(await within(screen.getByLabelText('Identificação das peças do pedido')).findByText('LATERAL UM')).toBeInTheDocument();
  });
  it('loads traceability and explicit P/Q programs with one query for the opened lot only', async () => {
    const pieces = [{ id: 'piece-one', traceability_code: '000001', piece_code: 'ITEM.N.0001', machining_side_a: 'PROG0001A', machining_side_b: 'PROG0001B' }];
    mocks.pages.push({ data: pieces, error: null });
    const controller = new AbortController();
    expect(await fetchLotIntegrityPieces('authorized-child-lot', controller.signal)).toEqual(pieces);
    expect(mocks.requests).toHaveLength(1);
    expect(mocks.requests[0]).toMatchObject({ table: 'production_pieces', filters: [['eq', 'lot_id', 'authorized-child-lot'], ['neq', 'status', 'cancelled']], order: 'id', range: [0, 499] });
    expect(mocks.requests[0].select).toContain('traceability_code, piece_code');
    expect(mocks.requests[0].select).toContain('machining_code, machining_side_a, machining_side_b, machining_source');
    expect(mocks.requests[0].select).not.toContain('pcp_item:');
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
      { id: 'piece-one', piece_name: 'LATERAL UM', traceability_code: '000001', piece_code: 'ITEM.N.0001', machining_side_a: 'PROG0001A', machining_side_b: 'PROG0001B', status: 'planned' },
      { id: 'piece-two', piece_name: 'LATERAL DOIS', traceability_code: '000002', piece_code: 'ITEM.N.0002', machining_code: 'PROG0002', status: 'planned' },
    ];
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={queryClient}><MemoryRouter initialEntries={['/integridade-lote?batchId=batch-a&generalLot=0015921']}><LotIntegrity /><LocationProbe /></MemoryRouter></QueryClientProvider>);
    await userEvent.click((await screen.findByText('00146389', { exact: true })).closest('button'));
    const title = await screen.findByRole('heading', { name: 'Peças do pedido' });
    const panel = title.closest('[aria-label="Identificação das peças do pedido"]');
    const rows = within(panel).getAllByRole('row');
    expect(within(rows[1]).getByText('LATERAL UM')).toBeInTheDocument();
    expect(within(rows[1]).getByText('000001')).toBeInTheDocument();
    expect(within(rows[1]).getByText('A: PROG0001A · B: PROG0001B')).toBeInTheDocument();
    expect(within(rows[1]).queryByText('ITEM.N.0001')).not.toBeInTheDocument();
    expect(within(rows[2]).getByText('000002')).toBeInTheDocument();
    expect(within(rows[2]).getByText('PROG0002')).toBeInTheDocument();
    expect(within(rows[2]).queryByText('ITEM.N.0002')).not.toBeInTheDocument();
    const identifierRequests = mocks.requests.filter(request => request.select.startsWith('id, piece_uid'));
    expect(identifierRequests).toHaveLength(1);
    expect(identifierRequests[0].filters[0]).toEqual(['eq', 'lot_id', 'authorized-child-lot']);
    await userEvent.click(screen.getByRole('button', { name: /Alerta de Fluxo/ }));
    const address = new URL(screen.getByLabelText('Endereço atual').textContent, 'https://synthetic.example');
    expect(address.pathname).toBe('/alertas-mes');
    expect(address.searchParams.get('clientLot')).toBe('authorized-child-lot');
    expect(address.searchParams.get('generalLot')).toBe('0015921');
    expect(address.searchParams.get('order')).toBe('00146389');
  });
  it('keeps canonical 219 of 221 consistent with the two requested replacements in the anomaly table', async () => {
    mocks.clientLotPatch = { total_pieces: 221, ready_for_separation_pieces: 219, stages: [
      { stage_code: 'cut', stage_label: 'Corte', required_pieces: 221, completed_pieces: 219 },
      { stage_code: 'cnc', stage_label: 'Usinagem', required_pieces: 161, completed_pieces: 159 },
    ] };
    mocks.integrity = { success: true, lot_id: 'authorized-child-lot', total_pieces: 221, approved_pieces: 219,
      pending_pieces: 2, blocked_pieces: 0, rejected_pieces: 0, rework_pieces: 0, replacement_pieces: 2,
      integrity_percent: 99.1, has_open_replacements: true, has_open_reworks: false, can_close: false };
    mocks.persistedPieces = ['10093633', '10093687'].map((traceability_code, index) => ({
      id: `synthetic-${index}`, traceability_code, piece_code: `MOD.${index}`, piece_name: 'Peça sintética',
      status: 'replacement_requested', replacement_status: 'requested', rework_status: 'none', current_stage: 'cut',
    }));
    mocks.problematicPieces = mocks.persistedPieces;
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={queryClient}><MemoryRouter initialEntries={['/integridade-lote?batchId=batch-a&generalLot=0015921']}><LotIntegrity /></MemoryRouter></QueryClientProvider>);
    await userEvent.click((await screen.findByText('00146389', { exact: true })).closest('button'));
    expect(await screen.findByText(/219 de 221 peças prontas\/concluídas \(99.1%\)/)).toBeInTheDocument();
    const anomalies = (await screen.findByRole('heading', { name: 'Peças Pendentes ou com Anomalias (2)' })).parentElement;
    expect(within(anomalies).getByText('10093633')).toBeInTheDocument();
    expect(within(anomalies).getByText('10093687')).toBeInTheDocument();
    expect(within(anomalies).getAllByText('Reposição: Solicitada')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Aguardando Resoluções' })).toBeDisabled();
    expect(screen.queryByText(/Nenhuma peça deste lote/)).not.toBeInTheDocument();
    const request = mocks.requests.find(request => request.or);
    expect(request.filters[0]).toEqual(['eq', 'lot_id', 'authorized-child-lot']);
    expect(request.or).toContain('replacement_requested');
    expect(request.or).toContain('replacement_status.in.(requested,in_production)');
    expect(request.or).toContain('rework,rework_pending,rework_in_progress,rework_approved');
  });
});

describe('histórico de leituras do pedido', () => {
  const page = (start, size) => ({ data: Array.from({ length: size }, (_, i) => ({ id: `r${start + i}` })), error: null });
  it('pagina todas as leituras e informa quando o histórico está completo', async () => {
    mocks.pages.push(page(0, 1000), page(1000, 250));
    const result = await fetchLotPieceReadings('authorized-child-lot', new AbortController().signal);
    expect(result).toMatchObject({ truncated: false });
    expect(result.rows).toHaveLength(1250);
    expect(mocks.requests.map(request => request.range)).toEqual([[0, 999], [1000, 1999]]);
    expect(mocks.requests[0]).toMatchObject({ table: 'production_stage_readings', filters: [['eq', 'lot_id', 'authorized-child-lot']] });
  });
  it('avisa que o histórico é parcial ao atingir o limite', async () => {
    for (let i = 0; i < 20; i += 1) mocks.pages.push(page(i * 1000, 1000));
    const result = await fetchLotPieceReadings('authorized-child-lot', new AbortController().signal);
    expect(result).toMatchObject({ truncated: true });
    expect(result.rows).toHaveLength(20000);
  });
});
