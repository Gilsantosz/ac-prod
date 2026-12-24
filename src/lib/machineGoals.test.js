import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
import { buildMachineGoalAnalysis, cellShiftHours, effectiveMachineGoals, hoursFromCapacity, withMachineGoalFallback } from './machineGoals';
import { buildDashboardGoalAnalysis } from './dashboardGoalAnalysis';

const homag = 'm-homag', nanxing = 'm-nanxing';
const mgoal = (patch = {}) => ({ id: `${patch.machine_id || homag}:${patch.date || '2026-11-01'}:${patch.shift || '1º Turno'}`, date: '2026-11-01', shift: '1º Turno',
  machine_id: homag, cell_name: 'Bordo', metric_unit: 'meters', target: 1200, capacity: 1500, machine: { name: 'Homag' }, ...patch });
const entry = (patch = {}) => ({ id: `e${Math.random()}`, date: '2026-11-13', cell: 'Bordo', shift: '1º Turno', metric_unit: 'meters', produced: 600, edge_meters: 600,
  target: 0, scrap: 0, downtime: 0, machine_id: homag, ...patch });
const period = { from: '2026-11-13', to: '2026-11-13' };

describe('metas por máquina', () => {
  it('usa a última revisão por máquina e turno até a data; troca de unidade encerra a anterior', () => {
    const goals = [mgoal(), mgoal({ date: '2026-11-10', target: 1400 }), mgoal({ date: '2026-11-20', target: 2000 }),
      mgoal({ machine_id: nanxing, date: '2026-11-05', metric_unit: 'pieces', target: 300 }), mgoal({ machine_id: nanxing, date: '2026-11-08', metric_unit: 'meters', target: 800 })];
    const current = effectiveMachineGoals(goals, '2026-11-13');
    expect(current.map((goal) => [goal.machine_id, goal.metric_unit, goal.target])).toEqual([[homag, 'meters', 1400], [nanxing, 'meters', 800]]);
  });
  it('calcula o atingimento de cada máquina só com a produção apontada nela, no turno da meta', () => {
    const goals = [mgoal({ target: 1200 }), mgoal({ machine_id: nanxing, target: 800, machine: { name: 'Nanxing' } })];
    const rows = buildMachineGoalAnalysis([entry(), entry({ produced: 300, edge_meters: 300 }), entry({ machine_id: nanxing, produced: 200, edge_meters: 200 }),
      entry({ shift: '2º Turno', produced: 999, edge_meters: 999 }), entry({ machine_id: null, produced: 500, edge_meters: 500 })], goals, { period });
    expect(rows.map((row) => [row.machine_name, row.produced, row.target, row.capacity, row.attainment])).toEqual([
      ['Homag', 900, 1200, 1500, 75], ['Nanxing', 200, 800, 1500, 25]]);
  });
  it('não aplica a meta da máquina em dia fora do calendário', () => {
    const saturday = { from: '2026-11-14', to: '2026-11-14' };
    const [row] = buildMachineGoalAnalysis([entry({ date: '2026-11-14' })], [mgoal()], { period: saturday });
    expect(row).toMatchObject({ shifts: 0, target: 0, attainment: null });
  });
  it('célula sem meta própria no turno usa a soma das metas das máquinas; meta da célula prevalece', () => {
    const range = { startDate: '2026-11-13', endDate: '2026-11-14' };
    const machineGoals = [mgoal({ target: 1200 }), mgoal({ machine_id: nanxing, target: 800 }), mgoal({ shift: '2º Turno', target: 1000 })];
    const cellGoals = [{ id: 'cell-2', date: '2026-07-27', cell_name: 'Bordo', shift: '2º Turno', metric_unit: 'meters', target: 2315 }];
    const goals = withMachineGoalFallback(cellGoals, machineGoals, range);
    expect(goals.filter((goal) => goal.from_machines).map((goal) => [goal.shift, goal.target, goal.capacity])).toEqual([['1º Turno', 2000, 3000]]);
    const analysis = buildDashboardGoalAnalysis([entry({ produced: 1500, edge_meters: 1500, machine_id: null })], goals, { period, validCells: ['Bordo'] });
    expect(analysis.units.find((unit) => unit.key === 'meters')).toMatchObject({ target: 2000 + 2315 });
  });
  it('sem metas por máquina, as metas da célula não mudam', () => {
    const cellGoals = [{ id: 'c', date: '2026-07-27', cell_name: 'Bordo', shift: '1º Turno', metric_unit: 'meters', target: 3000 }];
    expect(withMachineGoalFallback(cellGoals, [], { startDate: '2026-11-13', endDate: '2026-11-14' })).toBe(cellGoals);
  });
  it('célula no modo por máquinas soma só as máquinas que produziram no turno e ignora a meta própria', () => {
    const range = { startDate: '2026-11-13', endDate: '2026-11-14' };
    const machineGoals = [mgoal({ target: 1200 }), mgoal({ machine_id: nanxing, target: 800 }), mgoal({ shift: '2º Turno', target: 1000 })];
    const cellGoals = [{ id: 'cell-1', date: '2026-07-27', cell_name: 'Bordo', shift: '1º Turno', metric_unit: 'meters', target: 9999 },
      { id: 'corte', date: '2026-07-27', cell_name: 'Corte', shift: '1º Turno', metric_unit: 'sheets', target: 50 }];
    const cells = [{ name: 'Bordo ', goal_mode: 'machines' }, { name: 'Corte', goal_mode: 'cell' }];
    const goals = withMachineGoalFallback(cellGoals, machineGoals, range, { cells, entries: [entry({ produced: 300, edge_meters: 300 }), entry({ machine_id: nanxing, produced: 0, edge_meters: 0 })] });
    expect(goals.some((goal) => goal.id === 'cell-1')).toBe(false);
    expect(goals.some((goal) => goal.id === 'corte')).toBe(true);
    expect(goals.filter((goal) => goal.from_machines).map((goal) => [goal.shift, goal.target, goal.from_machines])).toEqual([['1º Turno', 1200, 1]]);
    expect(withMachineGoalFallback(cellGoals, machineGoals, range, { cells, entries: [] }).filter((goal) => goal.cell_name === 'Bordo')).toEqual([]);
    const rows = buildMachineGoalAnalysis([entry({ produced: 300, edge_meters: 300 })], machineGoals, { period });
    expect(rows.map((row) => [row.machine_id, row.status])).toEqual([[homag, 'active'], [nanxing, 'inactive']]);
  });
  it('célula no modo por máquinas sem nenhuma meta de máquina mantém a meta própria', () => {
    const cellGoals = [{ id: 'bordo', date: '2026-07-27', cell_name: 'Bordo', shift: '1º Turno', metric_unit: 'meters', target: 5976 }];
    const range = { startDate: '2026-11-13', endDate: '2026-11-14' };
    expect(withMachineGoalFallback(cellGoals, [], range, { cells: [{ name: 'Bordo', goal_mode: 'machines' }] })).toEqual(cellGoals);
    expect(withMachineGoalFallback(cellGoals, [mgoal({ cell_name: 'Corte', machine_id: 'c1' })], range, { cells: [{ name: 'Bordo', goal_mode: 'machines' }] }).some((goal) => goal.id === 'bordo')).toBe(true);
  });
  it('turno desligado na Capacidade não ganha meta pela soma das máquinas, a não ser que tenha produção', () => {
    const range = { startDate: '2026-11-13', endDate: '2026-11-14' };
    const cells = [{ name: 'Bordo', shift_hours: { source: 'capacidade', shift1: 7.75, shift2: 7.75, shift3: 0 } }];
    const machineGoals = [mgoal({ target: 1000 }), mgoal({ shift: '3º Turno', target: 1284 }), mgoal({ machine_id: nanxing, shift: '3º Turno', target: 1284 })];
    const shifts = (options) => withMachineGoalFallback([], machineGoals, range, { cells, ...options }).map((goal) => [goal.shift, goal.target]);
    expect(shifts()).toEqual([['1º Turno', 1000]]);
    expect(shifts({ entries: [entry({ shift: '3º Turno' })] })).toEqual([['1º Turno', 1000], ['3º Turno', 2568]]);
    expect(withMachineGoalFallback([], machineGoals, range).map((goal) => goal.shift)).toEqual(['1º Turno', '3º Turno']);
    const [row] = buildMachineGoalAnalysis([entry()], machineGoals, { period, cells });
    expect(row).toMatchObject({ target: 1000, shifts: 1 });
  });
  it('lê as horas da célula nos dois formatos e sabe quando vêm da Capacidade', () => {
    expect(cellShiftHours({ shift_hours: { shift1: 7.75, shift3: 0 } }, '1º Turno')).toBe(7.75);
    expect(cellShiftHours({ shift_hours: { shift1: 7.75, shift3: 0 } }, '3º Turno')).toBe(0);
    expect(cellShiftHours({ shift_hours: { shift1: 7.75 } }, '2º Turno')).toBeNull();
    expect(cellShiftHours({ hoursShift2: 7.3 }, '2º Turno')).toBe(7.3);
    expect(cellShiftHours(undefined, '1º Turno')).toBeNull();
    expect([hoursFromCapacity({ shift_hours: { source: 'capacidade' } }), hoursFromCapacity({ shift_hours: { shift1: 8 } })]).toEqual([true, false]);
  });
});
