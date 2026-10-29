import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mocks = vi.hoisted(() => ({ colors: vi.fn(), pdf: vi.fn(), user: { id: 'user-a', permission_version: 1 }, sector: { id: 'sector-a', name: 'LSM' } }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: mocks.sector }) }));
vi.mock('@/lib/lotIntegrityReportData', () => ({ fetchLotIntegrityReportColors: mocks.colors }));
vi.mock('@/lib/exportLotIntegrity', () => ({ exportLotIntegrityPdf: mocks.pdf }));
vi.mock('@/lib/lotTrackingService', () => ({
  calculateLotBalance: lot => lot.balance,
  findTrackingBatch: async () => 'batch-a',
  fetchLotTrackingPage: async () => ({ general_lots: [{ batch_id: 'batch-a', general_lot_code: '15955' }], totalBatches: 1 }),
  fetchGeneralLotTracking: async () => ({ general_lots: [{ batch_id: 'batch-a', general_lot_code: '15955', total_pieces: 30, client_lots: [
    { lot_id: 'lot-a', lot_code: '146702', customer_name: 'Ana', total_pieces: 10, progress_percent: 50, balance: 90, stages: [{ stage_code: 'cut', progress_percent: 100 }] },
    { lot_id: 'lot-b', lot_code: '146714', customer_name: 'Bruno', total_pieces: 20, progress_percent: 100, balance: 50, stages: [{ stage_code: 'edge', progress_percent: 100 }] },
  ] }] }),
}));
vi.mock('@/components/lot-tracking/LotTrackingCards', () => ({ GeneralLotSummaryCard: () => null, ProductionRouteFlow: () => null,
  ClientLotHierarchy: ({ clientLots }) => <div>{clientLots.map(lot => <span key={lot.lot_id}>{lot.lot_code}</span>)}</div>,
}));
import LotIntegrity from './LotIntegrity';

let queryClient;
let mounted;
const app = () => <QueryClientProvider client={queryClient}><MemoryRouter><LotIntegrity /></MemoryRouter></QueryClientProvider>;
async function setup() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mounted = render(app());
  await screen.findByText('146702');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Baixar relatório PDF' })).toBeEnabled());
}
beforeEach(() => {
  mocks.user = { id: 'user-a', permission_version: 1 };
  mocks.sector = { id: 'sector-a', name: 'LSM' };
  mocks.colors.mockReset().mockResolvedValue({ 'lot-a': [{ color: 'Branco', material: 'MDF Branco', quantity: 10 }] });
  mocks.pdf.mockReset().mockResolvedValue({ records: 1 });
});
afterEach(() => { cleanup(); queryClient?.clear(); });

describe('PDF da integridade com os pedidos filtrados', () => {
  it('não busca cores ao abrir a página; busca e exporta somente os pedidos do filtro combinado', async () => {
    await setup();
    expect(mocks.colors).not.toHaveBeenCalled();
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText('Ex: Alexandre, 143345...'), 'Ana');
    const selects = screen.getAllByRole('combobox');
    await user.selectOptions(selects[0], 'started');
    await user.selectOptions(selects[1], 'cut');
    await user.selectOptions(selects[2], 'balanced');
    await user.click(screen.getByRole('button', { name: 'Baixar relatório PDF' }));
    await waitFor(() => expect(mocks.pdf).toHaveBeenCalledOnce());
    const fetched = mocks.colors.mock.calls[0][0];
    expect(fetched.batchId).toBe('batch-a');
    expect(fetched.clientLots.map(lot => lot.lot_id)).toEqual(['lot-a']);
    expect(fetched.signal).toBeInstanceOf(AbortSignal);
    const [report, guard] = mocks.pdf.mock.calls[0];
    expect(report.clientLots.map(lot => lot.lot_id)).toEqual(['lot-a']);
    expect(report).toMatchObject({ sector: mocks.sector, filters: { clientLotSearch: 'Ana', filterStatus: 'started', filterCell: 'cut', filterBalance: 'balanced' }, colorsByLot: { 'lot-a': [{ color: 'Branco', quantity: 10 }] } });
    expect(report.dataUpdatedAt).toBeGreaterThan(0);
    expect(guard.assertCurrent).toEqual(expect.any(Function));
  });

  it('desabilita o relatório se nenhum pedido atende aos filtros', async () => {
    await setup();
    await userEvent.type(screen.getByPlaceholderText('Ex: Alexandre, 143345...'), 'Ausente');
    expect(screen.getByRole('button', { name: 'Baixar relatório PDF' })).toBeDisabled();
    expect(mocks.colors).not.toHaveBeenCalled();
  });

  it('exibe falha de leitura e permite tentar novamente sem baixar PDF incompleto', async () => {
    mocks.colors.mockRejectedValueOnce(new Error('Falha ao carregar as cores.'));
    await setup();
    await userEvent.click(screen.getByRole('button', { name: 'Baixar relatório PDF' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Falha ao carregar as cores.');
    expect(mocks.pdf).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Baixar relatório PDF' }));
    await waitFor(() => expect(mocks.pdf).toHaveBeenCalledOnce());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each(['filtros', 'setor', 'usuário', 'permissões', 'desmontagem'])('cancela um PDF pendente após mudança de %s', async change => {
    let resolveColors;
    mocks.colors.mockImplementationOnce(() => new Promise(resolve => { resolveColors = resolve; }));
    await setup();
    await userEvent.click(screen.getByRole('button', { name: 'Baixar relatório PDF' }));
    await waitFor(() => expect(mocks.colors).toHaveBeenCalledOnce());
    const { signal } = mocks.colors.mock.calls[0][0];
    expect(screen.getByRole('button', { name: 'Gerando relatório...' })).toBeDisabled();
    if (change === 'filtros') await userEvent.type(screen.getByPlaceholderText('Ex: Alexandre, 143345...'), 'Ana');
    else if (change === 'desmontagem') mounted.unmount();
    else {
      if (change === 'setor') mocks.sector = { id: 'sector-b', name: 'Outro' };
      if (change === 'usuário') mocks.user = { ...mocks.user, id: 'user-b' };
      if (change === 'permissões') mocks.user = { ...mocks.user, permission_version: 2 };
      mounted.rerender(app());
    }
    expect(signal.aborted).toBe(true);
    await act(async () => resolveColors({ 'lot-a': [{ color: 'Branco', quantity: 10 }] }));
    expect(mocks.pdf).not.toHaveBeenCalled();
  });
});
