import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ReplacementPage, { formatAverageTime } from './ReplacementPage';
import { isDelayedReplacement } from '@/lib/replacementStatus.mjs';

const mocks = vi.hoisted(() => ({ kpis: vi.fn(), year: vi.fn(), list: vi.fn(), report: vi.fn(), pool: [], workspace: { id: 'lsm', generation: 1 } }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'operator', role: 'quality_manager', permission_version: 1 } }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: mocks.workspace }) }));
vi.mock('@/lib/replacementService', async original => ({ ...await original(), getReplacementKpis: mocks.kpis, getReplacementYearTotals: mocks.year, getActiveReplacementOperators: async () => [] }));
vi.mock('@/lib/replacementCanonicalService', () => ({ getCanonicalReplacementOrders: mocks.list }));
vi.mock('@/lib/reports/replacementReportData', () => ({ fetchReplacementReportRows: mocks.report }));
vi.mock('@/lib/reports/replacementPdfReportService', () => ({ generateReplacementPdfReport: vi.fn() }));
vi.mock('@/components/reports/ExportReportMenu', () => ({ default: () => null }));
// Cancellation primitives are outside these queue/history tests.
vi.mock('@/components/ui/alert-dialog', () => ({ AlertDialog: ({ children }) => children, AlertDialogTrigger: ({ children }) => children, AlertDialogContent: () => null, AlertDialogHeader: ({ children }) => children, AlertDialogTitle: ({ children }) => children, AlertDialogDescription: ({ children }) => children, AlertDialogFooter: ({ children }) => children, AlertDialogAction: ({ children }) => children, AlertDialogCancel: ({ children }) => children }));
vi.mock('@/components/replacement/ReplacementApproveModal', () => ({ default: () => null }));
vi.mock('@/components/replacement/ReplacementLabelPreviewModal', () => ({ default: () => null }));
vi.mock('@/components/replacement/ReplacementBatchPrintModal', () => ({ default: () => null }));
vi.mock('@/components/replacement/ReplacementHistoryModal', () => ({ default: () => null }));
vi.mock('@/components/replacement/LabelTemplateConfigModal', () => ({ default: () => null }));
vi.mock('@/components/replacement/ReplacementForceCompleteModal', () => ({ default: () => null }));
vi.mock('@/components/replacement/ReplacementPieceDetails', () => ({ default: ({ order }) => <p>Detalhe {order.replacement_code}</p> }));

const makeOrder = (index, status, progress = 70) => ({ id: String(index), replacement_code: `REP-${index}`,
  status, priority: 'normal', general_lot_code: '15924', order_number: '146377', created_at: '2026-10-18T12:00:00Z',
  completed_at: status === 'requested' ? null : '2026-10-18T14:00:00Z', original_piece: {
    id: `p-${index}`, traceability_code: String(10090000 + index), piece_name: `PEÇA ${index}`,
    length: 692, width: 381.5, thickness: 6, material: 'MDF', color: 'Branco', general_lot_progress: progress,
  } });
const completeKpis = () => ({ requested: 2250, approved: 0, underReview: 0, released: 0, inProduction: 0,
  completed: 380, cancelled: 2, delayed: 0, avgHours: 2, active: 2250, closed: 382 });
let client;
const open = () => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><MemoryRouter><ReplacementPage /></MemoryRouter></QueryClientProvider>);
};
beforeEach(() => {
  mocks.workspace = { id: 'lsm', generation: 1 };
  mocks.pool = [...Array.from({ length: 25 }, (_, index) => makeOrder(index + 1, 'requested')),
    ...Array.from({ length: 26 }, (_, index) => makeOrder(index + 26, index === 1 ? 'cancelled' : 'completed', index === 2 ? 100 : 70)),
    makeOrder(52, 'Finalizada')];
  mocks.kpis.mockReset().mockResolvedValue(completeKpis());
  mocks.year.mockReset().mockImplementation(async ({ year }) => ({ year, closed: 382, completed: 380 }));
  mocks.list.mockReset().mockImplementation(async ({ status, statuses, limit, offset, delayedOnly }) => {
    const matching = mocks.pool.filter(order => statuses.includes(order.status) && (!status || order.status === status) && (!delayedOnly || isDelayedReplacement(order)));
    return { orders: matching.slice(offset, offset + limit), count: matching.length };
  });
});

it('filters delayed active orders before pagination and resets the deadline filter in history', async () => {
  const user = userEvent.setup();
  mocks.pool = [makeOrder(1, 'requested'), { ...makeOrder(2, 'requested'), created_at: new Date().toISOString() }, makeOrder(3, 'completed')];
  open(); await screen.findByText('PEÇA 2');
  await user.selectOptions(screen.getByRole('combobox', { name: 'Prazo da reposição' }), 'delayed');
  await waitFor(() => expect(screen.queryByText('PEÇA 2')).not.toBeInTheDocument());
  expect(screen.getByText('PEÇA 1')).toBeInTheDocument();
  expect(mocks.list.mock.calls.at(-1)[0]).toMatchObject({ delayedOnly: true, offset: 0 });
  await user.click(screen.getByRole('button', { name: 'Histórico e concluídas (382)' }));
  await screen.findByText('PEÇA 3');
  expect(mocks.list.mock.calls.at(-1)[0].delayedOnly).toBe(false);
});

