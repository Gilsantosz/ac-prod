import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { decorateConsultationPieces } from '@/lib/orderConsultationModel.mjs';
import { summarizeLotLoads } from '@/lib/consultationLotLoads.mjs';
import OrderConsultation from './OrderConsultation';

const mocks = vi.hoisted(() => ({ workspace: { context: null }, ongoing: vi.fn(), search: vi.fn(), load: vi.fn(), progress: vi.fn(), loads: vi.fn() }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => mocks.workspace }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'consultation-test-actor', active: true, permission_version: 1 } }) }));
vi.mock('@/lib/orderConsultationService', () => ({ listOngoingConsultationLots: mocks.ongoing, searchOrderConsultation: mocks.search,
  loadOrderConsultation: mocks.load, loadConsultationLotProgress: mocks.progress, loadConsultationLotLoads: mocks.loads }));
vi.mock('@/lib/exportOrderConsultation', () => ({ exportOrderConsultationPdf: vi.fn() }));
vi.mock('@/lib/exportPieceLabels', () => ({ exportPieceLabels: vi.fn() }));
vi.mock('@/components/consultation/ExternalPackagingPanel', () => ({ default: () => null }));

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sectorId = id(900);
const card = (n, code) => ({ kind: 'general_lot', id: id(n), code, label: 'Lote', context: `plano_${code}.csv`, created_at: '2026-11-16T10:00:00Z' });
const page = options => ({ sector_id: sectorId, sector_generation: 1, options, has_more: false, next_after: null });
const loadRow = (batch, code, extra = {}) => ({ batch_id: id(batch), load_code: code, order_count: 1, completed_orders: 1,
  piece_count: 104, pending_pieces: 0, closed: true, ...extra });
const loads = () => summarizeLotLoads([
  loadRow(1, '424727', { order_count: 8, completed_orders: 8, piece_count: 604 }),
  loadRow(1, '424726', { completed_orders: 0, piece_count: 136, pending_pieces: 4, closed: false }),
], [id(1), id(2)]);
const snapshot = target => ({ found: true, sector_id: sectorId, as_of: '2026-11-28T10:00:00Z',
  target: { ...target, code: target.id, load_orders: ['P-1'] },
  rows: decorateConsultationPieces([{ id: id(100), traceability_code: '00000001', piece_name: 'Lateral', quantity: 1, length: 500, width: 300,
    is_active: true, route_steps: ['cut'], completed_steps: ['cut'], order_number: 'P-1' }]) });

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/consulta-pedidos']}><OrderConsultation /></MemoryRouter></QueryClientProvider>);
  return client;
}
beforeEach(() => {
  mocks.workspace.context = { id: sectorId, generation: 1, name: 'LSM' };
  mocks.ongoing.mockReset().mockResolvedValue(page([card(1, '16042'), card(2, '16065')]));
  mocks.search.mockReset().mockResolvedValue({ sector_id: sectorId, options: [], has_more: false });
  mocks.load.mockReset().mockImplementation(target => Promise.resolve(snapshot(target)));
  mocks.progress.mockReset().mockResolvedValue({});
  mocks.loads.mockReset().mockImplementation(() => Promise.resolve(loads()));
});

describe('cargas fechadas nos cards de lotes', () => {
  it('reads the loads of the visible lots once and shows the line only on lots with a load workbook', async () => {
    renderPage();
    const row = await screen.findByRole('button', { name: 'Cargas do lote 16042: 1 de 2 cargas fechadas. Ver cargas' });
    expect(row).toHaveTextContent('1/2 cargas fechadas');
    expect(mocks.loads).toHaveBeenCalledTimes(1);
    expect(mocks.loads).toHaveBeenCalledWith([id(1), id(2)], sectorId, expect.anything());
    expect(screen.queryByRole('button', { name: /Cargas do lote 16065/ })).not.toBeInTheDocument();
    expect(mocks.load).not.toHaveBeenCalled();
  });

  it('opens the consolidated load consultation from the loads panel', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: /Cargas do lote 16042/ }));
    await user.click(within(screen.getByRole('tabpanel', { name: 'Cargas fechadas' })).getByRole('button', { name: /Abrir carga 424727/ }));
    await waitFor(() => expect(mocks.load).toHaveBeenCalledWith({ kind: 'load', id: '424727' }, sectorId, expect.anything()));
    expect(screen.queryByRole('tablist', { name: 'Situação das cargas' })).not.toBeInTheDocument();
  });

  it('keeps the lot cards usable when the loads read fails and reloads them with Atualizar lotes', async () => {
    const user = userEvent.setup();
    mocks.loads.mockRejectedValueOnce(new Error('A consulta paginada ainda não está disponível neste ambiente.'));
    renderPage();
    expect(await screen.findByRole('button', { name: /Lote 16042/ })).toBeVisible();
    await waitFor(() => expect(mocks.loads).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: /Cargas do lote/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Atualizar lotes' }));
    expect(await screen.findByRole('button', { name: /Cargas do lote 16042/ })).toBeVisible();
    expect(mocks.loads).toHaveBeenCalledTimes(2);
  });
});
