import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), cellMode: vi.fn(), goal: vi.fn(), toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
import MachineDialog, { machineCapacity } from './MachineDialog';

const cells = [{ id: 'bordo', name: 'Bordo', sourceName: 'Bordo', hoursShift1: 8, hoursShift2: 7.3, hoursShift3: 6, goal_mode: 'cell' },
  { id: 'corte', name: 'Corte', sourceName: 'Corte', hoursShift1: 8, hoursShift2: 8, hoursShift3: 0 }];
const machines = [{ id: 'h1', name: 'Homag 1', cell_name: 'Bordo', metric_unit: 'metros', active: true }];
const goals = [['1º Turno', 800], ['2º Turno', 730], ['3º Turno', 600]].map(([shift, target]) => ({ id: shift, date: '2026-01-01', shift, machine_id: 'h1', cell_name: 'Bordo', metric_unit: 'meters', target, capacity: target * 1.2, nominal_capacity: target * 1.5 }));
const view = (props = {}) => render(<MachineDialog open onOpenChange={vi.fn()} cells={cells} machines={machines} goals={goals} canEdit
  createMachine={mocks.create} updateMachine={mocks.update} updateCellMode={mocks.cellMode} saveGoal={mocks.goal} onSaved={vi.fn()} {...props} />);
beforeEach(() => { Object.values(mocks).forEach((fn) => typeof fn === 'function' && fn.mockReset()); mocks.create.mockResolvedValue({ id: 'new' }); mocks.update.mockResolvedValue({ id: 'h1' }); mocks.toast.error.mockReset(); });

describe('cadastro único de máquina', () => {
  it('calcula por hora a partir da meta vigente do turno', () => {
    expect(machineCapacity(machines[0], cells[0], goals).perHour).toEqual({ target: 100, capacity: 120, nominal: 150 });
    expect(machineCapacity({ id: 'x' }, cells[0], goals).configured).toBe(false);
  });

  it('cadastra a máquina na célula com capacidade, mostra o efeito na meta e grava os turnos', async () => {
    view({ defaultCell: 'Bordo' });
    expect(screen.getByLabelText('Célula da máquina')).toHaveValue('Bordo');
    fireEvent.change(screen.getByLabelText('Nome da máquina'), { target: { value: 'Homag 2' } });
    fireEvent.change(screen.getByLabelText('Unidade de produção da máquina'), { target: { value: 'metros' } });
    fireEvent.change(screen.getByLabelText('Capacidade nominal por hora'), { target: { value: '150' } });
    fireEvent.change(screen.getByLabelText('Capacidade real por hora'), { target: { value: '120' } });
    fireEvent.click(screen.getByRole('button', { name: 'Usar a capacidade real como meta' }));
    expect(screen.getByLabelText('Meta por hora')).toHaveValue(120);
    const table = screen.getByRole('table', { name: 'Valores por turno da máquina' });
    expect(within(table).getAllByText('876')).toHaveLength(2);
    expect(screen.getByLabelText('Meta da célula com as máquinas')).toHaveTextContent('Soma das máquinas (2 ativas): 1º 1.760 · 2º 1.606 · 3º 1.320 metros');
    fireEvent.click(screen.getByLabelText('Usar a soma das máquinas como meta da célula'));
    fireEvent.click(screen.getByRole('button', { name: 'Cadastrar máquina' }));
    await waitFor(() => expect(mocks.cellMode).toHaveBeenCalledWith('bordo', { goal_mode: 'machines' }));
    expect(mocks.create).toHaveBeenCalledWith({ name: 'Homag 2', cell_name: 'Bordo', station_name: '', metric_unit: 'metros', active: true });
    expect(mocks.goal.mock.calls.map(([goal]) => [goal.machine_id, goal.shift, goal.metric_unit, goal.target, goal.capacity, goal.nominal_capacity])).toEqual([
      ['new', '1º Turno', 'meters', 960, 960, 1200], ['new', '2º Turno', 'meters', 876, 876, 1095], ['new', '3º Turno', 'meters', 720, 720, 900]]);
  });

  it('edita a máquina com valores por hora preenchidos, move de célula e recusa real acima da nominal', async () => {
    view({ machine: machines[0] });
    expect(screen.getByLabelText('Meta por hora')).toHaveValue(100);
    expect(screen.getByLabelText('Capacidade real por hora')).toHaveValue(120);
    fireEvent.change(screen.getByLabelText('Capacidade real por hora'), { target: { value: '200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar máquina' }));
    expect(mocks.toast.error).toHaveBeenCalledWith('A capacidade real não pode ser maior que a nominal.');
    expect(mocks.update).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Capacidade real por hora'), { target: { value: '120' } });
    fireEvent.change(screen.getByLabelText('Célula da máquina'), { target: { value: 'Corte' } });
    expect(screen.getByText(/será movida de Bordo para Corte/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Salvar máquina' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith('h1', expect.objectContaining({ cell_name: 'Corte' })));
    expect(mocks.goal.mock.calls.map(([goal]) => [goal.shift, goal.target])).toEqual([['1º Turno', 800], ['2º Turno', 800]]);
  });

  it('salva só a identificação quando a capacidade fica em branco', async () => {
    view({ initial: { name: 'Stefani', unit: 'metros' }, defaultCell: 'Bordo' });
    expect(screen.getByLabelText('Nome da máquina')).toHaveValue('Stefani');
    fireEvent.click(screen.getByRole('button', { name: 'Cadastrar máquina' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    expect(mocks.goal).not.toHaveBeenCalled();
    expect(mocks.cellMode).not.toHaveBeenCalled();
  });
  it('mantém metas diferentes por turno quando só a identificação muda', async () => {
    const uneven = [{ ...goals[0], target: 800 }, { ...goals[1], target: 400, capacity: 480, nominal_capacity: 600 }];
    view({ machine: machines[0], goals: uneven });
    const table = screen.getByRole('table', { name: 'Valores por turno da máquina' });
    expect(within(table).getByText('400')).toBeInTheDocument();
    expect(screen.getByText(/com ajuste por turno/)).toBeVisible();
    fireEvent.change(screen.getByLabelText('Nome da máquina'), { target: { value: 'Homag 1A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar máquina' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith('h1', expect.objectContaining({ name: 'Homag 1A' })));
    expect(mocks.goal).not.toHaveBeenCalled();
  });

  it('ao repetir depois de uma falha na meta, completa a máquina já criada sem duplicar', async () => {
    mocks.goal.mockRejectedValueOnce(new Error('falha de rede'));
    view({ defaultCell: 'Bordo' });
    fireEvent.change(screen.getByLabelText('Nome da máquina'), { target: { value: 'Homag 3' } });
    fireEvent.change(screen.getByLabelText('Meta por hora'), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cadastrar máquina' }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith('falha de rede'));
    fireEvent.click(screen.getByRole('button', { name: 'Cadastrar máquina' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith('new', expect.objectContaining({ name: 'Homag 3' })));
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.goal.mock.calls.filter(([goal]) => goal.machine_id === 'new')).toHaveLength(4);
  });
});
