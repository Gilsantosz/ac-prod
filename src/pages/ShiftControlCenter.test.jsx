import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/utils/renderWithProviders';
import ShiftControlCenter from './ShiftControlCenter';
import { fetchDashboardGoalContext, fetchDashboardProductionEntries } from '@/lib/dashboardData';
import { fetchDashboardExternalCompletionMetrics } from '@/lib/dashboardExternalCompletion';
import { fetchShiftCenterSummary } from '@/lib/shiftCenter';
import { fetchMesAlerts } from '@/lib/mesAlertsDashboard';

vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'gestor', role: 'admin', active: true, permissions: {} } }) }));
vi.mock('@/hooks/useSectors', () => ({ useSectors: () => ({ sectors: [{ id: 's1', name: 'LSM', active: true, cells: [{ name: 'Corte' }, { name: 'Borda' }, { name: 'Usinagem' }] }], isLoading: false, accessEnforced: true, isAdmin: false }) }));
vi.mock('@/hooks/useCells', () => ({ useCells: () => ({ activeCells: [] }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: { id: 's1' } }) }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('@/lib/dashboardData', () => ({ fetchDashboardProductionEntries: vi.fn(), fetchDashboardGoalContext: vi.fn() }));
vi.mock('@/lib/dashboardExternalCompletion', () => ({ fetchDashboardExternalCompletionMetrics: vi.fn() }));
vi.mock('@/lib/shiftCenter', async importOriginal => ({ ...await importOriginal(), fetchShiftCenterSummary: vi.fn() }));
vi.mock('@/lib/mesAlertsDashboard', async importOriginal => ({ ...await importOriginal(), fetchMesAlerts: vi.fn() }));

const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const entry = (cell, produced, extra = {}) => ({ id: `${cell}-${produced}`, date: today, shift: '1º Turno', cell, produced, metric_unit: 'pieces', approval_status: 'valid', ...extra });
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
    fetchMesAlerts.mockResolvedValue([
      { signature: 'pending_replacement:a', severity: 'high', _count: 131 },
      { metadata: { type: 'stuck_pieces_group', general_lot_code: '16002', piece_count: 27 }, severity: 'warning', _count: 27 },
    ]);
  });

  it('consolida meta, gargalo, lotes, reposições, alertas e confiabilidade em uma tela', async () => {
    renderWithProviders(<ShiftControlCenter />);
    expect(await screen.findByRole('heading', { name: 'Central do Turno' })).toBeInTheDocument();
    const metrics = screen.getByLabelText('Indicadores do turno');
    expect(await within(metrics).findByText('Borda')).toBeInTheDocument();
    expect(within(metrics).getByText('76,7%')).toBeInTheDocument();
    expect(within(metrics).getByText('1 de 3 células na meta')).toBeInTheDocument();
    expect(within(metrics).getByText('465')).toBeInTheDocument();
    // Cada indicador abre a fonte da informação.
    expect(within(metrics).getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([
      '/', '/?cell=Borda', '/acompanhamento-lotes', '/reposicao?prazo=atrasadas', '/alertas-mes/dashboard', '/qualidade/nao-conformidades']);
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
});
