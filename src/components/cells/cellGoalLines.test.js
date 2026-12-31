import { describe, expect, it } from 'vitest';
import { cellGoalCounts, cellGoalLines } from './cellGoalLines';

const hours = { hoursShift1: 7.75, hoursShift2: 7.75, hoursShift3: 0 };
const cells = [
  { id: 'c1', name: 'Marcenaria', active: true, goal_mode: 'machines', ...hours },
  { id: 'c2', name: 'Embalagem', active: true, goal_mode: 'cell', ...hours },
  { id: 'c3', name: 'Furação', active: true, goal_mode: 'cell', ...hours },
  { id: 'c4', name: 'Capas', active: false, goal_mode: 'cell', ...hours },
];
const machines = [{ id: 'm1', name: 'Bancada 1', cell_name: 'Marcenaria', metric_unit: 'peças', active: true }];
const machineGoal = (date, target) => ({ id: date, machine_id: 'm1', shift: '1º Turno', target, metric_unit: 'pieces', date });
const goals = [{ cell_name: 'Embalagem', shift: '1º Turno', target: 1500, metric_unit: 'pieces' }];

describe('metas da célula no dia', () => {
  it('célula com a meta formada pelas máquinas não aparece como "sem meta"', () => {
    expect(cellGoalCounts(cells, { goals, machines, machineGoals: [machineGoal('2026-01-01', 90)], date: '2026-02-01' }))
      .toEqual({ activeCells: 3, activeGoals: 2, missingCells: ['Furação'], summedCells: ['Marcenaria'] });
  });

  it('a soma das máquinas acompanha o dia escolhido, e não o dia de hoje', () => {
    const history = [machineGoal('2026-01-01', 90), machineGoal('2026-02-10', 120)];
    expect(cellGoalLines(cells[0], [], machines, history, { date: '2026-02-01' })).toEqual({ lines: ['1º 90 peças'], count: 1, summed: true });
    expect(cellGoalLines(cells[0], [], machines, history, { date: '2026-02-10' }).lines).toEqual(['1º 120 peças']);
    expect(cellGoalLines(cells[0], [], machines, history, { date: '2025-12-31' }).lines).toEqual([]);
  });

  it('o filtro de turno vale para as contas', () => {
    expect(cellGoalCounts(cells, { goals, machines, machineGoals: [], shift: '2º Turno', date: '2026-02-01' }))
      .toEqual({ activeCells: 3, activeGoals: 0, missingCells: ['Marcenaria', 'Embalagem', 'Furação'], summedCells: [] });
  });
});
