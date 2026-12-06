import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const mocks = vi.hoisted(() => ({ from: vi.fn(), authenticate: vi.fn(), removeChannel: vi.fn(), deleteBatch: vi.fn(), refresh: vi.fn(), pending: vi.fn(), resume: vi.fn(),
  success: vi.fn(), error: vi.fn(), warning: vi.fn(), user: null, canEdit: true, sector: null, batches: [], ranges: [], pendingByScope: {} }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('@/hooks/usePageAccess', () => ({ usePageAccess: () => ({ canEdit: mocks.canEdit }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: mocks.sector }) }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: mocks.from, auth: { signInWithPassword: mocks.authenticate },
  channel: () => { const channel = { on: () => channel, subscribe: () => channel }; return channel; }, removeChannel: mocks.removeChannel } }));
vi.mock('@/lib/pcpBatchDeletionService', () => ({ deletePcpImportBatch: mocks.deleteBatch, refreshAfterPcpBatchDeletion: mocks.refresh,
  getPendingPcpCleanupBatchIds: mocks.pending, resumePcpBatchCleanup: mocks.resume }));
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error, warning: mocks.warning } }));
vi.mock('@/lib/pcpV3Service', () => ({ getPcpV3Context: async () => ({ enabled: false }) }));
vi.mock('@/lib/pcpImageHistory', () => ({ loadPcpImageHistory: async () => [] }));
vi.mock('@/components/promob/PcpPlanningTab', () => ({ default: () => null }));
vi.mock('@/components/promob/PcpImportTab', () => ({ default: () => null }));
vi.mock('@/components/promob/PcpHistoryImageStatus', () => ({ default: () => null }));
vi.mock('@/components/promob/PcpRevisionLog', () => ({ default: () => null }));
vi.mock('@/components/promob/ApiConfigTab', () => ({ default: () => null }));
import PromobIntegration from './PromobIntegration';

const user = { id: 'synthetic-admin', email: 'synthetic@example.test', role: 'admin', active: true, permission_version: 'one' };
const id = index => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
const batch = index => ({ id: id(index), file_name: `LOTE-${index}.csv`, general_lot_code: String(index), status: 'processed', total_parts: 2701, created_at: '2026-10-17T10:00:00Z', file_size: 100 });
const deleted = { success: true, mode: 'hard_deleted', had_production: false, verified: true, warnings: [], storage: { requested: 0, removed: 0, pending: 0 } };
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}><MemoryRouter initialEntries={['/pcp?tab=history']}><PromobIntegration /></MemoryRouter></QueryClientProvider>);
async function openDelete(index = 1) {
  await userEvent.click(await screen.findByRole('button', { name: `Excluir importação LOTE-${index}.csv` }));
  const dialog = screen.getByRole('dialog');
  await userEvent.type(within(dialog).getByLabelText('Sua Senha de Confirmação'), 'synthetic-password');
  return dialog;
}
beforeEach(() => {
  vi.clearAllMocks(); mocks.user = { ...user }; mocks.canEdit = true; mocks.sector = { id: 'sector-lsm', generation: 4 };
  mocks.batches = [batch(1)]; mocks.ranges = [];
  mocks.pendingByScope = {};
  mocks.pending.mockImplementation(scope => mocks.pendingByScope[`${scope.userId}:${scope.sectorId}`] || []);
  mocks.resume.mockImplementation(async (batchId, scope) => {
    mocks.pendingByScope[`${scope.userId}:${scope.sectorId}`] = [];
    return { ...deleted, batch_id: batchId, idempotent: true };
  });
  mocks.authenticate.mockResolvedValue({ data: { user: { id: user.id } }, error: null });
  mocks.refresh.mockResolvedValue(true);
  mocks.deleteBatch.mockImplementation(async () => { mocks.batches = []; return deleted; });
  mocks.from.mockImplementation(table => {
    if (table !== 'promob_import_batches') throw new Error(`Unexpected table: ${table}`);
    let offset = 0;
    const query = { select: () => query, order: () => query, eq: () => query, or: () => query,
      range: (start, end) => { offset = start; mocks.ranges.push([start, end]); return query; },
      then: resolve => resolve({ data: mocks.batches.slice(offset, offset + 10), count: mocks.batches.length, error: null }) };
    return query;
  });
});

it('mantém os faltantes documentados visíveis separadamente das peças físicas concluídas', async () => {
  mocks.batches = [{ ...batch(1), completed_parts: 2701, documented_missing_parts: 8, production_archived: false }];
  mount();
  expect(await screen.findByText('8 faltante(s) no CSV')).toBeInTheDocument();
  expect(screen.queryByText('Produção concluída')).not.toBeInTheDocument();
});

