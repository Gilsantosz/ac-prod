import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
const mocks = vi.hoisted(() => ({ save: vi.fn(), toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/lib/cellsGoalsService', () => ({ getWorkstations: async () => [{ id: 'h1', name: 'Homag 1', cell_name: 'Bordo', metric_unit: 'metros', active: true }] }));
vi.mock('@/lib/machineGoals', async (importOriginal) => ({ ...await importOriginal(), saveMachineGoal: mocks.save,
  fetchMachineGoals: async () => [{ id: 'g', date: '2026-11-01', shift: '1º Turno', machine_id: 'h1', cell_name: 'Bordo', metric_unit: 'meters', target: 900, capacity: 1000, nominal_capacity: 1200, machine: { name: 'Homag 1' } }] }));
import MachineGoalEditor from './MachineGoalEditor';

const view = () => render(<QueryClientProvider client={new QueryClient()}><MachineGoalEditor canEdit /></QueryClientProvider>);
beforeEach(() => { mocks.save.mockReset().mockResolvedValue({}); Object.values(mocks.toast).forEach((fn) => fn.mockReset()); });
describe('capacidade nominal e real por máquina', () => {
  it('lista e salva meta, capacidade nominal e real', async () => {
    view();
    expect(await screen.findByText('1.200')).toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText('Máquina'), { target: { value: 'h1' } });
    fireEvent.change(screen.getByLabelText('Meta'), { target: { value: '900' } });
    fireEvent.change(screen.getByLabelText('Capacidade nominal'), { target: { value: '1200' } });
    fireEvent.change(screen.getByLabelText('Capacidade real'), { target: { value: '1300' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar meta da máquina' }));
    expect(mocks.toast.error).toHaveBeenCalledWith('A capacidade real não pode ser maior que a nominal.');
    expect(mocks.save).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Capacidade real'), { target: { value: '1000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar meta da máquina' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ machine_id: 'h1', metric_unit: 'meters', target: '900', capacity: '1000', nominal_capacity: '1200' })));
  });
});
