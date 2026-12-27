import { beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const mocks = vi.hoisted(() => ({ from: vi.fn(), load: vi.fn(), warning: vi.fn(), error: vi.fn(),
  user: null, context: null, canEdit: true, batches: [], dialog: vi.fn(), download: vi.fn(), resume: vi.fn() }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('@/hooks/usePageAccess', () => ({ usePageAccess: () => ({ canEdit: mocks.canEdit }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: mocks.context }) }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: mocks.from,
  storage: { from: () => ({ download: mocks.download }) },
  channel: () => { const channel = { on: () => channel, subscribe: () => channel }; return channel; }, removeChannel: vi.fn() } }));
vi.mock('@/lib/pcpBatchDeletionService', () => ({ deletePcpImportBatch: vi.fn(), refreshAfterPcpBatchDeletion: vi.fn(),
  getPendingPcpCleanupBatchIds: () => [], resumePcpBatchCleanup: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: mocks.error, warning: mocks.warning } }));
vi.mock('@/lib/pcpV3Service', () => ({ getPcpV3Context: async () => ({ enabled: false }) }));
vi.mock('@/lib/pcpImageHistory', () => ({ loadPcpImageHistory: mocks.load }));
vi.mock('@/components/promob/PcpPlanningTab', () => ({ default: () => null }));
vi.mock('@/components/promob/PcpImportTab', () => ({ default: () => null }));
vi.mock('@/components/pcp/AdminBatchCompletionControl', () => ({ default: () => null }));
vi.mock('@/lib/pcpImportResume', () => ({ loadPcpImportForResume: mocks.resume, PCP_RESUMABLE_STATUSES: new Set(['pending', 'parsed', 'error']) }));
vi.mock('@/components/promob/PcpHistoryImageStatus', () => ({ default: ({ summary }) => <span>Imagens faltantes: {summary?.missing_images ?? 'a confirmar'}</span> }));
vi.mock('@/components/promob/PcpRevisionLog', () => ({ default: () => null }));
vi.mock('@/components/promob/ApiConfigTab', () => ({ default: () => null }));
vi.mock('@/components/promob/PcpHistoryImageUploadDialog', () => ({ default: props => {
  mocks.dialog(props);
  return <div role="dialog" aria-label="Adicionar imagens ao lote existente"><span>Imagens de {props.batch.id}</span><button onClick={props.onClose}>Fechar imagens</button></div>;
} }));
import PromobIntegration from './PromobIntegration';
import { notifyPcpImagesSaved } from '@/lib/pcpImageHistoryQuery';

const batch = { id: 'batch-a', file_name: 'LOTE-15924.csv', general_lot_code: '15924', status: 'processed', total_parts: 100,
  created_at: '2026-10-18T06:00:00Z', file_size: 100 };
const mount = (route = '/pcp?tab=history', historyOnly = false) => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
  const element = () => <QueryClientProvider client={client}><MemoryRouter initialEntries={[route]}><PromobIntegration historyOnly={historyOnly} /></MemoryRouter></QueryClientProvider>;
  const view = render(element());
  return { client, ...view, rerenderPage: () => view.rerender(element()) };
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.user = { id: 'account-a', active: true, role: 'admin', permission_version: 3 };
  mocks.context = { id: 'sector-a', generation: 4, accountId: 'account-a' };
  mocks.canEdit = true;
  mocks.batches = [batch];
  mocks.load.mockResolvedValue([{ batch_id: batch.id, missing_images: 8, covered_pieces: 92 }]);
  mocks.from.mockImplementation(table => {
    if (table !== 'promob_import_batches') throw new Error(`Unexpected table: ${table}`);
    const query = { select: () => query, order: () => query, range: () => query, eq: () => query, or: () => query,
      then: resolve => resolve({ data: mocks.batches, count: mocks.batches.length, error: null }) };
    return query;
  });
});

it.each([['/pcp', false], ['/pcp?tab=history', false], ['/pcp/historico', true]])('mantém as seções e permite ida e volta entre importação e histórico em %s', async (route, historyOnly) => {
  const { client, unmount } = mount(route, historyOnly);
  const nav = within(screen.getByRole('navigation', { name: 'Seções do PCP' }));
  const importer = nav.getByRole('button', { name: /Importar arquivos/ });
  const history = nav.getByRole('button', { name: /Histórico/ });
  // O administrador também vê a conferência dos desenhos (somente leitura).
  expect(nav.getAllByRole('button').map(button => button.querySelector('strong')?.textContent)).toEqual(['Importar arquivos', 'Histórico', 'Conferir desenhos']);
  if (route !== '/pcp') {
    expect(history).toHaveAttribute('aria-current', 'page');
    fireEvent.click(importer);
  }
  expect(screen.getByRole('heading', { name: 'PCP / Retaguarda', exact: true })).toBeInTheDocument();
  expect(importer).toHaveAttribute('aria-current', 'page');
  fireEvent.click(history);
  expect(await screen.findByRole('heading', { name: 'Histórico de importações', exact: true })).toBeInTheDocument();
  expect(history).toHaveAttribute('aria-current', 'page');
  expect(importer).not.toHaveAttribute('aria-current');
  fireEvent.click(importer);
  expect(screen.getByRole('heading', { name: 'PCP / Retaguarda', exact: true })).toBeInTheDocument();
  expect(importer).toHaveAttribute('aria-current', 'page');
  expect(mocks.download).not.toHaveBeenCalled();
  expect(mocks.resume).not.toHaveBeenCalled();
  unmount(); client.clear();
});

