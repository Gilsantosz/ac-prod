import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ReplacementPage from './ReplacementPage';

const mocks = vi.hoisted(() => ({ list: vi.fn(), approve: vi.fn(), release: vi.fn(), pool: [], role: 'admin', permissions: undefined }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'gestor', role: mocks.role, permissions: mocks.permissions, permission_version: 1 } }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: { id: 'lsm', generation: 1 } }) }));
vi.mock('@/lib/replacementService', async original => ({ ...await original(),
  getReplacementKpis: async () => ({ requested: 30, approved: 1, inProduction: 0, delayed: 0, avgHours: 1, active: 31 }),
  getReplacementYearTotals: async ({ year }) => ({ year, closed: 0, completed: 0 }),
  getActiveReplacementOperators: async () => [], releaseReplacement: mocks.release }));
vi.mock('@/lib/replacementApprovalService', () => ({ approveReplacement: mocks.approve }));
vi.mock('@/lib/replacementCanonicalService', () => ({ getCanonicalReplacementOrders: mocks.list }));
vi.mock('@/lib/reports/replacementReportData', () => ({ fetchReplacementReportRows: vi.fn() }));
vi.mock('@/lib/reports/replacementPdfReportService', () => ({ generateReplacementPdfReport: vi.fn() }));
vi.mock('@/components/reports/ExportReportMenu', () => ({ default: () => null }));
vi.mock('@/components/ui/alert-dialog', () => ({
  AlertDialog: ({ open, children }) => (open ? <div role="alertdialog">{children}</div> : null),
  AlertDialogContent: ({ children }) => children, AlertDialogHeader: ({ children }) => children,
  AlertDialogTitle: ({ children }) => <h2>{children}</h2>, AlertDialogDescription: ({ children }) => <p>{children}</p>,
  AlertDialogFooter: ({ children }) => children,
  AlertDialogAction: ({ children, onClick, disabled }) => <button type="button" disabled={disabled} onClick={onClick}>{children}</button>,
  AlertDialogCancel: ({ children }) => <button type="button">{children}</button>,
}));
vi.mock('@/components/replacement/ReplacementApproveModal', () => ({ default: () => null }));
vi.mock('@/components/replacement/ReplacementLabelPreviewModal', () => ({ default: () => null }));
vi.mock('@/components/replacement/ReplacementBatchPrintModal', () => ({ default: () => null }));
vi.mock('@/components/replacement/ReplacementHistoryModal', () => ({ default: () => null }));
vi.mock('@/components/replacement/LabelTemplateConfigModal', () => ({ default: () => null }));
vi.mock('@/components/replacement/ReplacementForceCompleteModal', () => ({ default: () => null }));
vi.mock('@/components/replacement/ReplacementHistoryBackupPanel', () => ({ default: () => null }));

const makeOrder = (index, status) => ({ id: String(index), replacement_code: `REP-${index}`, status, priority: 'normal',
  general_lot_code: '15924', order_number: '146377', created_at: new Date().toISOString(),
  original_piece: { id: `p-${index}`, traceability_code: String(10090000 + index), piece_name: `PEÇA ${index}`, length: 692, width: 381.5, thickness: 6, material: 'MDF', color: 'Branco' } });
let client;
const open = () => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><MemoryRouter><ReplacementPage /></MemoryRouter></QueryClientProvider>);
};

beforeEach(() => {
  mocks.role = 'admin';
  mocks.permissions = undefined;
  mocks.pool = [...Array.from({ length: 30 }, (_, index) => makeOrder(index + 1, 'requested')), makeOrder(31, 'approved'), makeOrder(32, 'released')];
  mocks.list.mockReset().mockImplementation(async ({ status, statuses, limit, offset }) => {
    const matching = mocks.pool.filter(order => statuses.includes(order.status) && (!status || order.status === status));
    return { orders: matching.slice(offset, offset + limit), count: matching.length };
  });
  mocks.approve.mockReset().mockImplementation(async id => {
    const order = mocks.pool.find(item => item.id === id);
    order.status = 'released';
    return { success: true };
  });
  mocks.release.mockReset().mockImplementation(async id => {
    mocks.pool.find(item => item.id === id).status = 'in_production';
    return { success: true };
  });
});
afterEach(() => { cleanup(); client?.clear(); });