it('requires successful reauthentication for the same account before invoking the atomic service', async () => {
  mocks.authenticate.mockResolvedValue({ data: null, error: { message: 'Bad password' } });
  mount(); const dialog = await openDelete();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Confirmar Exclusão' }));
  await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining('confirmar sua senha e identidade')));
  expect(mocks.deleteBatch).not.toHaveBeenCalled(); expect(mocks.success).not.toHaveBeenCalled();
  expect(within(dialog).getByLabelText('Sua Senha de Confirmação')).toHaveValue('');
});

it('refuses reauthentication that returned a different user', async () => {
  mocks.authenticate.mockResolvedValue({ data: { user: { id: 'another-account' } }, error: null });
  mount(); const dialog = await openDelete();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Confirmar Exclusão' }));
  await waitFor(() => expect(mocks.error).toHaveBeenCalled());
  expect(mocks.deleteBatch).not.toHaveBeenCalled();
});

it('does not claim deletion or refresh success after a database error', async () => {
  mocks.deleteBatch.mockRejectedValue(new Error('canceling statement due to statement timeout'));
  mount(); const dialog = await openDelete();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Confirmar Exclusão' }));
  await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining('statement timeout')));
  expect(mocks.success).not.toHaveBeenCalled(); expect(mocks.refresh).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  expect(within(dialog).getByLabelText('Sua Senha de Confirmação')).toHaveValue('');
});

it('reports verified hard deletion and refreshes the actual history after the RPC response', async () => {
  mount(); const dialog = await openDelete();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Confirmar Exclusão' }));
  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith('Importação e dados vinculados foram excluídos.'));
  expect(mocks.deleteBatch).toHaveBeenCalledExactlyOnceWith(id(1), { userId: user.id, sectorId: 'sector-lsm', sectorGeneration: 4 });
  expect(mocks.refresh).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Excluir importação LOTE-1.csv' })).not.toBeInTheDocument();
  expect(screen.getByText('Nenhum registro encontrado')).toBeInTheDocument();
});

it('libera a exclusão confirmada sem aguardar indicadores lentos e permite abrir outro lote', async () => {
  mocks.batches = [batch(1), batch(2)];
  mocks.refresh.mockImplementation(() => new Promise(() => {}));
  mocks.deleteBatch.mockImplementation(async () => { mocks.batches = [batch(2)]; return deleted; });
  mount();
  const dialog = await openDelete();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Confirmar Exclusão' }));
  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith('Importação e dados vinculados foram excluídos.'));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  const nextDialog = await openDelete(2);
  expect(within(nextDialog).getByRole('button', { name: 'Confirmar Exclusão' })).toBeEnabled();
});

it('reports cancellation and preservation instead of falsely claiming all records were deleted', async () => {
  mocks.deleteBatch.mockImplementation(async () => { mocks.batches = [{ ...batch(1), status: 'cancelled' }]; return { ...deleted, mode: 'cancelled_preserving_history', had_production: true }; });
  mount(); const dialog = await openDelete();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Confirmar Exclusão' }));
  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith(expect.stringContaining('Importação cancelada. As coletas')));
  expect(screen.getByText('Cancelado', {selector:'[data-import-status]'})).toBeInTheDocument();
  expect(mocks.success).not.toHaveBeenCalledWith(expect.stringContaining('excluídos'));
});

it('announces full database deletion when the batch already had production', async () => {
  mocks.deleteBatch.mockImplementation(async () => { mocks.batches = []; return { ...deleted, had_production: true }; });
  mount(); const dialog = await openDelete();
  expect(within(dialog).getByText(/não pode ser desfeita/)).toBeInTheDocument();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Confirmar Exclusão' }));
  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith(expect.stringContaining('excluída do banco')));
  expect(mocks.success).not.toHaveBeenCalledWith(expect.stringContaining('cancelada'));
});

it('shows pending cleanup as a warning while retaining a verified successful database result', async () => {
  mocks.deleteBatch.mockResolvedValue({ ...deleted, warnings: ['2 arquivos físicos pendentes de limpeza.'] });
  mount(); const dialog = await openDelete();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Confirmar Exclusão' }));
  await waitFor(() => expect(mocks.warning).toHaveBeenCalledWith('2 arquivos físicos pendentes de limpeza.'));
  expect(mocks.success).toHaveBeenCalledTimes(1); expect(mocks.error).not.toHaveBeenCalled();
});

it('never announces success when verification could not confirm the result', async () => {
  mocks.deleteBatch.mockResolvedValue({ ...deleted, verified: false, warnings: ['Conferência indisponível; atualize o histórico.'] });
  mount(); const dialog = await openDelete();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Confirmar Exclusão' }));
  await waitFor(() => expect(mocks.warning).toHaveBeenCalledWith('Conferência indisponível; atualize o histórico.'));
  expect(mocks.success).not.toHaveBeenCalled();
});

