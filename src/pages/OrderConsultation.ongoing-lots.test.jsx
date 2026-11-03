import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { decorateConsultationPieces } from '@/lib/orderConsultationModel.mjs';
import OrderConsultation from './OrderConsultation';

const mocks = vi.hoisted(() => ({ workspace: { context: null }, ongoing: vi.fn(), search: vi.fn(), load: vi.fn() }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => mocks.workspace }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'consultation-test-actor', active: true, permission_version: 1 } }) }));
vi.mock('@/lib/orderConsultationService', () => ({ listOngoingConsultationLots: mocks.ongoing, searchOrderConsultation: mocks.search, loadOrderConsultation: mocks.load }));
vi.mock('@/lib/exportOrderConsultation', () => ({ exportOrderConsultationPdf: vi.fn() }));
vi.mock('@/lib/exportPieceLabels', () => ({ exportPieceLabels: vi.fn() }));
vi.mock('@/components/consultation/ExternalPackagingPanel', async () => {
  const { useEffect } = await import('react');
  return { default: function PackagingStatus({ batchId, sectorId, onDataLoaded }) {
    useEffect(() => { onDataLoaded({ batch_id: batchId, sector_id: sectorId, selection: null }); }, [batchId, sectorId, onDataLoaded]);
    return null;
  } };
});
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sectorId = id(900);
const card = (n, extra = {}) => ({ kind: 'general_lot', id: id(n), code: '001234', label: 'Lote', context: `arquivo-${n}.csv`, created_at: '2026-10-17T10:00:00Z', ...extra });
const page = (options = [card(1)], extra = {}) => ({ sector_id: mocks.workspace.context?.id, sector_generation: mocks.workspace.context?.generation, options, has_more: false, next_after: null, ...extra });
const findLot = async context => (await screen.findByText(context, { selector: '.block1-lot-client' })).closest('button');
const snapshot = target => ({ found: true, sector_id: sectorId, as_of: '2026-10-17T10:00:00Z', target: { ...target, code: '001234' }, rows: decorateConsultationPieces([
  { id: id(100), traceability_code: '00000001', piece_name: 'Frente Sorrento', quantity: 1, length: 500, width: 300, is_active: true, route_steps: ['cut'], completed_steps: [] },
  { id: id(101), traceability_code: '00000002', piece_name: 'Peça comum', quantity: 1, length: 500, width: 300, is_active: true, route_steps: ['cut'], completed_steps: [] },
]) });
function renderPage(entry = '/consulta-pedidos') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = () => <QueryClientProvider client={client}><MemoryRouter initialEntries={[entry]}><OrderConsultation /></MemoryRouter></QueryClientProvider>;
  const result = render(tree());
  return { ...result, client, rerenderPage: () => result.rerender(tree()) };
}
beforeEach(() => {
  mocks.workspace.context = { id: sectorId, generation: 1, name: 'LSM' };
  mocks.ongoing.mockReset().mockImplementation(() => Promise.resolve(page()));
  mocks.search.mockReset().mockResolvedValue({ sector_id: sectorId, options: [], has_more: false });
  mocks.load.mockReset().mockImplementation(target => Promise.resolve(snapshot(target)));
});