it.each([['/pcp?tab=import', false], ['/pcp?tab=history', false], ['/pcp/historico', true]])('leitor conserva somente Histórico em %s', async (route, historyOnly) => {
  mocks.canEdit = false;
  mocks.user = { ...mocks.user, role: 'viewer' };
  const { client, unmount } = mount(route, historyOnly);
  const nav = within(screen.getByRole('navigation', { name: 'Seções do PCP' }));
  expect(nav.getAllByRole('button')).toHaveLength(1);
  expect(nav.getByRole('button', { name: /Histórico/ })).toHaveAttribute('aria-current', 'page');
  expect(screen.queryByRole('button', { name: /Importar arquivos/ })).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Histórico de importações', exact: true })).toBeInTheDocument();
  expect(mocks.download).not.toHaveBeenCalled();
  expect(mocks.resume).not.toHaveBeenCalled();
  unmount(); client.clear();
});

it('o botão Atualizar histórico refaz a cobertura real mesmo quando o batch permanece igual e o cache está fresco', async () => {
  const { client, unmount } = mount();
  expect(await screen.findByText('Imagens faltantes: 8')).toBeInTheDocument();
  const before = mocks.from.mock.calls.length;
  mocks.load.mockResolvedValue([{ batch_id: batch.id, missing_images: 5, covered_pieces: 95 }]);
  fireEvent.click(screen.getByRole('button', { name: 'Atualizar histórico' }));
  expect(await screen.findByText('Imagens faltantes: 5')).toBeInTheDocument();
  expect(mocks.load).toHaveBeenCalledTimes(2);
  expect(mocks.from.mock.calls.length).toBe(before + 1);
  unmount(); client.clear();
});

it('upload confirmado atualiza a cobertura exibida, sem alegar que os arquivos restantes foram recebidos', async () => {
  const { client, unmount } = mount();
  expect(await screen.findByText('Imagens faltantes: 8')).toBeInTheDocument();
  mocks.load.mockResolvedValue([{ batch_id: batch.id, missing_images: 2, covered_pieces: 98 }]);
  await act(() => notifyPcpImagesSaved({ accountId: 'account-a', sectorId: 'sector-a', generation: 4, batchId: batch.id }, client));
  await waitFor(() => expect(screen.getByText('Imagens faltantes: 2')).toBeInTheDocument());
  expect(mocks.load).toHaveBeenCalledTimes(2);
  unmount(); client.clear();
});