it('mostra todas as reposições de uma vez em vez de 24 por página', async () => {
  const user = userEvent.setup(); open();
  await screen.findByText('PEÇA 1');
  expect(screen.queryByText('PEÇA 25')).not.toBeInTheDocument();
  expect(mocks.list.mock.calls.at(-1)[0]).toMatchObject({ limit: 24, offset: 0 });
  await user.click(screen.getByRole('button', { name: 'Próxima' }));
  await screen.findByText('PEÇA 25');

  await user.selectOptions(screen.getByRole('combobox', { name: 'Reposições por página' }), 'all');
  await screen.findByText('PEÇA 1');
  expect(screen.getByText('PEÇA 32')).toBeInTheDocument();
  expect(mocks.list.mock.calls.at(-1)[0]).toMatchObject({ limit: 500, offset: 0 });
  expect(screen.getByText('1–32 de 32 reposições')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Próxima' })).not.toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Selecionar todos os visíveis' }));
  expect(screen.getByText('selecionada(s)').parentElement).toHaveTextContent('32 selecionada(s)');
});

it('libera em lote só as selecionadas que podem ir para a produção', async () => {
  const user = userEvent.setup(); open();
  await screen.findByText('PEÇA 1');
  await user.selectOptions(screen.getByRole('combobox', { name: 'Reposições por página' }), 'all');
  await screen.findByText('PEÇA 32');
  const bulk = screen.getByRole('button', { name: /Liberar selecionadas para reposição/ });
  expect(bulk).toHaveTextContent('(0)');
  expect(bulk).toBeDisabled();

  await user.click(screen.getByRole('button', { name: 'Selecionar todos os visíveis' }));
  expect(bulk).toHaveTextContent('(31)'); // 30 solicitadas + 1 aprovada; a já liberada fica de fora.
  await user.click(bulk);
  const dialog = screen.getByRole('alertdialog');
  expect(within(dialog).getByText('Liberar 31 reposição(ões) para a produção?')).toBeInTheDocument();
  expect(dialog).toHaveTextContent('1 selecionada(s) ficam como estão');
  expect(mocks.approve).not.toHaveBeenCalled();

  await user.click(within(dialog).getByRole('button', { name: 'Liberar 31' }));
  await waitFor(() => expect(mocks.approve).toHaveBeenCalledTimes(30));
  expect(mocks.release.mock.calls.map(([id]) => id)).toEqual(['31']);
  expect(mocks.approve.mock.calls.map(([id]) => id)).not.toContain('32');
  await waitFor(() => expect(screen.getByText('selecionada(s)').parentElement).toHaveTextContent('0 selecionada(s)'));
  await waitFor(() => expect(screen.getAllByText('Liberada').length).toBeGreaterThanOrEqual(30));
});

it('mantém selecionadas as que falharam para tentar de novo', async () => {
  mocks.approve.mockImplementation(async id => {
    if (id === '2') throw new Error('Status atual inválido para aprovação: cancelled');
    mocks.pool.find(item => item.id === id).status = 'released';
    return { success: true };
  });
  const user = userEvent.setup(); open();
  await screen.findByText('PEÇA 1');
  await user.click(screen.getByRole('checkbox', { name: 'Selecionar REP-1' }));
  await user.click(screen.getByRole('checkbox', { name: 'Selecionar REP-2' }));
  await user.click(screen.getByRole('button', { name: /Liberar selecionadas para reposição \(2\)/ }));
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Liberar 2' }));
  await waitFor(() => expect(mocks.approve).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Selecionar REP-1' })).not.toBeChecked());
  expect(screen.getByRole('checkbox', { name: 'Selecionar REP-2' })).toBeChecked();
  expect(screen.getByRole('button', { name: /Liberar selecionadas para reposição \(1\)/ })).toBeEnabled();
});

it('não mostra a liberação em lote para quem não pode aprovar nem liberar', async () => {
  mocks.role = 'viewer';
  mocks.permissions = { manage_replacements: false, approve_replacements: false };
  open();
  await screen.findByText('PEÇA 1');
  expect(screen.queryByRole('button', { name: /Liberar selecionadas para reposição/ })).not.toBeInTheDocument();
});