describe('ongoing lot quick access', () => {
  it('keeps the paginated catalog visible while a direct detail read is pending and refreshes metadata independently', async () => {
    let finish;
    mocks.load.mockImplementation(target => new Promise(resolve => { finish = () => resolve(snapshot(target)); }));
    const { client } = renderPage(`/consulta-pedidos?kind=general_lot&id=${id(1)}`);
    await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.ongoing).toHaveBeenCalledTimes(1));
    expect(await findLot('arquivo-1.csv')).toBeVisible();
    await act(async () => finish());
    await screen.findByRole('heading', { name: 'Lote geral / carga 001234' });
    expect(screen.getByRole('region', { name: 'Lotes em andamento' })).toBeVisible();
    await act(async () => client.invalidateQueries({ queryKey: ['order-consultation-ongoing-lots'] }));
    expect(mocks.ongoing).toHaveBeenCalledTimes(2);
    expect(mocks.load).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Mostrar outros lotes' })).not.toBeInTheDocument();
  });
  it('runs an assistant search once, preserves leading zeros and applies its filters after selecting the canonical UUID', async () => {
    mocks.search.mockResolvedValue({ sector_id: sectorId, options: [card(1)], has_more: false });
    const user = userEvent.setup();
    renderPage('/consulta-pedidos?searchMode=lot&searchText=001234&category=sorrento&pieceSearch=500x300');
    const result = await screen.findByRole('button', { name: /Lote 001234 arquivo-1.csv/ });
    expect(mocks.search).toHaveBeenCalledTimes(1);
    expect(mocks.search).toHaveBeenCalledWith(expect.objectContaining({ mode: 'lot', text: '001234', origin: 'navigation' }), sectorId, expect.anything());
    expect(mocks.ongoing).toHaveBeenCalledTimes(1);
    await user.click(result);
    await screen.findByRole('heading', { name: 'Lote geral / carga 001234' });
    expect(screen.getByLabelText('Buscar peças por descrição ou medidas')).toHaveValue('500x300');
    expect(screen.getByText('00000001')).toBeVisible();
    expect(screen.queryByText('00000002')).not.toBeInTheDocument();
    expect(mocks.load).toHaveBeenCalledTimes(1);
    expect(mocks.search).toHaveBeenCalledTimes(1);
  });
  it('loads metadata automatically and opens the selected duplicate-code batch by UUID only on click', async () => {
    mocks.ongoing.mockResolvedValue(page([card(1), card(2)]));
    const user = userEvent.setup(); renderPage();
    const second = await findLot('arquivo-2.csv');
    expect(screen.getAllByText('001234')).toHaveLength(2);
    expect(screen.getByRole('region', { name: 'Lotes em andamento' })).toHaveTextContent('arquivo-1.csv');
    expect(screen.queryByText('Lote geral / carga')).not.toBeInTheDocument();
    expect(screen.queryByText('Lote do pedido')).not.toBeInTheDocument();
    for (const number of screen.getAllByText('001234')) expect(number).toBeVisible();
    expect(mocks.ongoing).toHaveBeenCalledWith({ after: null }, sectorId, expect.anything());
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.search).not.toHaveBeenCalled();
    await user.click(second);
    expect(await screen.findByRole('heading', { name: 'Lote geral / carga 001234' })).toBeInTheDocument();
    expect(mocks.load).toHaveBeenCalledWith({ kind: 'general_lot', id: id(2) }, sectorId, expect.anything());
    expect(screen.getByRole('region', { name: 'Lotes em andamento' })).toBeVisible();
  });
  it('resets the existing consultation filters when another PCP import is selected', async () => {
    mocks.ongoing.mockResolvedValue(page([card(1), card(2)]));
    const user = userEvent.setup(); renderPage();
    await user.click(await findLot('arquivo-1.csv'));
    await user.click(await screen.findByRole('button', { name: 'Sorrento 1' }));
    await user.selectOptions(screen.getByLabelText('Situação'), 'completed');
    await user.click(screen.getByRole('button', { name: 'Ver lotes em andamento' }));
    await user.click(await findLot('arquivo-2.csv'));
    await screen.findByText('00000002');
    expect(mocks.load).toHaveBeenLastCalledWith({ kind: 'general_lot', id: id(2) }, sectorId, expect.anything());
    expect(screen.getByLabelText('Situação')).toHaveValue('all');
    expect(screen.getByLabelText('Composição')).toHaveValue('original');
    expect(screen.getByRole('region', { name: 'Relação de peças' })).toBeInTheDocument();
  });
  it('paginates metadata forward and backward and refreshes from the first page without loading details', async () => {
    const cursor = { created_at: card(1).created_at, id: id(1), kind: 'general_lot' };
    mocks.ongoing.mockImplementation(({ after }) => Promise.resolve(after ? page([card(13)]) : page([card(1)], { has_more: true, next_after: cursor })));
    const user = userEvent.setup(); renderPage();
    await user.click(await screen.findByRole('button', { name: 'Próximos lotes' }));
    expect(await findLot('arquivo-13.csv')).toBeInTheDocument();
    expect(screen.getByText('Página 2 de lotes em andamento')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Lotes anteriores' }));
    expect(await findLot('arquivo-1.csv')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Próximos lotes' }));
    await findLot('arquivo-13.csv');
    await user.click(screen.getByRole('button', { name: 'Atualizar lotes' }));
    await waitFor(() => expect(mocks.ongoing).toHaveBeenLastCalledWith({ after: null }, sectorId, expect.anything()));
    expect(screen.getByText('Página 1 de lotes em andamento')).toBeInTheDocument();
    expect(mocks.load).not.toHaveBeenCalled();
  });
  it('shows loading, retry and empty states without presenting stale cards as current', async () => {
    let reject;
    mocks.ongoing.mockReturnValue(new Promise((resolve, rejectPromise) => { reject = rejectPromise; }));
    const user = userEvent.setup(); renderPage();
    expect(screen.getByRole('status')).toHaveTextContent('Carregando lotes do setor LSM');
    expect(screen.getByRole('button', { name: 'Atualizar lotes' })).toBeDisabled();
    await act(async () => reject(new Error('Acesso não autorizado.')));
    expect(await screen.findByRole('alert')).toHaveTextContent('Acesso não autorizado.');
    expect(screen.queryByText('001234')).not.toBeInTheDocument();
    mocks.ongoing.mockResolvedValue(page([]));
    await user.click(screen.getByRole('button', { name: 'Tentar carregar lotes novamente' }));
    expect(await screen.findByText('Nenhum lote em andamento disponível neste setor.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(mocks.load).not.toHaveBeenCalled();
  });
  it('discards an old page response and resets the cursor immediately on sector change', async () => {
    const cursor = { created_at: card(1).created_at, id: id(1), kind: 'general_lot' };
    let resolveOld;
    mocks.ongoing.mockImplementation(({ after }, requestedSector) => requestedSector === id(901) ? Promise.resolve(page([card(50, { code: '009999' })]))
      : after ? new Promise(resolve => { resolveOld = resolve; }) : Promise.resolve(page([card(1)], { has_more: true, next_after: cursor })));
    const user = userEvent.setup(); const rendered = renderPage();
    await user.click(await screen.findByRole('button', { name: 'Próximos lotes' }));
    mocks.workspace.context = { id: id(901), generation: 2, name: 'Outro setor' };
    rendered.rerenderPage();
    expect(await screen.findByText('009999')).toBeInTheDocument();
    expect(mocks.ongoing).toHaveBeenLastCalledWith({ after: null }, id(901), expect.anything());
    await act(async () => resolveOld({ sector_id: sectorId, sector_generation: 1, options: [card(13)], has_more: false }));
    expect(screen.queryByText('arquivo-13.csv')).not.toBeInTheDocument();
    expect(screen.queryByText('001234')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lotes anteriores' })).not.toBeInTheDocument();
    expect(mocks.load).not.toHaveBeenCalled();
  });
  it('requires a sector and keeps direct detail links independent of catalog availability', async () => {
    mocks.workspace.context = null;
    const rendered = renderPage();
    expect(mocks.ongoing).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Atualizar lotes' })).toBeDisabled();
    rendered.unmount();
    mocks.workspace.context = { id: sectorId, generation: 1, name: 'LSM' };
    renderPage(`/consulta-pedidos?kind=general_lot&id=${id(1)}`);
    await screen.findByRole('heading', { name: 'Lote geral / carga 001234' });
    expect(mocks.ongoing).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Lote 001234 · em visualização' })).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.load).toHaveBeenCalledTimes(1);
  });
  it('switches lots with one shortcut click, clears filters and highlights only the current UUID', async () => {
    mocks.ongoing.mockResolvedValue(page([card(1), card(2, { code: '009999' })]));
    mocks.load.mockImplementation(target => { const result = snapshot(target); result.target.code = target.id === id(2) ? '009999' : '001234'; return Promise.resolve(result); });
    const user = userEvent.setup(); renderPage(`/consulta-pedidos?kind=general_lot&id=${id(1)}`);
    const selected = await screen.findByRole('button', { name: 'Lote 001234 · em visualização' });
    expect(selected).toHaveClass('bg-blue-50');
    await user.click(selected);
    expect(mocks.load).toHaveBeenCalledTimes(1);
    await screen.findByRole('button', { name: 'Lote 009999', exact: true });
    await user.selectOptions(screen.getByLabelText('Situação'), 'completed');
    await user.click(screen.getByRole('button', { name: 'Lote 009999', exact: true }));
    await waitFor(() => expect(mocks.load).toHaveBeenLastCalledWith({ kind: 'general_lot', id: id(2) }, sectorId, expect.anything()));
    expect(screen.getByRole('button', { name: 'Lote 009999 · em visualização' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Lote 001234', exact: true })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByLabelText('Situação')).toHaveValue('all');
    expect(mocks.ongoing).toHaveBeenCalledTimes(1);
  });
  it('keeps an older selected lot in the strip and details available when shortcut metadata fails', async () => {
    mocks.ongoing.mockRejectedValue(new Error('Falha nos atalhos'));
    renderPage(`/consulta-pedidos?kind=general_lot&id=${id(80)}`);
    expect(await screen.findByRole('heading', { name: 'Lote geral / carga 001234' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Lote 001234 · em visualização' })).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Tentar carregar lotes novamente' })).toBeVisible();
    expect(mocks.load).toHaveBeenCalledTimes(1);
  });
  it('keeps manual historical search available and restores cards from search results', async () => {
    const user = userEvent.setup(); renderPage();
    await findLot('arquivo-1.csv');
    await user.type(screen.getByLabelText('Número ou código'), '000099');
    await user.click(screen.getByRole('button', { name: 'Consultar', exact: true }));
    expect(await screen.findByRole('region', { name: 'Resultados da busca' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Lotes em andamento' })).toBeVisible();
    expect(mocks.search).toHaveBeenCalledWith(expect.objectContaining({ mode: 'lot', text: '000099' }), sectorId, expect.anything());
    await user.click(screen.getByRole('button', { name: 'Ver lotes em andamento' }));
    expect(await findLot('arquivo-1.csv')).toBeInTheDocument();
    expect(screen.getByLabelText('Número ou código')).toHaveValue('');
    expect(mocks.load).not.toHaveBeenCalled();
  });
});

