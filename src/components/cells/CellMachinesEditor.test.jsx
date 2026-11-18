import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
const mocks = vi.hoisted(() => ({ save: vi.fn(), create: vi.fn(), update: vi.fn(), goals: [] }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('@/lib/cellsGoalsService', () => ({ createWorkstation: mocks.create, updateWorkstation: mocks.update }));
vi.mock('@/lib/machineGoals', async (importOriginal) => ({ ...await importOriginal(), saveMachineGoal: mocks.save, fetchMachineGoals: async () => mocks.goals }));
import CellMachinesEditor, { perShiftValues } from './CellMachinesEditor';

const cell = { id: 'bordo', name: 'Bordo', hoursShift1: 8, hoursShift2: 7.3, hoursShift3: 6 };
const machines = [{ id: 'h1', name: 'Homag 1', cell_name: 'Bordo ', metric_unit: 'metros', active: true }, { id: 'b1', name: 'Biesse 1', cell_name: 'Corte', metric_unit: 'chapas', active: true }];
const view = (onChanged = vi.fn()) => render(<QueryClientProvider client={new QueryClient()}><CellMachinesEditor cell={cell} machines={machines} canEdit onChanged={onChanged} /></QueryClientProvider>);
beforeEach(() => {
  Object.values(mocks).forEach((fn) => typeof fn === 'function' && fn.mockReset().mockResolvedValue({}));
  mocks.goals = [{ id: 'g', date: '2026-01-01', shift: '1º Turno', machine_id: 'h1', cell_name: 'Bordo', metric_unit: 'meters', target: 800, capacity: 960, nominal_capacity: 1200 }];
});

describe('máquinas no modal da célula', () => {
  it('converte o valor por hora para cada turno pelas horas da célula', () => {
    expect(perShiftValues(cell, '100').map((item) => item.value)).toEqual([800, 730, 600]);
    expect(perShiftValues(cell, '').map((item) => item.value)).toEqual([null, null, null]);
  });

  it('mostra a máquina da célula com valores por hora e salva meta e capacidades nos três turnos', async () => {
    view();
    await waitFor(() => expect(screen.getByLabelText('Meta por hora de Homag 1')).toHaveValue(100));
    const row = screen.getByRole('listitem', { name: 'Máquina Homag 1' });
    expect(within(row).getByLabelText('Capacidade real por hora de Homag 1')).toHaveValue(120);
    expect(within(row).getByLabelText('Capacidade nominal por hora de Homag 1')).toHaveValue(150);
    fireEvent.change(within(row).getByLabelText('Meta por hora de Homag 1'), { target: { value: '110' } });
    fireEvent.click(within(row).getByRole('button', { name: 'Salvar máquina' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(3));
    expect(mocks.save.mock.calls.map(([goal]) => [goal.shift, goal.metric_unit, goal.target, goal.capacity, goal.nominal_capacity])).toEqual([
      ['1º Turno', 'meters', 880, 960, 1200], ['2º Turno', 'meters', 803, 876, 1095], ['3º Turno', 'meters', 660, 720, 900]]);
    expect(screen.queryByRole('listitem', { name: 'Máquina Biesse 1' })).toBeNull();
  });

  it('vincula máquina de outra célula e cadastra as do relatório manual e novas', async () => {
    const onChanged = vi.fn();
    view(onChanged);
    fireEvent.change(screen.getByLabelText('Vincular máquina a Bordo'), { target: { value: 'b1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Vincular' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith('b1', expect.objectContaining({ name: 'Biesse 1', cell_name: 'Bordo' })));
    fireEvent.click(screen.getByRole('button', { name: 'Stefani' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith({ name: 'Stefani', cell_name: 'Bordo', metric_unit: 'metros', active: true }));
    expect(screen.queryByRole('button', { name: 'Homag 1' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Nome da nova máquina em Bordo'), { target: { value: 'Homag 3' } });
    fireEvent.change(screen.getByLabelText('Unidade da nova máquina em Bordo'), { target: { value: 'meters' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cadastrar' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith({ name: 'Homag 3', cell_name: 'Bordo', metric_unit: 'metros', active: true }));
    expect(onChanged).toHaveBeenCalled();
  });
});
