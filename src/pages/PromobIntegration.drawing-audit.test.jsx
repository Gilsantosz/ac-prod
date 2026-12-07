import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
const mock = vi.hoisted(() => ({ user: { id: 'admin', role: 'admin', active: true }, canEdit: true }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: mock.user }) }));
vi.mock('@/hooks/usePageAccess', () => ({ usePageAccess: () => ({ canEdit: mock.canEdit, canView: true }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: { id: 'sector-1', name: 'Marcenaria', generation: 1, accountId: mock.user.id } }) }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {
  from: () => { const query = { select: () => query, order: () => query, range: () => query, eq: () => query, or: () => query, in: () => query, then: resolve => resolve({ data: [], count: 0, error: null }) }; return query; },
  channel: () => { const channel = { on: () => channel, subscribe: () => channel }; return channel; }, removeChannel: vi.fn() } }));
vi.mock('@/lib/pcpBatchDeletionService', () => ({ getPendingPcpCleanupBatchIds: () => [], resumePcpBatchCleanup: vi.fn(), deletePcpImportBatch: vi.fn(), refreshAfterPcpBatchDeletion: vi.fn() }));
vi.mock('@/lib/pcpV3Service', () => ({ getPcpV3Context: async () => ({ enabled: false }) }));
vi.mock('@/lib/pcpImageHistory', () => ({ loadPcpImageHistory: async () => [] }));
vi.mock('@/components/promob/PcpImportTab', () => ({ default: () => <p>Tela de importação</p> }));
vi.mock('@/components/promob/PcpHistoryImageStatus', () => ({ default: () => null }));
vi.mock('@/components/promob/ApiConfigTab', () => ({ default: () => null }));
vi.mock('@/components/promob/PcpDrawingAuditPanel', () => ({ default: ({ sectorId, sectorName }) => <p>Conferência {sectorId} {sectorName}</p> }));
import PromobIntegration from './PromobIntegration';

beforeEach(() => { mock.user = { id: 'admin', role: 'admin', active: true }; mock.canEdit = true; });
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
  <MemoryRouter initialEntries={['/pcp?tab=drawings']}><PromobIntegration /></MemoryRouter></QueryClientProvider>);

it('o administrador abre a conferência dos desenhos do setor aberto', async () => {
  mount();
  expect(await screen.findByText('Conferência sector-1 Marcenaria')).toBeVisible();
  expect(screen.getByRole('button', { name: /Conferir desenhos/ })).toHaveAttribute('aria-current', 'page');
});

it('quem não é administrador não vê a aba e cai na importação', async () => {
  mock.user = { ...mock.user, role: 'manager' };
  mount();
  expect(await screen.findByText('Tela de importação')).toBeVisible();
  expect(screen.queryByRole('button', { name: /Conferir desenhos/ })).not.toBeInTheDocument();
  expect(screen.queryByText(/Conferência sector-1/)).not.toBeInTheDocument();
});
