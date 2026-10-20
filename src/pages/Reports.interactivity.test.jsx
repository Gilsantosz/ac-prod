import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Reports from './Reports';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), export: vi.fn() }));
vi.mock('@/lib/reports/productionReportData', () => ({ fetchProductionReportSnapshot: mocks.fetch }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: { id: 'lsm' } }) }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-1', permission_version: 1 } }) }));
vi.mock('@/hooks/useCells', () => ({ useCells: () => ({ getCell: () => null, activeCells: [] }) }));
vi.mock('@/lib/dashboardData', () => ({ fetchDashboardYearBounds: () => Promise.resolve({}) }));
vi.mock('@/components/reports/ExecutiveDashboard', () => ({ default: () => <div>Análise confirmada</div> }));
vi.mock('@/components/reports/ProductionAnalysisCharts', () => ({ default: () => null }));
vi.mock('@/components/reports/ExportReportMenu', () => ({ default: ({ report, disabled }) =>
  <button disabled={disabled} onClick={() => mocks.export(report)}>Exportar snapshot</button> }));
vi.mock('@/components/reports/PageInsightsButton', () => ({ default: () => null }));
const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };
const snapshot = () => ({ generatedAt: '2026-10-20T12:00:00Z', period: { from: '2026-10-01', to: '2026-10-20' },
  comparisonPeriod: { from: '2026-09-11', to: '2026-09-30' }, filters: {}, comparisonEntries: [],
  entries: [{ date: '2026-10-20', shift: '1º Turno', cell: 'Corte', produced: 7, target: 10, metric_unit: 'pieces' }], goalContext: {} });
let client;
function open() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><MemoryRouter><Reports /></MemoryRouter></QueryClientProvider>);
}
beforeEach(() => { mocks.fetch.mockReset().mockResolvedValue(snapshot()); mocks.export.mockReset(); });
afterEach(() => { cleanup(); client?.clear(); });

it('exports the confirmed report without waiting for a background refresh', async () => {
  const user = userEvent.setup(); open();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Exportar snapshot' })).toBeEnabled());
  const pending = deferred(); mocks.fetch.mockImplementationOnce(() => pending.promise);
  await user.click(screen.getByRole('button', { name: 'Atualizar análise' }));
  expect(screen.getByRole('button', { name: 'Atualizar análise' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Exportar snapshot' }));
  expect(mocks.export).toHaveBeenCalledTimes(1);
  expect(mocks.export.mock.calls[0][0].metadata.analysis.entries[0].produced).toBe(7);
  expect(screen.getByText(/a exportação usa os dados confirmados acima/)).toBeInTheDocument();
  await act(async () => pending.resolve(snapshot()));
});

it('does not export data from the previous filter while its new report is loading', async () => {
  const user = userEvent.setup(); open();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Exportar snapshot' })).toBeEnabled());
  const pending = deferred(); mocks.fetch.mockImplementationOnce(() => pending.promise);
  await user.selectOptions(screen.getByLabelText('Turno do relatório'), '1º Turno');
  expect(screen.getByRole('button', { name: 'Exportar snapshot' })).toBeDisabled();
  await act(async () => pending.resolve({ ...snapshot(), filters: { shift: '1º Turno' } }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Exportar snapshot' })).toBeEnabled());
});

it('keeps initial loads and failed report validation blocked for export', async () => {
  const pending = deferred(); mocks.fetch.mockImplementationOnce(() => pending.promise); open();
  expect(screen.getByRole('button', { name: 'Exportar snapshot' })).toBeDisabled();
  await act(async () => pending.resolve(snapshot()));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Exportar snapshot' })).toBeEnabled());
  mocks.fetch.mockRejectedValue(new Error('Relatório indisponível'));
  await act(async () => client.invalidateQueries({ queryKey: ['report', 'production-analysis'] }));
  await screen.findByText(/Não foi possível carregar o relatório/);
  expect(screen.getByRole('button', { name: 'Exportar snapshot' })).toBeDisabled();
});
