import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mocks = vi.hoisted(() => ({ colors: vi.fn(), loads: vi.fn(), pdf: vi.fn(), prepare: vi.fn(), user: { id: 'user-a', permission_version: 1 }, sector: { id: 'sector-a', name: 'LSM' } }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: mocks.sector }) }));
vi.mock('@/lib/lotIntegrityReportData', () => ({ fetchLotIntegrityReportColors: mocks.colors, fetchLotIntegrityReportLoads: mocks.loads }));
vi.mock('@/lib/exportLotIntegrity', () => ({ exportLotIntegrityPdf: mocks.pdf, prepareLotIntegrityPdf: mocks.prepare }));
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
  mocks.loads.mockReset().mockResolvedValue({ 'lot-a': '00424601' });
  mocks.pdf.mockReset().mockResolvedValue({ records: 1 });
  mocks.prepare.mockReset().mockResolvedValue({ blob: new Blob(['%PDF-1.3'], { type: 'application/pdf' }), filename: 'integridade-filtrada.pdf', records: 1 });
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:integridade-1'), revokeObjectURL: vi.fn() }));
});
afterEach(() => { cleanup(); queryClient?.clear(); });

describe('PDF da integridade com os pedidos filtrados', () => {
  it('não busca cores ao abrir a página; busca e exporta somente os pedidos do filtro combinado', async () => {
    await setup();
    expect(mocks.colors).not.toHaveBeenCalled();
    expect(mocks.loads).not.toHaveBeenCalled();
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox', { name: 'Buscar cliente ou pedido na integridade' }), 'Ana');
    await user.click(screen.getByRole('button', { name: 'Filtros', exact: true }));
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
    expect(mocks.loads).toHaveBeenCalledWith(fetched);
    const [report, guard] = mocks.pdf.mock.calls[0];
    expect(report.clientLots.map(lot => lot.lot_id)).toEqual(['lot-a']);
    expect(report).toMatchObject({ sector: mocks.sector, filters: { clientLotSearch: 'Ana', filterStatus: 'started', filterCell: 'cut', filterBalance: 'balanced' }, colorsByLot: { 'lot-a': [{ color: 'Branco', quantity: 10 }] } });
    expect(report.loadsByLot).toEqual({ 'lot-a': '00424601' });
    expect(report.dataUpdatedAt).toBeGreaterThan(0);
    expect(guard.assertCurrent).toEqual(expect.any(Function));
  });

  it('botão "Só faltantes em andamento" e "Resumo por etapa" filtram a lista e seguem para o PDF', async () => {
    await setup();
    const user = userEvent.setup();
    const missing = screen.getByRole('button', { name: /Só faltantes em andamento/ });
    expect(missing).toHaveAttribute('aria-pressed', 'false');
    expect(missing.textContent).toContain('1');
    await user.click(missing);
    expect(missing).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('146714')).not.toBeInTheDocument();
    expect(screen.getByText(/1 de 2 pedidos nos filtros · só faltantes em andamento/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Resumo por etapa' }));
    const table = await screen.findByRole('table');
    expect(table.textContent).toContain('146702');
    expect(table.textContent).not.toContain('146714');
    await waitFor(() => expect(table.textContent).toContain('00424601'));
    expect(mocks.loads).toHaveBeenCalledWith(expect.objectContaining({ batchId: 'batch-a' }));

    await user.click(screen.getByRole('button', { name: 'Baixar relatório PDF' }));
    await waitFor(() => expect(mocks.pdf).toHaveBeenCalledOnce());
    const [report] = mocks.pdf.mock.calls[0];
    expect(report.clientLots.map(lot => lot.lot_id)).toEqual(['lot-a']);
    expect(report).toMatchObject({ stageSummary: true, filters: { onlyMissingInProgress: true } });

    await user.click(screen.getByRole('button', { name: 'Abrir o pedido 146702' }));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resumo por etapa' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('desabilita o relatório se nenhum pedido atende aos filtros', async () => {
    await setup();
    await userEvent.type(screen.getByRole('textbox', { name: 'Buscar cliente ou pedido na integridade' }), 'Ausente');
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
    if (change === 'filtros') await userEvent.type(screen.getByRole('textbox', { name: 'Buscar cliente ou pedido na integridade' }), 'Ana');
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

  it('abre a prévia na própria página, sem baixar, e oferece o mesmo arquivo para download opcional', async () => {
    await setup();
    await userEvent.type(screen.getByRole('textbox', { name: 'Buscar cliente ou pedido na integridade' }), 'Ana');
    await userEvent.click(screen.getByRole('button', { name: 'Visualizar PDF' }));
    const preview = await screen.findByTitle('Prévia do PDF de integridade do lote');
    expect(preview).toHaveAttribute('src', 'blob:integridade-1');
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Visualização do relatório de integridade');
    expect(mocks.prepare.mock.calls[0][0].clientLots.map(lot => lot.lot_id)).toEqual(['lot-a']);
    expect(mocks.prepare.mock.calls[0][0].loadsByLot).toEqual({ 'lot-a': '00424601' });
    expect(mocks.pdf).not.toHaveBeenCalled();
    const download = screen.getByRole('link', { name: 'Baixar este PDF' });
    expect(download).toHaveAttribute('href', 'blob:integridade-1');
    expect(download).toHaveAttribute('download', 'integridade-filtrada.pdf');
    await userEvent.click(screen.getByRole('button', { name: 'Fechar visualização' }));
    expect(screen.queryByTitle('Prévia do PDF de integridade do lote')).not.toBeInTheDocument();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:integridade-1');
  });

  it.each(['setor', 'usuário', 'permissões', 'desmontagem'])('fecha a prévia e libera a URL após mudança de %s', async change => {
    await setup();
    await userEvent.click(screen.getByRole('button', { name: 'Visualizar PDF' }));
    await screen.findByTitle('Prévia do PDF de integridade do lote');
    if (change === 'desmontagem') mounted.unmount();
    else {
      if (change === 'setor') mocks.sector = { id: 'sector-b', name: 'Outro' };
      if (change === 'usuário') mocks.user = { ...mocks.user, id: 'user-b' };
      if (change === 'permissões') mocks.user = { ...mocks.user, permission_version: 2 };
      mounted.rerender(app());
    }
    expect(screen.queryByTitle('Prévia do PDF de integridade do lote')).not.toBeInTheDocument();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:integridade-1');
    expect(mocks.pdf).not.toHaveBeenCalled();
  });

  it('não abre uma prévia antiga quando os filtros mudam durante a geração', async () => {
    let finish;
    mocks.prepare.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await setup();
    await userEvent.click(screen.getByRole('button', { name: 'Visualizar PDF' }));
    await waitFor(() => expect(mocks.prepare).toHaveBeenCalledOnce());
    await userEvent.type(screen.getByRole('textbox', { name: 'Buscar cliente ou pedido na integridade' }), 'Ana');
    await act(async () => finish({ blob: new Blob(['%PDF']), filename: 'antigo.pdf' }));
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(mocks.pdf).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('permite tentar novamente se a preparação da prévia falhar', async () => {
    mocks.prepare.mockRejectedValueOnce(new Error('Não foi possível preparar o PDF.'));
    await setup();
    await userEvent.click(screen.getByRole('button', { name: 'Visualizar PDF' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível preparar o PDF.');
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Visualizar PDF' }));
    expect(await screen.findByTitle('Prévia do PDF de integridade do lote')).toBeInTheDocument();
  });
});

