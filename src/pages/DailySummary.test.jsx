import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/utils/renderWithProviders';
import DailySummary from './DailySummary';
import { fetchDailySummaryYearBounds, fetchProductionEntriesRange } from '@/lib/dailySummaryData';
import { fetchGoalProgressContext } from '@/lib/goalProgress';
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'test-manager', name: 'Gestor Teste', role: 'manager' } }) }));
vi.mock('@/hooks/useCells', () => ({ useCells: () => ({ activeCells: [{ id: 'a', name: 'Célula A' }, { id: 'b', name: 'Célula B' }] }) }));
vi.mock('@/lib/dailySummaryData', () => ({ fetchDailySummaryYearBounds: vi.fn(), fetchProductionEntriesRange: vi.fn() }));
vi.mock('@/lib/goalProgress', async importOriginal => ({ ...await importOriginal(), fetchGoalProgressContext: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/components/daily/SummaryKpis', () => ({ default: ({ summary }) => <div data-testid="summary-target">{summary.totalsByUnit.reduce((s, r) => s + (r.target || 0), 0)}</div> }));
vi.mock('@/components/daily/SummaryTable', () => ({ default: () => null }));
vi.mock('@/components/daily/DailyProductionMatrix', () => ({ default: () => null }));
vi.mock('@/components/daily/DailySummaryCharts', () => ({ default: () => null }));
vi.mock('@/components/daily/ExportDailyButton', () => ({ default: () => null }));
vi.mock('@/components/daily/CloseShiftButton', () => ({ default: () => null }));
const entries = [{ date: '2025-01-02', shift: '1º Turno', cell: 'Célula A', produced: 80, metric_unit: 'pieces' }];
const goals = [{ date: '2025-01-02', shift: '1º Turno', cell_name: 'Célula A', metric_unit: 'pieces', target: 100 }, { date: '2025-01-03', shift: '1º Turno', cell_name: 'Célula A', metric_unit: 'pieces', target: 150 }, { date: '2025-01-02', shift: '1º Turno', cell_name: 'Célula B', metric_unit: 'pieces', target: 500 }];
// Explicit calendar: a two-day year. Inheritance is checked independently.
const calendar = Array.from({ length: 365 }, (_, i) => { const date = new Date(Date.UTC(2025, 0, i + 1)).toISOString().slice(0, 10); return { date, is_workday: ['2025-01-02', '2025-01-03'].includes(date) }; });
describe('Resumo Diário com meta autoritativa', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    HTMLElement.prototype.hasPointerCapture = vi.fn(() => false); HTMLElement.prototype.setPointerCapture = vi.fn(); HTMLElement.prototype.releasePointerCapture = vi.fn();
    fetchDailySummaryYearBounds.mockResolvedValue({ oldestDate: '2024-01-01', newestDate: '2026-09-28' });
    fetchProductionEntriesRange.mockImplementation(async from => from === '2025-01-01' ? entries : []);
    fetchGoalProgressContext.mockImplementation(async from => ({ goals: from === '2025-01-01' ? goals : [], calendar }));
  });
  it('preserva ano completo, filtro de célula e atualiza meta sem repetir produção', async () => {
    const user = userEvent.setup(); renderWithProviders(<DailySummary />);
    await user.click(screen.getByRole('combobox', { name: 'Ano do resumo' })); await user.click(await screen.findByText('Ano completo · 2025'));
    await waitFor(() => expect(screen.getByTestId('summary-target')).toHaveTextContent('1250'));
    expect(fetchProductionEntriesRange).toHaveBeenCalledWith('2025-01-01', '2025-12-31', expect.objectContaining({ origin: 'all' }));
    expect(fetchGoalProgressContext).toHaveBeenCalledWith('2025-01-01', '2025-12-31', expect.anything());
    expect(screen.getByLabelText('Data do resumo')).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Filtrar por célula' })); await user.click(await screen.findByRole('menuitemcheckbox', {name:'Célula A'}));
    expect(screen.getByTestId('summary-target')).toHaveTextContent('250');
    const calls = fetchProductionEntriesRange.mock.calls.length;
    fetchGoalProgressContext.mockResolvedValue({ goals: [{ ...goals[0], target: 200 }], calendar });
    await user.click(screen.getByRole('button', { name: 'Atualizar dados' }));
    await waitFor(() => expect(screen.getByTestId('summary-target')).toHaveTextContent('400'));
    expect(fetchProductionEntriesRange.mock.calls.length).toBeGreaterThan(calls);
  });
});
