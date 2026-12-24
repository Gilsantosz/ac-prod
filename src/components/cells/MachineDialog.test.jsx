import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), cellMode: vi.fn(), goal: vi.fn(), toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
import MachineDialog, { machineCapacity } from './MachineDialog';

const cells = [{ id: 'bordo', name: 'Bordo', sourceName: 'Bordo', hoursShift1: 8, hoursShift2: 7.3, hoursShift3: 6, goal_mode: 'cell' },
  { id: 'corte', name: 'Corte', sourceName: 'Corte', hoursShift1: 8, hoursShift2: 8, hoursShift3: 0 }];
const machines = [{ id: 'h1', name: 'Homag 1', cell_name: 'Bordo', metric_unit: 'metros', active: true }];
const goals = [['1º Turno', 800], ['2º Turno', 730], ['3º Turno', 600]].map(([shift, target]) => ({ id: shift, date: '2026-01-01', shift, machine_id: 'h1', cell_name: 'Bordo', metric_unit: 'meters', target, capacity: target * 1.2, nominal_capacity: target * 1.5 }));
const view = (props = {}) => render(<MemoryRouter><MachineDialog open onOpenChange={vi.fn()} cells={cells} machines={machines} goals={goals} canEdit
  createMachine={mocks.create} updateMachine={mocks.update} updateCellMode={mocks.cellMode} saveGoal={mocks.goal} onSaved={vi.fn()} {...props} /></MemoryRouter>);
beforeEach(() => { Object.values(mocks).forEach((fn) => typeof fn === 'function' && fn.mockReset()); mocks.create.mockResolvedValue({ id: 'new' }); mocks.update.mockResolvedValue({ id: 'h1' }); mocks.toast.error.mockReset(); });

