import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import CellsAndGoals from './CellsAndGoals';

const state = vi.hoisted(() => ({ cells: vi.fn(), machines: vi.fn(), operators: [], machineGoals: [] }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'admin', role: 'admin', permissions: { view_cells: true, manage_cells: true } } }) }));
vi.mock('@/components/people/PeopleCoverageSummary', () => ({ default: () => null }));
vi.mock('@/components/daily/DailyGoalEditor', () => ({ default: () => null }));
vi.mock('@/components/daily/MachineGoalEditor', () => ({ default: () => null }));
vi.mock('@/components/monthlygoals/MonthlyGoalsManager', () => ({ default: () => null }));
vi.mock('@/lib/machineGoals', async (original) => ({ ...await original(), fetchMachineGoals: async () => state.machineGoals }));
vi.mock('@/lib/manualDailyReportService', () => ({ fetchTypedReportMachines: async () => [{ cell_name: 'Marcenaria', name: 'Bancada 9', unit: 'pieces' }] }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', async (original) => ({ ...await original(), getWorkspaceContext: () => ({ id: 'cs', name: 'CS', generation: 1 }) }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {
  from: () => ({ select: () => ({ order: async () => ({ data: state.operators, error: null }) }) }),
  channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel: vi.fn(),
} }));
vi.mock('@/lib/cellsGoalsService', async (original) => ({ ...await original(), getCells: state.cells, getWorkstations: state.machines,
  getEffectiveProductionGoals: async () => [], getCellsGoalsSummary: async () => ({ totalCells: 2, totalMachines: 1 }) }));

const hours = { hoursShift1: 8, hoursShift2: 8, hoursShift3: 8 };
const cells = [{ id: 'cut', name: 'Corte', active: true, goal_mode: 'cell', ...hours }, { id: 'wood', name: 'Marcenaria', active: true, goal_mode: 'machines', ...hours }];
const machines = [{ id: 'b1', name: 'Bancada 1', cell_name: 'Marcenaria', active: true, metric_unit: 'pieces' }];

beforeEach(() => {
  state.cells.mockReset().mockResolvedValue(cells);
  state.machines.mockReset().mockResolvedValue(machines);
  state.operators = [{ id: 'ana', name: 'Ana', shift: '1º Turno', active: true, cells: ['Corte'] }, { id: 'rui', name: 'Rui', shift: '1º Turno', active: true, cells: ['Marcenaria'] }];
  state.machineGoals = ['1º Turno', '2º Turno'].map((shift) => ({ id: shift, machine_id: 'b1', shift, target: 90, metric_unit: 'pieces', date: '2020-01-01' }));
});
const page = (address = '/') => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
  <MemoryRouter initialEntries={[address]}><CellsAndGoals /></MemoryRouter></QueryClientProvider>);
const figure = (label) => screen.getByText(label).closest('.cells-kpi-card');

describe('o que a tela afirma sobre o cadastro', () => {
  it('não diz que faltam máquinas do relatório enquanto o cadastro de máquinas não chegou', async () => {
    let arrive;
    state.machines.mockImplementation(() => new Promise((resolve) => { arrive = resolve; }));
    page();
    expect(await screen.findByText(/Carregando células e postos/)).toBeVisible();
    await waitFor(() => expect(arrive).toBeTypeOf('function'));
    expect(screen.queryByText(/ainda não está no cadastro/)).toBeNull();
    arrive(machines);
    expect(await screen.findByText(/1 máquina ou posto do relatório manual ainda não está no cadastro/)).toBeInTheDocument();
  });

  it('com as células fora do ar, não acusa os postos de estarem sem célula', async () => {
    state.cells.mockRejectedValue(new Error('sem rede'));
    page();
    expect(await screen.findByText(/Não foi possível carregar/)).toBeInTheDocument();
    expect(screen.queryByText(/célula não encontrada/i)).toBeNull();
    expect(screen.queryByText('Nenhuma célula encontrada')).toBeNull();
  });

  it('a meta somada das máquinas conta como meta, nos números do alto e nos cartões', async () => {
    page();
    await screen.findByRole('region', { name: 'Lista de células' });
    await waitFor(() => expect(figure('Com meta hoje')).toHaveTextContent('1'));
    expect(figure('Com meta hoje')).toHaveTextContent('Sem meta: Corte');
    fireEvent.click(screen.getByRole('button', { name: 'Cards' }));
    const card = await screen.findByRole('article', { name: 'Célula Marcenaria' });
    expect(within(card).getByText('Metas hoje').nextSibling).toHaveTextContent('2');
  });

  it('em outra data, lista e cartões mostram a mesma capacidade por hora, a do cadastro atual', async () => {
    const goal = (date, target, capacity) => ({ id: date, machine_id: 'b1', shift: '1º Turno', target, capacity, nominal_capacity: capacity, metric_unit: 'pieces', date });
    state.machineGoals = [goal('2020-01-01', 80, 160), goal('2024-01-01', 240, 400)];
    page('/?date=2021-06-01');
    fireEvent.click(await screen.findByRole('button', { name: /máquinas de Marcenaria$/ }));
    expect(await screen.findByTitle('Capacidade real / nominal por hora')).toHaveTextContent('50 / 50');
    fireEvent.click(screen.getByRole('button', { name: 'Cards' }));
    const card = await screen.findByRole('article', { name: 'Célula Marcenaria' });
    expect(within(card).getByText(/Real 50\/h, nominal 50\/h, meta 10\/h/)).toBeInTheDocument();
  });

  it('célula com a marca do setor no nome guardado aparece só com o nome, na lista, nos cartões e nos vínculos', async () => {
    state.cells.mockResolvedValue([{ ...cells[0], name: 'Corte ‹CS›' }]);
    state.operators = [{ id: 'ana', name: 'Ana', shift: '1º Turno', active: true, cells: ['Corte ‹CS›'] }];
    const { container } = page();
    expect(await screen.findByRole('button', { name: /máquinas de Corte$/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cards' }));
    expect(await screen.findByRole('article', { name: 'Célula Corte' })).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Vínculos' }), { button: 0 });
    expect(await screen.findByText('Ana')).toBeInTheDocument();
    expect(container.textContent).not.toContain('‹');
  });

  it('nos vínculos de uma célula, quem é de outra não aparece como sem célula', async () => {
    page('/?tab=links&cell=cut');
    expect(await screen.findByText('Ana')).toBeInTheDocument();
    expect(screen.queryByText('Rui')).toBeNull();
    expect(screen.queryByText('Sem célula ativa')).toBeNull();
  });
});