it('keeps the delayed checkbox and deadline selector in sync and clears only the selected rows', async () => {
  const user = userEvent.setup();
  mocks.pool = [makeOrder(1, 'requested'), { ...makeOrder(2, 'requested'), created_at: new Date().toISOString() }];
  open(); await screen.findByText('PEÇA 2');
  await user.click(screen.getByRole('checkbox', { name: 'Somente atrasadas' }));
  await waitFor(() => expect(screen.queryByText('PEÇA 2')).not.toBeInTheDocument());
  expect(screen.getByRole('combobox', { name: 'Prazo da reposição' })).toHaveValue('delayed');
  await user.click(screen.getByRole('checkbox', { name: 'Selecionar REP-1' }));
  expect(screen.getByRole('button', { name: 'PDF da seleção' })).toBeEnabled();
  await user.click(screen.getByRole('button', { name: 'Limpar seleção', exact: true }));
  expect(screen.getByRole('checkbox', { name: 'Selecionar REP-1' })).not.toBeChecked();
  expect(screen.getByRole('button', { name: 'PDF da seleção' })).toBeDisabled();
  expect(screen.getByRole('checkbox', { name: 'Somente atrasadas' })).toBeChecked();
  expect(screen.getByRole('button', { name: 'Histórico de impressão', exact: true })).toBeEnabled();
});

it('preserves minutes in the average duration confirmed by the server', () => {
  expect(formatAverageTime(6 + 20 / 60)).toBe('6 h 20 m');
  expect(formatAverageTime(48)).toBe('2 d 0 h');
  expect(formatAverageTime(0)).toBe('0 h');
});
afterEach(() => { cleanup(); client?.clear(); });

it('shows complete counts and keeps completed history available while its lot still has pending pieces', async () => {
  const user = userEvent.setup(); open();
  const history = await screen.findByRole('button', { name: 'Histórico e concluídas (382)' });
  expect(screen.getByRole('button', { name: 'Fila ativa (2250)' })).toBeInTheDocument();
  expect(within(screen.getByLabelText('Visão geral das reposições')).getByText('380')).toBeInTheDocument();
  await screen.findByText('PEÇA 1');
  expect(screen.queryByRole('option', { name: 'Concluídas' })).not.toBeInTheDocument();
  await user.click(history);
  await screen.findByText('PEÇA 26');
  expect(screen.getByText('PEÇA 28')).toBeInTheDocument(); // A fully completed lot also retains history.
  expect(screen.queryByText('PEÇA 1')).not.toBeInTheDocument();
  expect(screen.getByText(/inclusive enquanto houver peças pendentes/)).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: 'Solicitadas' })).not.toBeInTheDocument();
  const selected = mocks.list.mock.calls.at(-1)[0];
  expect(selected).toMatchObject({ status: null, statuses: ['completed', 'cancelled', 'Finalizada', 'Cancelada'], offset: 0, limit: 24 });
  await user.click(screen.getByRole('button', { name: 'Próxima' }));
  await screen.findByText('PEÇA 52'); // Legacy completed status remains in the history too.
  expect(mocks.list.mock.calls.at(-1)[0].offset).toBe(24);
});

it('resets page and status when changing tabs and filters the history without returning active rows', async () => {
  const user = userEvent.setup(); open();
  await screen.findByText('PEÇA 1');
  await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'requested');
  await user.click(screen.getByRole('button', { name: 'Próxima' }));
  await screen.findByText('PEÇA 25');
  const before = mocks.list.mock.calls.length;
  await user.click(screen.getByRole('button', { name: 'Histórico e concluídas (382)' }));
  await screen.findByText('PEÇA 26');
  const historyCalls = mocks.list.mock.calls.slice(before).map(([options]) => options);
  expect(historyCalls.every(options => options.offset === 0 && options.status === null)).toBe(true);
  await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'cancelled');
  await screen.findByText('PEÇA 27');
  expect(screen.queryByText('PEÇA 26')).not.toBeInTheDocument();
  expect(mocks.list.mock.calls.at(-1)[0]).toMatchObject({ status: 'cancelled', statuses: expect.arrayContaining(['completed', 'cancelled']) });
  await user.click(screen.getByRole('button', { name: 'Fila ativa (2250)' }));
  await screen.findByText('PEÇA 1');
  expect(screen.getByRole('combobox', { name: 'Status' })).toHaveValue('all');
  expect(screen.queryByText('PEÇA 27')).not.toBeInTheDocument();
});