describe('cadastro único de máquina', () => {
  it('calcula por hora a partir da meta vigente do turno', () => {
    expect(machineCapacity(machines[0], cells[0], goals).perHour).toEqual({ target: 100, capacity: 120, nominal: 150 });
    expect(machineCapacity({ id: 'x' }, cells[0], goals).configured).toBe(false);
  });

  it('cadastra a máquina na célula com capacidade, mostra o efeito na meta e grava os turnos', async () => {
    view({ defaultCell: 'Bordo' });
    expect(screen.getByLabelText('Célula da máquina')).toHaveValue('Bordo');
    fireEvent.change(screen.getByLabelText('Máquina/Posto'), { target: { value: 'Homag 2' } });
    fireEvent.change(screen.getByLabelText('Unidade de produção da máquina'), { target: { value: 'metros' } });
    fireEvent.change(screen.getByLabelText('Capacidade nominal por hora'), { target: { value: '150' } });
    fireEvent.change(screen.getByLabelText('Capacidade real por hora'), { target: { value: '120' } });
    fireEvent.click(screen.getByRole('button', { name: 'Usar a capacidade real como meta' }));
    expect(screen.getByLabelText('Meta por hora')).toHaveValue(120);
    const table = screen.getByRole('table', { name: 'Valores por turno da máquina' });
    expect(within(table).getAllByText('876')).toHaveLength(2);
    expect(screen.getByLabelText('Meta da célula com as máquinas')).toHaveTextContent('Meta da célula: 1º 1.760 · 2º 1.606 · 3º 1.320 metros, a soma de quem produzir no turno.');
    fireEvent.click(screen.getByLabelText('Em paralelo: usar a soma das máquinas como meta da célula'));
    fireEvent.click(screen.getByRole('button', { name: 'Cadastrar' }));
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
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(mocks.toast.error).toHaveBeenCalledWith('A capacidade real não pode ser maior que a nominal.');
    expect(mocks.update).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Capacidade real por hora'), { target: { value: '120' } });
    fireEvent.change(screen.getByLabelText('Célula da máquina'), { target: { value: 'Corte' } });
    expect(screen.getByText(/sai de Bordo e vai para Corte/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith('h1', expect.objectContaining({ cell_name: 'Corte' })));
    expect(mocks.goal.mock.calls.map(([goal]) => [goal.shift, goal.target])).toEqual([['1º Turno', 800], ['2º Turno', 800]]);
  });

  it('salva só a identificação quando a capacidade fica em branco', async () => {
    view({ initial: { name: 'Stefani', unit: 'metros' }, defaultCell: 'Bordo' });
    expect(screen.getByLabelText('Máquina/Posto')).toHaveValue('Stefani');
    fireEvent.click(screen.getByRole('button', { name: 'Cadastrar' }));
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
    fireEvent.change(screen.getByLabelText('Máquina/Posto'), { target: { value: 'Homag 1A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith('h1', expect.objectContaining({ name: 'Homag 1A' })));
    expect(mocks.goal).not.toHaveBeenCalled();
  });

  it('ao repetir depois de uma falha na meta, completa a máquina já criada sem duplicar', async () => {
    mocks.goal.mockRejectedValueOnce(new Error('falha de rede'));
    view({ defaultCell: 'Bordo' });
    fireEvent.change(screen.getByLabelText('Máquina/Posto'), { target: { value: 'Homag 3' } });
    fireEvent.change(screen.getByLabelText('Meta por hora'), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cadastrar' }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith('falha de rede'));
    fireEvent.click(screen.getByRole('button', { name: 'Cadastrar' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith('new', expect.objectContaining({ name: 'Homag 3' })));
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.goal.mock.calls.filter(([goal]) => goal.machine_id === 'new')).toHaveLength(4);
  });

  // Caso real da Embalagem em 24/12/2026: Separação → Montagem de módulo → Projepack, meta de 1.500 em cada turno.
  const hours = { source: 'capacidade', shift1: 7.75, shift2: 7.75, shift3: 0, base: { shift1: 7.75, shift2: 7.75, shift3: 7.75 } };
  const packaging = { id: 'emb', name: 'Embalagem', sourceName: 'Embalagem', hoursShift1: 7.75, hoursShift2: 7.75, hoursShift3: 0, shift_hours: hours, goal_mode: 'cell' };
  const posts = ['Separação', 'Montagem de modulo', 'Projepack'].map((name, index) => ({ id: `p${index}`, name, cell_name: 'Embalagem', metric_unit: 'peças', active: true }));
  const postGoals = posts.flatMap(({ id }) => ['1º Turno', '2º Turno', '3º Turno'].map((shift) => ({ id: `${id}:${shift}`, date: '2026-12-24', shift, machine_id: id, cell_name: 'Embalagem', metric_unit: 'pieces', target: 1658.5, target_basis: 'hour' })));
  const cellGoals = ['1º Turno', '2º Turno'].map((shift) => ({ cell_name: 'Embalagem', shift, metric_unit: 'pieces', target: 1500 }));
  const embalagem = (props = {}) => view({ cells: [packaging], machines: posts, goals: postGoals, cellGoals, machine: posts[2], ...props });

  it('mostra as horas da Capacidade, com o turno desligado fora, e o link para mudar', () => {
    embalagem();
    const table = screen.getByRole('table', { name: 'Valores por turno da máquina' });
    expect(within(table).getAllByText('7,75h')).toHaveLength(2);
    expect(within(table).getByText('Turno inativo').closest('tr')).toHaveTextContent('3º TurnoTurno inativo———');
    expect(screen.getByLabelText('Meta por hora')).toHaveValue(214);
    expect(screen.getByRole('link', { name: 'Capacidade > Configurar > Turnos' })).toHaveAttribute('href', '/capacidade-turno?aba=configurar');
  });

  it('postos em sequência: a meta é a da célula, sem multiplicar, e grava 1.500 exatos por turno', async () => {
    embalagem();
    expect(screen.getByLabelText('Em sequência: vale a meta da célula')).toBeChecked();
    expect(screen.getByLabelText('Meta própria da célula')).toHaveTextContent('Meta da célula: 1º 1.500 · 2º 1.500 peças, a mesma em cada posto. Não soma.');
    expect(screen.getByLabelText('Meta da célula com as máquinas')).toHaveTextContent('1º 4.975,5 · 2º 4.975,5 peças');
    expect(screen.getByText(/conta três vezes/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Usar a meta da célula (1º 1.500 · 2º 1.500)' }));
    expect(screen.getByLabelText('Meta por hora')).toHaveValue(193.55);
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(mocks.goal).toHaveBeenCalledTimes(2));
    expect(mocks.goal.mock.calls.map(([goal]) => [goal.shift, goal.target, goal.target_basis])).toEqual([['1º Turno', 1500, 'shift'], ['2º Turno', 1500, 'shift']]);
    expect(mocks.cellMode).not.toHaveBeenCalled();
  });

  it('mudar a capacidade não mexe na meta fixa do turno; meta digitada por hora vale também para o turno desligado', async () => {
    const fixed = postGoals.filter((goal) => goal.machine_id === 'p2' && goal.shift !== '3º Turno').map((goal) => ({ ...goal, target: 1500, target_basis: 'shift' }));
    const { unmount } = embalagem({ goals: fixed });
    fireEvent.change(screen.getByLabelText('Capacidade real por hora'), { target: { value: '300' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(mocks.goal).toHaveBeenCalled());
    expect(mocks.goal.mock.calls.slice(0, 2).map(([goal]) => [goal.shift, goal.target, goal.capacity, goal.target_basis])).toEqual([['1º Turno', 1500, 2325, 'shift'], ['2º Turno', 1500, 2325, 'shift']]);
    unmount(); mocks.goal.mockClear();
    embalagem();
    fireEvent.change(screen.getByLabelText('Meta por hora'), { target: { value: '200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(mocks.goal).toHaveBeenCalledTimes(3));
    expect(mocks.goal.mock.calls.map(([goal]) => [goal.shift, goal.target, goal.target_basis])).toEqual([['1º Turno', 1550, 'hour'], ['2º Turno', 1550, 'hour'], ['3º Turno', 1550, 'hour']]);
  });

  it('mover o posto para outra célula com as mesmas horas mantém a meta dele', async () => {
    embalagem({ cells: [packaging, { ...packaging, id: 'sep', name: 'Separação', sourceName: 'Separação' }] });
    fireEvent.change(screen.getByLabelText('Célula da máquina'), { target: { value: 'Separação' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith('p2', expect.objectContaining({ cell_name: 'Separação' })));
    expect(mocks.goal).not.toHaveBeenCalled();
  });
});
