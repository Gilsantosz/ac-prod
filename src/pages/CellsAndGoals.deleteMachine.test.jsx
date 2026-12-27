import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import CellsAndGoals from './CellsAndGoals';

const state = vi.hoisted(() => ({ update: vi.fn(), remove: vi.fn() }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'manager', role: 'manager', permissions: { view_cells: true, manage_cells: true } } }) }));
vi.mock('@/components/people/PeopleCoverageSummary', () => ({ default: () => null }));
vi.mock('@/components/daily/DailyGoalEditor', () => ({ default: () => null }));
vi.mock('@/components/monthlygoals/MonthlyGoalsManager', () => ({ default: () => null }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: () => ({ select: () => ({ order: async () => ({ data: [], error: null }) }) }), channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel: vi.fn() } }));
vi.mock('@/lib/cellsGoalsService', () => ({
  getCells: async () => [{ id: 'pack', name: 'Embalagem', active: true, hoursShift1: 8, hoursShift2: 8, hoursShift3: 6 }],
  getWorkstations: async () => [{ id: 'test', name: 'Teste', cell_name: 'Embalagem', active: true, metric_unit: 'pieces' }],
  getEffectiveProductionGoals: async () => [], getCellsGoalsSummary: async () => ({ totalCells: 1, totalMachines: 1 }),
  createCell: vi.fn(), updateCell: vi.fn(), deleteCell: vi.fn(), createWorkstation: vi.fn(),
  updateWorkstation: state.update, deleteWorkstation: state.remove, updateProductionGoal: vi.fn(), deleteProductionGoal: vi.fn(),
}));

beforeEach(() => { state.update.mockReset().mockResolvedValue({}); state.remove.mockReset().mockResolvedValue(true); });

async function openDelete() {
  const user = userEvent.setup();
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><CellsAndGoals /></MemoryRouter></QueryClientProvider>);
  await user.click(await screen.findByLabelText('Ações da máquina Teste'));
  await user.click(screen.getByRole('button', { name: 'Excluir máquina Teste em Embalagem' }));
  return { user, dialog: await screen.findByRole('alertdialog') };
}

describe('Exclusão de máquina', () => {
  it('avisa que as metas saem junto e só exclui depois de confirmar', async () => {
    const { user, dialog } = await openDelete();
    expect(dialog).toHaveTextContent('metas e capacidades cadastradas para ela são apagadas junto');
    expect(state.remove).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Excluir máquina' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(state.remove.mock.calls[0][0]).toBe('test');
  });
  it('cancelar não exclui', async () => {
    const { user, dialog } = await openDelete();
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(state.remove).not.toHaveBeenCalled();
  });
  it('com histórico, mostra os motivos e oferece desativar', async () => {
    state.remove.mockRejectedValue(Object.assign(new Error('em uso'), { name: 'MachineInUseError', reasons: ['production', 'operators'] }));
    const { user, dialog } = await openDelete();
    await user.click(within(dialog).getByRole('button', { name: 'Excluir máquina' }));
    expect(await within(dialog).findByText('Produção ou coletas registradas nela')).toBeInTheDocument();
    expect(within(dialog).getByText('Operadores vinculados, atuais ou antigos')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Desativar máquina' }));
    expect(state.update).toHaveBeenCalledWith('test', expect.objectContaining({ active: false }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
  });
});
