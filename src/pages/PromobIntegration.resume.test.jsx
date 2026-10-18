import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const state = vi.hoisted(() => ({ edit: true, load: vi.fn(), error: vi.fn(), from: vi.fn(), batches: [] }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'actor', active: true, role: 'admin', permission_version: 3 } }) }));
vi.mock('@/hooks/usePageAccess', () => ({ usePageAccess: () => ({ canEdit: state.edit }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: { id: 'sector', generation: 7, accountId: 'actor' } }) }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: state.from,
  channel: () => { const channel = { on: () => channel, subscribe: () => channel }; return channel; }, removeChannel: vi.fn() } }));
vi.mock('@/lib/pcpImportResume', () => ({ PCP_RESUMABLE_STATUSES: new Set(['pending', 'parsed', 'error']), loadPcpImportForResume: state.load }));
vi.mock('@/lib/pcpBatchDeletionService', () => ({ deletePcpImportBatch: vi.fn(), refreshAfterPcpBatchDeletion: vi.fn(),
  getPendingPcpCleanupBatchIds: () => [], resumePcpBatchCleanup: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: state.error, warning: vi.fn() } }));
vi.mock('@/lib/pcpV3Service', () => ({ getPcpV3Context: async () => ({ enabled: false }) }));
vi.mock('@/lib/pcpImageHistory', () => ({ loadPcpImageHistory: async () => [] }));
vi.mock('@/components/promob/PcpPlanningTab', () => ({ default: () => null }));
vi.mock('@/components/promob/PcpImportTab', () => ({ default: ({ preselectedFile, preselectedImport }) => <div>Prévia: {preselectedFile?.name} · Mesmo lote: {preselectedImport?.batchId}</div> }));
vi.mock('@/components/promob/PcpHistoryImageStatus', () => ({ default: () => null }));
vi.mock('@/components/promob/PcpRevisionLog', () => ({ default: () => null }));
vi.mock('@/components/promob/ApiConfigTab', () => ({ default: () => null }));
import PromobIntegration from './PromobIntegration';

const mount = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const view = render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/pcp?tab=history']}><PromobIntegration /></MemoryRouter></QueryClientProvider>);
  return { client, ...view };
};
beforeEach(() => {
  vi.clearAllMocks(); state.edit = true;
  state.batches = [{ id: 'batch-15924', file_name: '15924.csv', general_lot_code: '15924', status: 'parsed', total_parts: 150,
    raw_xml_storage_path: 'archive/15924.csv', created_at: '2026-10-18T06:41:00Z', file_size: 100 }];
  state.from.mockImplementation(() => {
    const query = { select: () => query, order: () => query, range: () => query, eq: () => query, or: () => query,
      then: resolve => resolve({ data: state.batches, count: state.batches.length, error: null }) };
    return query;
  });
  state.load.mockResolvedValue({ file: new File(['CSV'], '15924.csv'), import: { batchId: 'batch-15924', accountId: 'actor', sectorId: 'sector', generation: 7 } });
});

it('Retomar no Histórico prepara a prévia no mesmo batch, sem iniciar automaticamente o replay', async () => {
  const { client, unmount } = mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Retomar importação 15924' }));
  expect(await screen.findByText('Prévia: 15924.csv · Mesmo lote: batch-15924')).toBeInTheDocument();
  expect(state.load).toHaveBeenCalledTimes(1);
  expect(state.load.mock.calls[0].slice(1, 3)).toEqual(['batch-15924', { accountId: 'actor', sectorId: 'sector', generation: 7 }]);
  unmount(); client.clear();
});

it('não oferece retomada a leitor nem a lote finalizado', async () => {
  state.edit = false;
  let view = mount();
  await screen.findByText('15924');
  expect(screen.queryByRole('button', { name: /Retomar importação/ })).toBeNull();
  view.unmount(); view.client.clear();
  state.edit = true; state.batches[0].status = 'processed'; view = mount();
  await screen.findByText('15924');
  expect(screen.queryByRole('button', { name: /Retomar importação/ })).toBeNull();
  expect(state.load).not.toHaveBeenCalled();
  view.unmount(); view.client.clear();
});

it('preserva o Histórico quando o original não pode ser lido, sem montar prévia parcial', async () => {
  state.load.mockRejectedValue(new Error('Storage indisponível'));
  const { client, unmount } = mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Retomar importação 15924' }));
  await waitFor(() => expect(state.error).toHaveBeenCalledWith(expect.stringContaining('Storage indisponível')));
  expect(screen.queryByText(/Prévia:/)).toBeNull();
  expect(screen.getByRole('heading', { name: 'Histórico de importações' })).toBeInTheDocument();
  unmount(); client.clear();
});
