import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/utils/renderWithProviders';
import ShiftControlCenter from './ShiftControlCenter';
import { fetchDashboardGoalContext, fetchDashboardProductionEntries } from '@/lib/dashboardData';
import { fetchDashboardExternalCompletionMetrics } from '@/lib/dashboardExternalCompletion';
import { fetchLotOrders, fetchLotRouteMetrics, fetchShiftCenterSummary } from '@/lib/shiftCenter';
import { fetchMesAlerts } from '@/lib/mesAlertsDashboard';

vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'gestor', role: 'admin', active: true, permissions: {} } }) }));
vi.mock('@/hooks/useSectors', () => ({ useSectors: () => ({ sectors: [{ id: 's1', name: 'LSM', active: true, cells: [{ name: 'Corte' }, { name: 'Borda' }, { name: 'Usinagem' }] }], isLoading: false, accessEnforced: true, isAdmin: false }) }));
vi.mock('@/hooks/useCells', () => ({ useCells: () => ({ activeCells: [] }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: { id: 's1' } }) }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('@/lib/dashboardData', () => ({ fetchDashboardProductionEntries: vi.fn(), fetchDashboardGoalContext: vi.fn() }));
vi.mock('@/lib/dashboardExternalCompletion', () => ({ fetchDashboardExternalCompletionMetrics: vi.fn() }));
vi.mock('@/lib/shiftCenter', async importOriginal => ({ ...await importOriginal(), fetchShiftCenterSummary: vi.fn(), fetchLotRouteMetrics: vi.fn(), fetchLotOrders: vi.fn() }));
vi.mock('@/lib/mesAlertsDashboard', async importOriginal => ({ ...await importOriginal(), fetchMesAlerts: vi.fn() }));

const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const entry = (cell, produced, extra = {}) => ({ id: `${cell}-${produced}`, date: today, shift: '1º Turno', cell, produced, metric_unit: 'pieces', approval_status: 'valid', ...extra });
const stage = (code, required, completed) => ({ stage_code: code, required_pieces: required, completed_pieces: completed, replacement_pending_pieces: 0 });
const ROUTES = {
  b1: { batch_id: 'b1', batch_stages: [stage('cut', 100, 100), stage('edge', 100, 50)], lot_stages: { p1: [stage('cut', 60, 60), stage('edge', 60, 45)], p2: [stage('cut', 40, 40), stage('edge', 40, 5)] } },
  b2: { batch_id: 'b2', batch_stages: [stage('cut', 300, 0), stage('edge', 100, 0)], lot_stages: {} },
};
const goal = (cell, target) => ({ id: `g-${cell}`, date: '2026-07-01', shift: '1º Turno', cell_name: cell, cell, metric_unit: 'pieces', target });

describe('Central do Turno', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchDashboardProductionEntries.mockResolvedValue([entry('Corte', 120), entry('Borda', 40), entry('Usinagem', 90)]);
    fetchDashboardGoalContext.mockResolvedValue({ goals: [goal('Corte', 100), goal('Borda', 100), goal('Usinagem', 100)], calendar: [{ id: 'c', date: today, cell: null, shift: null, is_workday: true }] });
    fetchDashboardExternalCompletionMetrics.mockResolvedValue({ entries: [] });
    fetchShiftCenterSummary.mockResolvedValue({
      version: 1, date: today,
      lots: [
        { batch_id: 'b1', code: '16002', total_parts: 2964, completed_parts: 2766, total_operations: 13236, completed_operations: 12396, customers_count: 14 },
        { batch_id: 'b2', code: '16012', total_parts: 3124, completed_parts: 0, total_operations: 13867, completed_operations: 0, customers_count: 15 },
      ],
      replacements: { open: 465, delayed: 400, oldest_at: '2026-11-02T06:14:31Z',
        by_lot: [{ general_lot_code: '15992', lot_code: '147001', order_number: '147001', customer_name: 'CLIENTE A', open: 9, oldest_at: '2026-11-02T06:14:31Z' }],
        by_cell: [{ cell: 'Corte', open: 300 }] },
      quality: { open: 0, critical: 0, overdue: 0 },
      collection: [{ cell: 'Corte', readings: 374, blocked: 37, last_at: '2026-11-09T00:27:23Z' }],
      downtime: { occurrences: 0, occurrence_minutes: 0, entries_with_downtime: 0, entry_minutes: 0 },
    });
    fetchLotRouteMetrics.mockImplementation(async id => ROUTES[id]);
    fetchLotOrders.mockResolvedValue([{ id: 'p1', order: '147001', lotCode: 'L-1', customer: 'CLIENTE A' }, { id: 'p2', order: '147002', lotCode: 'L-2', customer: 'CLIENTE B' }]);
    fetchMesAlerts.mockResolvedValue([
      { signature: 'pending_replacement:a', severity: 'high', _count: 131, cell: 'Corte' },
      { metadata: { type: 'stuck_pieces_group', general_lot_code: '16002', piece_count: 27 }, severity: 'warning', _count: 27 },
    ]);
  });

  it('consolida meta, gargalo, lotes, reposições, alertas e confiabilidade em uma tela', async () => {
    renderWithProviders(<ShiftControlCenter />);
    expect(await screen.findByRole('heading', { name: 'Central do Turno' })).toBeInTheDocument();
    const metrics = screen.getByLabelText('Indicadores do turno');
    expect(await within(metrics).findByText('76,7%')).toBeInTheDocument();
    expect(within(metrics).getByText('Gargalo: Borda (40%)')).toBeInTheDocument();
    expect(within(metrics).getByText('1 de 3 células na meta')).toBeInTheDocument();
    expect(within(metrics).getByText('465')).toBeInTheDocument();
    // Cada indicador abre a fonte da informação.
    expect(within(metrics).getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([
      '/', '/acompanhamento-lotes', '/reposicao?prazo=atrasadas', '/alertas-mes/dashboard']);
    expect(screen.getByRole('link', { name: /0 NC aberta/ })).toHaveAttribute('href', '/qualidade/nao-conformidades');
    // Atalhos no topo, e o clique guarda a trilha para manter os atalhos na página de destino.
    const shortcuts = screen.getByRole('navigation', { name: 'Atalhos da Central do Turno' });
    expect(within(shortcuts).getByRole('link', { name: /Resumo diário/ })).toHaveAttribute('href', '/resumo-diario');
    within(shortcuts).getByRole('link', { name: /OEE/ }).click();
    expect(JSON.parse(sessionStorage.getItem('lf-shift-center-trail:v1'))).toEqual(expect.objectContaining({ userId: 'gestor' }));

    const cells = screen.getByRole('list', { name: 'Células do turno' });
    expect(within(cells).getAllByRole('listitem')[0]).toHaveTextContent(/Borda.*Gargalo/);
    expect(within(cells).getAllByRole('link')[0]).toHaveAttribute('href', '/?cell=Borda');
    expect(within(cells).getAllByRole('listitem')[2]).toHaveTextContent('374 bipagens');

    const lots = screen.getByRole('list', { name: 'Lotes em produção' });
    expect(within(lots).getAllByRole('listitem')[0]).toHaveTextContent('Lote 16002');
    expect(within(lots).getAllByRole('link', { name: /Qual pedido sai primeiro/ })[0]).toHaveAttribute('href', '/integridade-lote?generalLot=16002&separacao=1');

    expect(screen.getByRole('list', { name: 'Reposições por pedido' })).toHaveTextContent('Pedido 147001 · lote 15992');
    const alerts = await screen.findByRole('list', { name: 'Alertas por causa' });
    expect(within(alerts).getAllByRole('listitem')[0]).toHaveTextContent('Reposição pendente');
    expect(screen.getByRole('list', { name: 'Pendências de dados' })).toHaveTextContent('Nenhuma parada registrada hoje');
    expect(screen.getByRole('list', { name: 'Pendências de dados' })).toHaveTextContent('2 de 3 células sem bipagem hoje');
    expect(fetchDashboardProductionEntries).toHaveBeenCalledWith(today, 'disabled', expect.objectContaining({ cellNames: ['Borda', 'Corte', 'Usinagem'], period: expect.objectContaining({ from: today, to: today }) }));
  });

  it('consolida o roteiro de todos os lotes e filtra por lote, pedido e célula na própria tela, sem novas leituras', async () => {
    renderWithProviders(<ShiftControlCenter />);
    const metrics = await screen.findByLabelText('Indicadores do turno');
    // Consolidação completa: (100 + 50 + 0 + 0) de 600 peças-etapa nos dois lotes abertos.
    expect(await within(metrics).findByText('25%')).toBeInTheDocument();
    const routeChart = screen.getByRole('region', { name: 'Roteiro produtivo por etapa' });
    expect(within(routeChart).getByRole('button', { name: /Corte: 25%.*100 de 400 peças · faltam 300/ })).toBeInTheDocument();
    expect(within(routeChart).getByRole('button', { name: /Bordo: 25%.*50 de 200 peças/ })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Situação do roteiro' })).getByRole('button', { name: /Pendentes.*450.*75%/ })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Meta x realizado por célula' })).getByRole('button', { name: /Borda: 40%.*40 de 100 peças/ })).toBeInTheDocument();
    expect(fetchLotRouteMetrics).toHaveBeenCalledTimes(2);
    const reads = () => [fetchDashboardProductionEntries, fetchDashboardGoalContext, fetchDashboardExternalCompletionMetrics, fetchShiftCenterSummary, fetchMesAlerts, fetchLotRouteMetrics]
      .map(read => read.mock.calls.length);
    const before = reads();

    // Lote: roteiro, lista de lotes, reposições e alertas passam a ser só do lote; aparece a tabela de pedidos.
    fireEvent.change(screen.getByLabelText('Lote'), { target: { value: 'b1' } });
    expect(await within(metrics).findByText('75%')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Lotes em produção' })).getAllByRole('listitem')).toHaveLength(1);
    expect(within(metrics).getByText('27')).toBeInTheDocument();
    const orders = await screen.findByRole('table', { name: 'Pedidos do lote 16002' });
    expect(within(orders).getAllByRole('row').slice(1).map(row => row.textContent)).toEqual(['147001CLIENTE A100%75%87,5%', '147002CLIENTE B100%12,5%56,3%']);
    expect(fetchLotOrders).toHaveBeenCalledWith('b1', expect.anything());

    // Pedido: escolhido no seletor ou na tabela.
    fireEvent.click(within(orders).getByRole('button', { name: '147002' }));
    expect(screen.getByLabelText('Pedido')).toHaveValue('p2');
    expect(await within(metrics).findByText('56,3%')).toBeInTheDocument();
    expect(within(routeChart).getByRole('button', { name: /Bordo: 12,5%.*5 de 40 peças/ })).toBeInTheDocument();

    // Célula: só a etapa correspondente (Borda = Bordo), as linhas de meta e os alertas dela.
    fireEvent.change(screen.getByLabelText('Célula'), { target: { value: 'Borda' } });
    expect(await within(metrics).findByText('12,5%')).toBeInTheDocument();
    expect(within(routeChart).queryByRole('button', { name: /Corte/ })).not.toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Células do turno' })).getAllByRole('listitem')).toHaveLength(1);
    expect(within(metrics).getByText('40%')).toBeInTheDocument();

    // Lote e célula não releram nada; o pedido só refez o resumo de alertas, filtrado no servidor.
    expect(fetchMesAlerts).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), { resolved: false, search: '147002' });
    expect(reads()).toEqual(before.map((count, index) => (index === 4 ? count + 1 : count)));
    // Célula + pedido: o resumo não cruza origem e pedido, então o total de reposições fica indisponível.
    expect(within(metrics).getByText('Célula com lote ou pedido: total não disponível')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Limpar filtros/ }));
    expect(await within(metrics).findByText('25%')).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: /Pedidos do lote/ })).not.toBeInTheDocument();

    // Período maior relê a produção do intervalo, mantendo os números atuais até a resposta chegar.
    fireEvent.change(screen.getByLabelText('Período'), { target: { value: '7d' } });
    await waitFor(() => expect(fetchDashboardProductionEntries).toHaveBeenLastCalledWith(today, 'disabled', expect.objectContaining({ period: expect.objectContaining({ to: today }) })));
    expect(fetchDashboardProductionEntries.mock.lastCall[2].period.from).not.toBe(today);
    expect(await within(metrics).findByText('Meta do período')).toBeInTheDocument();
  });
});