it('abre as imagens do lote selecionado dentro do Histórico sem baixar ou reimportar o CSV', async () => {
  const { client, unmount } = mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Carregar imagens do lote 15924' }));
  expect(await screen.findByRole('dialog', { name: 'Adicionar imagens ao lote existente' })).toBeInTheDocument();
  expect(screen.getByText('Imagens de batch-a')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Histórico de importações' })).toBeInTheDocument();
  expect(mocks.dialog.mock.lastCall[0].batch).toMatchObject(batch);
  expect(mocks.download).not.toHaveBeenCalled();
  expect(mocks.resume).not.toHaveBeenCalled();
  // Além das importações, o Histórico só lê quantos pedidos já têm carga vinculada.
  expect(mocks.from.mock.calls.every(([table]) => ['promob_import_batches', 'pcp_order_load_assignments'].includes(table))).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Fechar imagens' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  unmount(); client.clear();
});

it.each(['processed', 'completed', 'imported'])('permite complementar imagens de um lote %s', async status => {
  mocks.batches = [{ ...batch, status }];
  const { client, unmount } = mount();
  expect(await screen.findByRole('button', { name: 'Carregar imagens do lote 15924' })).toBeEnabled();
  unmount(); client.clear();
});

it.each(['pending', 'parsed', 'error', 'duplicated', 'cancelled'])('não usa o envio de imagens para retomar um lote %s', async status => {
  mocks.batches = [{ ...batch, status }];
  const { client, unmount } = mount();
  expect(await screen.findByText('LOTE-15924.csv')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Carregar imagens do lote 15924' })).not.toBeInTheDocument();
  unmount(); client.clear();
});

it('não oferece envio quando a cobertura está completa', async () => {
  mocks.load.mockResolvedValue([{ batch_id: batch.id, referenced_images: 100, saved_images: 100, missing_images: 0 }]);
  const { client, unmount } = mount();
  expect(await screen.findByText('Imagens faltantes: 0')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Carregar imagens do lote 15924' })).not.toBeInTheDocument();
  unmount(); client.clear();
});

it('a falha da consulta de cobertura não impede adicionar imagens ao lote existente', async () => {
  mocks.load.mockRejectedValue(new Error('Consulta indisponível'));
  const { client, unmount } = mount();
  expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível consultar as imagens');
  expect(screen.getByRole('button', { name: 'Carregar imagens do lote 15924' })).toBeEnabled();
  unmount(); client.clear();
});

it.each(['permission', 'inactive', 'other-account', 'empty'])('não oferece envio sem contexto autorizado: %s', async kind => {
  if (kind === 'permission') mocks.canEdit = false;
  if (kind === 'inactive') mocks.user = { ...mocks.user, active: false };
  if (kind === 'other-account') mocks.context = { ...mocks.context, accountId: 'account-b' };
  if (kind === 'empty') mocks.batches = [{ ...batch, total_parts: 0 }];
  const { client, unmount } = mount();
  expect(await screen.findByText('LOTE-15924.csv')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Carregar imagens do lote 15924' })).not.toBeInTheDocument();
  unmount(); client.clear();
});

it.each(['sector', 'generation', 'account', 'permission'])('fecha o lote capturado quando muda %s', async kind => {
  const { client, unmount, rerenderPage } = mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Carregar imagens do lote 15924' }));
  expect(await screen.findByRole('dialog')).toBeInTheDocument();
  if (kind === 'sector') mocks.context = { ...mocks.context, id: 'sector-b', generation: 5 };
  if (kind === 'generation') mocks.context = { ...mocks.context, generation: 5 };
  if (kind === 'account') mocks.user = { ...mocks.user, id: 'account-b' };
  if (kind === 'permission') mocks.user = { ...mocks.user, permission_version: 4 };
  rerenderPage();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  unmount(); client.clear();
});

it('uma resposta tardia do setor anterior não oferece suas imagens no novo setor', async () => {
  let resolveOld;
  const oldResponse = new Promise(resolve => { resolveOld = resolve; });
  const newBatch = { ...batch, id: 'batch-b', general_lot_code: '16000', file_name: 'LOTE-16000.csv' };
  let requests = 0;
  mocks.from.mockImplementation(table => {
    expect(table).toBe('promob_import_batches');
    const response = requests++ === 0 ? oldResponse : Promise.resolve({ data: [newBatch], count: 1, error: null });
    const query = { select: () => query, order: () => query, range: () => query, eq: () => query, or: () => query,
      then: (...args) => response.then(...args) };
    return query;
  });
  const { client, unmount, rerenderPage } = mount();
  await waitFor(() => expect(mocks.from).toHaveBeenCalledTimes(1));
  mocks.context = { ...mocks.context, id: 'sector-b', generation: 5 };
  rerenderPage();
  expect(await screen.findByRole('button', { name: 'Carregar imagens do lote 16000' })).toBeEnabled();
  await act(() => { resolveOld({ data: [batch], count: 1, error: null }); return oldResponse; });
  expect(screen.queryByText('LOTE-15924.csv')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Carregar imagens do lote 15924' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Carregar imagens do lote 16000' }));
  expect(await screen.findByText('Imagens de batch-b')).toBeInTheDocument();
  unmount(); client.clear();
});

it.each(['cancelled', 'removed'])('fecha o modal quando a atualização confirma que o lote foi %s', async status => {
  const { client, unmount } = mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Carregar imagens do lote 15924' }));
  expect(await screen.findByRole('dialog')).toBeInTheDocument();
  mocks.batches = status === 'removed' ? [] : [{ ...batch, status }];
  fireEvent.click(screen.getByRole('button', { name: 'Atualizar histórico' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(screen.queryByRole('button', { name: 'Carregar imagens do lote 15924' })).not.toBeInTheDocument();
  unmount(); client.clear();
});

it('oculta os lotes antigos imediatamente e não consulta seus IDs sob o novo setor', async () => {
  let resolveNew;
  const newResponse = new Promise(resolve => { resolveNew = resolve; });
  const newBatch = { ...batch, id: 'batch-b', general_lot_code: '16000', file_name: 'LOTE-16000.csv' };
  let requests = 0;
  mocks.from.mockImplementation(() => {
    const response = requests++ === 0 ? Promise.resolve({ data: [batch], count: 1, error: null }) : newResponse;
    const query = { select: () => query, order: () => query, range: () => query, eq: () => query, or: () => query,
      then: (...args) => response.then(...args) };
    return query;
  });
  mocks.load.mockImplementation(async ids => ids.map(batch_id => ({ batch_id, missing_images: 8, saved_images: 92 })));
  const { client, unmount, rerenderPage } = mount();
  expect(await screen.findByText('Imagens faltantes: 8')).toBeInTheDocument();
  mocks.context = { ...mocks.context, id: 'sector-b', generation: 5 };
  rerenderPage();
  expect(screen.queryByText('LOTE-15924.csv')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Carregar imagens do lote 15924' })).not.toBeInTheDocument();
  expect(mocks.load).toHaveBeenCalledTimes(1);
  await act(() => { resolveNew({ data: [newBatch], count: 1, error: null }); return newResponse; });
  expect(await screen.findByRole('button', { name: 'Carregar imagens do lote 16000' })).toBeEnabled();
  await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(2));
  expect(mocks.load.mock.calls[1][0]).toEqual(['batch-b']);
  unmount(); client.clear();
});
