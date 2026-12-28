import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import CellsAndGoals from './CellsAndGoals';

const state = vi.hoisted(() => ({ goal: null, update: vi.fn() }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'manager', role: 'manager', permissions: { view_cells: true, manage_cells: true } } }) }));
vi.mock('@/components/people/PeopleCoverageSummary', () => ({ default: () => null }));
vi.mock('@/components/daily/DailyGoalEditor', () => ({ default: () => null }));
vi.mock('@/components/monthlygoals/MonthlyGoalsManager', () => ({ default: () => null }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: () => ({ select: () => ({ order: async () => ({ data: [], error: null }) }) }), channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel: vi.fn() } }));
vi.mock('@/lib/cellsGoalsService', () => ({
  getCells: async () => [{ id: 'covers', name: 'Capas Fechadas', active: true }], getWorkstations: async () => [],
  getEffectiveProductionGoals: async () => [state.goal], getCellsGoalsSummary: async () => ({ totalCells: 1, totalMachines: 0 }),
  createCell: vi.fn(), updateCell: vi.fn(), deleteCell: vi.fn(), createWorkstation: vi.fn(), updateWorkstation: vi.fn(), deleteWorkstation: vi.fn(),
  updateProductionGoal: state.update, deleteProductionGoal: vi.fn(),
}));
// O Select do Radix não abre no jsdom: um select nativo basta para conferir o valor e as opções.
vi.mock('@/components/ui/select', () => ({
  Select: ({ value, onValueChange, children }) => <select value={value} onChange={(event) => onValueChange(event.target.value)}>{children}</select>,
  SelectTrigger: () => null, SelectValue: () => null, SelectContent: ({ children }) => <>{children}</>,
  SelectItem: ({ value, children }) => <option value={value}>{children}</option>,
}));

const open = async () => {
  const user = userEvent.setup();
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><CellsAndGoals /></MemoryRouter></QueryClientProvider>);
  await user.click(await screen.findByRole('tab', { name: /Metas Produtivas/i }));
  await user.click(await screen.findByRole('button', { name: /Editar meta de Capas Fechadas/ }));
  const dialog = await screen.findByRole('dialog');
  return { user, dialog, unit: within(dialog).getAllByRole('combobox').at(-1) };
};

describe('unidade no diálogo de editar meta', () => {
  beforeEach(() => {
    state.update.mockReset().mockResolvedValue({});
    state.goal = { id: 'goal', date: '2026-12-28', cell_name: 'Capas Fechadas', shift: '1º Turno', metric_unit: 'pieces', target: 20, capacity: 30 };
  });

  it('abre com a unidade da meta e grava volumes quando a pessoa troca, sem virar peças', async () => {
    const { user, dialog, unit } = await open();
    expect(unit).toHaveValue('peças');
    await user.selectOptions(unit, 'volumes');
    await user.click(within(dialog).getByRole('button', { name: /Salvar|Atualizar/ }));
    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1));
    expect(state.update).toHaveBeenCalledWith('goal', expect.objectContaining({ metric_unit: 'volumes', metric_unit_label: 'volumes', metric_name: 'Volumes fechados', target: 20 }));
  });

  it.each([['volumes', 'volumes'], ['covers', 'capas'], ['sheets', 'chapas'], ['meters', 'metros']])('meta em %s abre como %s', async (code, label) => {
    state.goal.metric_unit = code;
    expect((await open()).unit).toHaveValue(label);
  });
});