it('does not replace unavailable totals with zero and lets the operator read history independently', async () => {
  mocks.kpis.mockRejectedValue(new Error('Totals unavailable'));
  mocks.year.mockRejectedValue(new Error('Totals unavailable'));
  const user = userEvent.setup(); open();
  await screen.findByText('PEÇA 1');
  expect(screen.getByRole('alert')).toHaveTextContent('A fila e o histórico continuam disponíveis.');
  await user.click(screen.getByRole('button', { name: 'Histórico e concluídas (—)' }));
  await screen.findByText('PEÇA 26');
  expect(screen.queryByRole('button', { name: 'Histórico e concluídas (0)' })).not.toBeInTheDocument();
  mocks.kpis.mockResolvedValue(completeKpis());
  mocks.year.mockResolvedValue({ year: 2026, closed: 382, completed: 380 });
  await user.click(screen.getByRole('button', { name: 'Tentar de novo' }));
  await user.click(screen.getByRole('button', { name: 'Atualizar indicadores' }));
  await screen.findByRole('button', { name: 'Histórico e concluídas (382)' });
  expect(screen.getByText('PEÇA 26')).toBeInTheDocument();
});

it('keeps the current confirmed totals while a background refresh is pending or fails', async () => {
  const user = userEvent.setup(); open();
  await screen.findByRole('button', { name: 'Histórico e concluídas (382)' });
  let reject;
  mocks.kpis.mockImplementationOnce(() => new Promise((_, no) => { reject = no; }));
  await act(async () => { void client.invalidateQueries({ queryKey: ['replacement-kpis'] }); });
  await user.click(screen.getByRole('button', { name: 'Histórico e concluídas (382)' }));
  await screen.findByText('PEÇA 26');
  await act(async () => { reject(new Error('transient')); });
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('última consulta confirmada'));
  expect(screen.getByRole('button', { name: 'Histórico e concluídas (382)' })).toBeInTheDocument();
  expect(screen.getByText('PEÇA 26')).toBeInTheDocument();
});

it('keeps controls responsive while the first page is pending instead of repeatedly clearing an empty selection', async () => {
  let resolvePage;
  mocks.list.mockImplementationOnce(() => new Promise(resolve => { resolvePage = resolve; }));
  const user = userEvent.setup(); open();
  await screen.findByRole('button', { name: 'Histórico e concluídas (382)' });
  await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'released');
  expect(screen.getByRole('combobox', { name: 'Status' })).toHaveValue('released');
  expect(mocks.list).toHaveBeenCalledTimes(2);
  await act(async () => { resolvePage({ orders: [makeOrder(100, 'requested')], count: 1 }); });
  expect(screen.queryByText('PEÇA 100')).not.toBeInTheDocument();
});

it('counts the history of the current plant year and filters the history by year and production month', async () => {
  const user = userEvent.setup(); open();
  const year = new Date(Date.now() - 3 * 3600 * 1000).getUTCFullYear();
  await screen.findByRole('button', { name: 'Histórico e concluídas (382)' });
  expect(mocks.year).toHaveBeenCalledWith(expect.objectContaining({ year }));
  expect(within(screen.getByLabelText('Visão geral das reposições')).getByText(`Peças finalizadas em ${year}`)).toBeInTheDocument();
  expect(screen.queryByRole('combobox', { name: 'Mês da produção' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Histórico e concluídas (382)' }));
  await screen.findByText('PEÇA 26');
  expect(mocks.list.mock.calls.at(-1)[0]).toMatchObject({ closedPeriod: { year, month: null }, offset: 0 });
  await user.click(screen.getByRole('button', { name: 'Próxima' }));
  await waitFor(() => expect(mocks.list.mock.calls.at(-1)[0].offset).toBe(24));
  await user.selectOptions(screen.getByRole('combobox', { name: 'Mês da produção' }), '3');
  await waitFor(() => expect(mocks.list.mock.calls.at(-1)[0]).toMatchObject({ closedPeriod: { year, month: 3 }, offset: 0 }));
  await user.selectOptions(screen.getByRole('combobox', { name: 'Ano do histórico' }), String(year - 1));
  await waitFor(() => expect(mocks.list.mock.calls.at(-1)[0]).toMatchObject({ closedPeriod: { year: year - 1, month: 3 } }));
  await user.click(screen.getByRole('button', { name: 'Limpar filtros' }));
  await waitFor(() => expect(mocks.list.mock.calls.at(-1)[0]).toMatchObject({ closedPeriod: { year, month: null } }));
  await user.click(screen.getByRole('button', { name: 'Fila ativa (2250)' }));
  await waitFor(() => expect(mocks.list.mock.calls.at(-1)[0].closedPeriod).toBeNull());
});

it('o card Liberadas mostra as peças liberadas para reposição', async () => {
  mocks.kpis.mockResolvedValue({ ...completeKpis(), requested: 2243, released: 7 });
  open();
  const caption = await screen.findByText('Liberadas para reposição');
  await waitFor(() => expect(caption.parentElement.textContent).toContain('7'));
  expect(caption.parentElement.textContent).toContain('Liberadas');
  expect(screen.queryByText('Prontas para liberar')).toBeNull();
});
