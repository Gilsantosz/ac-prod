import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const mocks = vi.hoisted(() => ({ from: vi.fn(), load: vi.fn(), warning: vi.fn(), error: vi.fn() }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'account-a', active: true, role: 'admin', permission_version: 3 } }) }));
vi.mock('@/hooks/usePageAccess', () => ({ usePageAccess: () => ({ canEdit: true }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: { id: 'sector-a', generation: 4, accountId: 'account-a' } }) }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: mocks.from,
  channel: () => { const channel = { on: () => channel, subscribe: () => channel }; return channel; }, removeChannel: vi.fn() } }));
vi.mock('@/lib/pcpBatchDeletionService', () => ({ deletePcpImportBatch: vi.fn(), refreshAfterPcpBatchDeletion: vi.fn(),
  getPendingPcpCleanupBatchIds: () => [], resumePcpBatchCleanup: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: mocks.error, warning: mocks.warning } }));
vi.mock('@/lib/pcpV3Service', () => ({ getPcpV3Context: async () => ({ enabled: false }) }));
vi.mock('@/lib/pcpImageHistory', () => ({ loadPcpImageHistory: mocks.load }));
vi.mock('@/components/promob/PcpPlanningTab', () => ({ default: () => null }));
vi.mock('@/components/promob/PcpImportTab', () => ({ default: () => null }));
vi.mock('@/components/promob/PcpHistoryImageStatus', () => ({ default: ({ summary }) => <span>Imagens faltantes: {summary?.missing_images ?? 'a confirmar'}</span> }));
vi.mock('@/components/promob/PcpRevisionLog', () => ({ default: () => null }));
vi.mock('@/components/promob/ApiConfigTab', () => ({ default: () => null }));
import PromobIntegration from './PromobIntegration';
import { notifyPcpImagesSaved } from '@/lib/pcpImageHistoryQuery';

const batch = { id: 'batch-a', file_name: 'LOTE-15924.csv', general_lot_code: '15924', status: 'processed', total_parts: 100,
  created_at: '2026-10-18T06:00:00Z', file_size: 100 };
const mount = () => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
  const view = render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/pcp?tab=history']}><PromobIntegration /></MemoryRouter></QueryClientProvider>);
  return { client, ...view };
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.load.mockResolvedValue([{ batch_id: batch.id, missing_images: 8, covered_pieces: 92 }]);
  mocks.from.mockImplementation(table => {
    if (table !== 'promob_import_batches') throw new Error(`Unexpected table: ${table}`);
    const query = { select: () => query, order: () => query, range: () => query, eq: () => query, or: () => query,
      then: resolve => resolve({ data: [batch], count: 1, error: null }) };
    return query;
  });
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
  await notifyPcpImagesSaved({ accountId: 'account-a', sectorId: 'sector-a', generation: 4, batchId: batch.id }, client);
  await waitFor(() => expect(screen.getByText('Imagens faltantes: 2')).toBeInTheDocument());
  expect(mocks.load).toHaveBeenCalledTimes(2);
  unmount(); client.clear();
});
