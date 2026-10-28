import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), requests: [] }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'operator', permission_version: 1 } }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: { id: 'sector-one', generation: 1 } }) }));
vi.mock('@/hooks/useOperationalAlertDiagnostics', () => ({ useOperationalAlertDiagnostics: () => ({ canDiagnose: false, isFetching: false }) }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: mock.rpc, from: mock.from } }));
import OperationalAlertsPanel from './OperationalAlertsPanel';
const clientLot = '10000000-0000-4000-8000-000000000001';
const scope = { clientLot, generalLot: '15921', order: '146390', backUrl: '/integridade-lote?clientLot=' + clientLot };
const alert = { id: 'alert-one', signature: 'stuck_pieces_group:group', cell: 'cut', resolved: false, metadata: { type: 'stuck_pieces_group', lot_id: 'other-lot', piece_ids: ['10000000-0000-4000-8000-000000000011', '10000000-0000-4000-8000-000000000012'], piece_count: 2, general_lot_code: '15921' } };
let client;
function mount() {
  return render(<QueryClientProvider client={client}><MemoryRouter><OperationalAlertsPanel contextScope={scope} /></MemoryRouter></QueryClientProvider>);
}
beforeEach(() => {
  mock.requests.length = 0;
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mock.rpc.mockImplementation((name, args) => {
    const query = new Proxy({}, { get(_, key) {
      if (key === 'then') return resolve => Promise.resolve(name.includes('summary') ? { data: { complete: true, groups: [] } } : { data: [alert], count: 81 }).then(resolve);
      return () => query;
    } });
    return query;
  });
  mock.from.mockImplementation(table => {
    const request = { table, eq: [], in: [] }; mock.requests.push(request);
    const query = new Proxy({}, { get(_, key) {
      if (key === 'then') return resolve => {
        const pieces = [{ id: '10000000-0000-4000-8000-000000000011', lot_id: clientLot, traceability_code: '00000001', piece_name: 'PEÇA DO PEDIDO', production_orders: { customer_name: 'CLIENTE DO PEDIDO' } }, { id: '10000000-0000-4000-8000-000000000012', lot_id: 'other-lot', traceability_code: '00000002', piece_name: 'PEÇA DE OUTRO PEDIDO' }];
        const data = table === 'production_pieces' ? pieces.filter(piece => request.eq.every(([key, value]) => piece[key] === value)) : table === 'production_lots' ? { id: clientLot, lot_code: '146390' } : [];
        return Promise.resolve({ data }).then(resolve);
      };
      return (...args) => { if (key === 'eq' || key === 'in') request[key].push(args); return query; };
    } }); return query;
  });
});
afterEach(() => { cleanup(); client.clear(); vi.clearAllMocks(); vi.useRealTimers(); });
describe('Alerta de Fluxo do pedido', () => {
  it('envia o filtro exato desde a primeira requisição e mantém o contexto ao limpar filtros', async () => {
    mount();
    await screen.findByRole('button', { name: 'Abrir Detalhes' });
    expect(mock.rpc.mock.calls.every(([, args]) => args.p_filters.client_lot_id === clientLot)).toBe(true);
    expect(screen.getByLabelText('Lote Geral')).toBeDisabled();
    expect(screen.getByLabelText('Lote Geral')).toHaveValue('15921');
    await userEvent.click(screen.getByRole('button', { name: 'Limpar filtros deste pedido' }));
    expect(screen.getByLabelText('Lote Geral')).toHaveValue('15921');
    expect(mock.requests.some(request => request.table === 'alert_action_history')).toBe(false);
    expect(screen.queryByRole('button', { name: 'Resolver Alerta', exact: true })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Voltar à integridade deste pedido' })).toHaveAttribute('href', scope.backUrl);
  });
  it('limita os detalhes de um alerta agrupado e suas leituras e reposições ao pedido aberto', async () => {
    mount(); await userEvent.click(await screen.findByRole('button', { name: 'Abrir Detalhes' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('00000001');
    expect(within(dialog).queryByText('00000002')).not.toBeInTheDocument();
    const fullDetail = within(dialog).getAllByRole('link', { name: 'Detalhamento completo' });
    expect(fullDetail.some(link => link.getAttribute('href') === '/consulta-pedidos?kind=piece&id=10000000-0000-4000-8000-000000000011&detail=1')).toBe(true);
    expect(fullDetail.every(link => link.target === '_blank' && link.rel.includes('noopener'))).toBe(true);
    await userEvent.click(fullDetail[0]);
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(within(dialog).getByText('00000001')).toBeInTheDocument();
    expect(mock.requests.find(request => request.table === 'production_pieces').eq).toContainEqual(['lot_id', clientLot]);
    expect(mock.requests.find(request => request.table === 'production_stage_readings').in).toContainEqual(['piece_id', ['10000000-0000-4000-8000-000000000011']]);
    expect(mock.requests.find(request => request.table === 'replacement_orders').in).toContainEqual(['original_piece_id', ['10000000-0000-4000-8000-000000000011']]);
    expect(mock.requests.find(request => request.table === 'production_lots').eq).toContainEqual(['id', clientLot]);
  });
  it('permite paginar o snapshot confirmado enquanto a mesma página atualiza no fundo', async () => {
    mount(); await screen.findByRole('button', { name: 'Abrir Detalhes' });
    const next = screen.getByRole('button', { name: 'Próxima' });
    let finish;
    mock.rpc.mockImplementation(() => new Proxy({}, { get(_, key) {
      if (key === 'then') return (resolve, reject) => new Promise(done => { finish = done; }).then(resolve, reject);
      return () => mock.rpc();
    } }));
    void client.invalidateQueries({ queryKey: ['all-alerts-list', 'operational-page'] });
    await waitFor(() => expect(client.isFetching()).toBeGreaterThan(0));
    expect(next).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Abrir Detalhes' })).toBeEnabled();
    await act(async () => finish?.({ data: [alert], count: 81 }));
  });
});