it('moves back to the existing page after deleting the last item of a later history page', async () => {
  mocks.batches = Array.from({ length: 11 }, (_, index) => batch(index + 1));
  mocks.deleteBatch.mockImplementation(async () => { mocks.batches = mocks.batches.filter(item => item.id !== id(11)); return deleted; });
  mount(); await screen.findByRole('button', { name: 'Excluir importação LOTE-1.csv' });
  fireEvent.change(screen.getByLabelText('Registros por página'), {target:{value:'10'}});
  await waitFor(() => expect(mocks.ranges.at(-1)).toEqual([0,9]));
  fireEvent.click(document.getElementById('btn-batch-next'));
  const dialog = await openDelete(11);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Confirmar Exclusão' }));
  expect(await screen.findByRole('button', { name: 'Excluir importação LOTE-1.csv' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Excluir importação LOTE-11.csv' })).not.toBeInTheDocument();
  expect(mocks.ranges).toContainEqual([10, 19]); expect(mocks.ranges.at(-1)).toEqual([0, 9]);
});

it('coalesces repeated submits while password validation is in flight', async () => {
  let finish;
  mocks.authenticate.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  mount(); const dialog = await openDelete(); const form = within(dialog).getByRole('button', { name: 'Confirmar Exclusão' }).closest('form');
  fireEvent.submit(form); fireEvent.submit(form);
  expect(mocks.authenticate).toHaveBeenCalledTimes(1);
  finish({ data: { user: { id: user.id } }, error: null });
  await waitFor(() => expect(mocks.deleteBatch).toHaveBeenCalledTimes(1));
});

it('does not delete when sector or permission identity changed during reauthentication', async () => {
  let finish;
  mocks.authenticate.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const view = mount(); const dialog = await openDelete();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Confirmar Exclusão' }));
  mocks.sector = { id: 'sector-cs', generation: 5 };
  view.rerender(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/pcp?tab=history']}><PromobIntegration /></MemoryRouter></QueryClientProvider>);
  finish({ data: { user: { id: user.id } }, error: null });
  await waitFor(() => expect(within(screen.getByRole('dialog')).getByLabelText('Sua Senha de Confirmação')).toHaveValue(''));
  expect(mocks.deleteBatch).not.toHaveBeenCalled(); expect(mocks.success).not.toHaveBeenCalled();
});

it('recupera a limpeza no Histórico após remontar e usa somente o replay de recibo', async () => {
  mocks.pendingByScope[`${user.id}:sector-lsm`] = [id(124)];
  const first = mount();
  expect(await screen.findByRole('button', { name: 'Tentar concluir limpeza' })).toBeInTheDocument();
  first.unmount();
  mount();
  await userEvent.click(await screen.findByRole('button', { name: 'Tentar concluir limpeza' }));
  await waitFor(() => expect(mocks.resume).toHaveBeenCalledExactlyOnceWith(id(124), { userId: user.id, sectorId: 'sector-lsm', sectorGeneration: 4 }));
  await waitFor(() => expect(screen.queryByLabelText('Limpezas de arquivos pendentes')).not.toBeInTheDocument());
  expect(mocks.deleteBatch).not.toHaveBeenCalled(); expect(mocks.authenticate).not.toHaveBeenCalled();
  expect(mocks.success).toHaveBeenCalledWith('Limpeza de arquivos da importação já excluída concluída.');
});

it('não oferece pendências a perfil sem edição e deixa de exibi-las ao trocar de setor', async () => {
  mocks.pendingByScope[`${user.id}:sector-lsm`] = [id(124)];
  mocks.canEdit = false;
  const first = mount();
  await screen.findByText('Histórico de importações');
  expect(screen.queryByRole('button', { name: 'Tentar concluir limpeza' })).not.toBeInTheDocument();
  first.unmount(); mocks.canEdit = true;
  const second = mount();
  await screen.findByRole('button', { name: 'Tentar concluir limpeza' });
  mocks.sector = { id: 'sector-cs', generation: 5 };
  second.rerender(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/pcp?tab=history']}><PromobIntegration /></MemoryRouter></QueryClientProvider>);
  expect(screen.queryByRole('button', { name: 'Tentar concluir limpeza' })).not.toBeInTheDocument();
  expect(mocks.resume).not.toHaveBeenCalled();
});

it('mantém a pendência ao receber revogação de acesso no replay', async () => {
  mocks.pendingByScope[`${user.id}:sector-lsm`] = [id(124)];
  mocks.resume.mockRejectedValue(new Error('Permissão revogada'));
  mount();
  await userEvent.click(await screen.findByRole('button', { name: 'Tentar concluir limpeza' }));
  await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining('Permissão revogada')));
  expect(screen.getByRole('button', { name: 'Tentar concluir limpeza' })).toBeEnabled();
  expect(mocks.deleteBatch).not.toHaveBeenCalled(); expect(mocks.success).not.toHaveBeenCalled();
});

