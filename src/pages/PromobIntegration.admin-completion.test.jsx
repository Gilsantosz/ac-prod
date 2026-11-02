import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
const mock = vi.hoisted(() => ({ user: { id: 'admin', role: 'admin', active: true }, from: vi.fn(), or: vi.fn(), closed: false, canConsult: true, canEdit: true }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: mock.user }) }));
vi.mock('@/hooks/usePageAccess', () => ({ usePageAccess: () => ({ canEdit: mock.canEdit, canView: mock.canConsult }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: { id: 'sector', generation: 20, accountId: mock.user.id } }) }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: mock.from,
 channel: () => { const channel = { on: () => channel, subscribe: () => channel }; return channel; }, removeChannel: vi.fn() } }));
vi.mock('@/lib/pcpBatchDeletionService', () => ({ getPendingPcpCleanupBatchIds: () => [], resumePcpBatchCleanup: vi.fn(), deletePcpImportBatch: vi.fn(), refreshAfterPcpBatchDeletion: vi.fn() }));
vi.mock('@/lib/pcpV3Service', () => ({ getPcpV3Context: async () => ({ enabled: false }) }));
vi.mock('@/lib/pcpImageHistory', () => ({ loadPcpImageHistory: async () => [] }));
vi.mock('@/components/promob/PcpPlanningTab', () => ({ default: () => null }));
vi.mock('@/components/promob/PcpImportTab', () => ({ default: () => null }));
vi.mock('@/components/promob/PcpHistoryImageStatus', () => ({ default: () => null }));
vi.mock('@/components/promob/PcpRevisionLog', () => ({ default: () => null }));
vi.mock('@/components/promob/ApiConfigTab', () => ({ default: () => null }));
import PromobIntegration from './PromobIntegration';
beforeEach(() => {
 vi.clearAllMocks(); mock.user = { id: 'admin', role: 'admin', active: true }; mock.closed = false; mock.canConsult = true; mock.canEdit = true;
 mock.from.mockImplementation(() => {
  const query = { select: () => query, order: () => query, range: () => query, eq: () => query,
   or: (...args) => { mock.or(...args); return query; },
   then: resolve => resolve({ data: [{ id: '11111111-1111-4111-8111-111111111111', file_name: '15944.csv', general_lot_code: '15944', status: 'processed', total_parts: 2776, file_size: 100, created_at: '2026-10-20T12:00:00Z', ...(mock.closed ? { production_closed_at: '2026-10-21T01:00:00Z' } : {}) }], count: 1, error: null }) };
  return query;
 });
});
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}><MemoryRouter initialEntries={['/pcp?tab=history&historySearch=15944']}><PromobIntegration /></MemoryRouter></QueryClientProvider>);
it('abre o Histórico no lote indicado pelo link e oferece encerramento somente ao ADM', async () => {
 mount(); fireEvent.click(await screen.findByLabelText('Mais ações do lote 15944')); expect(await screen.findByRole('button', { name: 'Encerrar produção do lote 15944' })).toBeVisible();
 expect(screen.getByPlaceholderText('Buscar por lote geral, arquivo, cliente ou pedido...')).toHaveValue('15944');
 expect(mock.or).toHaveBeenCalledWith(expect.stringContaining('general_lot_code.ilike.%15944%'));
});
it('mantém status processed do arquivo e acrescenta indicação de produção encerrada', async () => {
 mock.closed = true; mount(); fireEvent.click(await screen.findByLabelText('Mais ações do lote 15944'));
 expect(await screen.findByRole('button', { name: 'Ver encerramento do lote 15944' })).toBeVisible();
 expect(screen.getByText('Importado', {selector:'[data-import-status]'})).toBeVisible(); expect(screen.getByText('Importado', {selector:'[data-import-status]'})).toHaveAttribute('data-import-status','processed'); expect(screen.getAllByText('Produção encerrada').length).toBeGreaterThan(0);
});
it('perfil gestor pode ler o Histórico sem receber a ação exclusiva do administrador', async () => {
 mock.user = { ...mock.user, role: 'manager' }; mount(); await screen.findByText('15944');
 expect(screen.queryByRole('button', { name: 'Encerrar produção do lote 15944' })).not.toBeInTheDocument();
});
it('oferece consulta do lote encerrado pelo Histórico sem exigir edição ou reabertura', async () => {
 mock.closed = true; mock.canEdit = false; mock.user = { ...mock.user, role: 'manager' }; mount();
 const link=await screen.findByRole('link',{name:'Consultar lote 15944'});
 expect(link).toHaveAttribute('href','/consulta-pedidos?kind=general_lot&id=11111111-1111-4111-8111-111111111111&source=pcp');
 expect(screen.getByText('Importado', {selector:'[data-import-status]'})).toBeVisible(); expect(screen.getByText('Importado', {selector:'[data-import-status]'})).toHaveAttribute('data-import-status','processed');
});
it('respeita a permissão da Consulta de Lotes e Pedidos ao oferecer o atalho', async () => {
 mock.canConsult=false; mount(); await screen.findByText('15944');
 expect(screen.queryByRole('link',{name:'Consultar lote 15944'})).not.toBeInTheDocument();
});
