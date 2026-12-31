import { hoursFromCapacity } from '@/lib/machineGoals';
import { getCanonicalCellKey } from '@/lib/productionStagePolicyService';
import { getUnitLabel, normalizeProductionUnit } from '@/lib/productionUnitRules';
import { fmtNumber, machineCapacity } from './MachineDialog';

/** Turno desligado em Capacidade > Configurar: sem horas e fora da meta do dia. */
export const shiftOff = (cell, value) => hoursFromCapacity(cell) && !(Number(cell[`hoursShift${value}`]) > 0);

// Meta própria por turno em uso, uma linha por unidade: "1º 1.500 · 2º 1.500 peças".
function ownGoals(cell, goals) {
  const byUnit = new Map();
  for (const goal of goals) {
    const index = /^\s*([123])/.exec(String(goal.shift || ''))?.[1];
    if (!index || !(Number(goal.target) > 0) || shiftOff(cell, index)) continue;
    const unit = getUnitLabel(normalizeProductionUnit(goal.metric_unit));
    byUnit.set(unit, [...(byUnit.get(unit) || []), [index, `${index}º ${fmtNumber(goal.target)}`]]);
  }
  return {
    count: [...byUnit.values()].reduce((sum, list) => sum + list.length, 0),
    lines: [...byUnit].map(([unit, list]) => `${list.sort((a, b) => a[0] - b[0]).map(item => item[1]).join(' · ')} ${unit}`),
  };
}

/** Metas da célula no dia, uma linha por unidade. Célula "por máquinas": a meta é a soma dos postos em uso,
 *  a mesma regra do Painel e da Capacidade. Sem meta de máquina nenhuma, continua valendo a meta própria. */
export function cellGoalLines(cell, goals, machines, machineGoals, { shift = 'all', date } = {}) {
  const fromMachines = cell.goal_mode !== 'machines' ? [] : [...machines.filter(machine => machine.active !== false).reduce((sums, machine) => {
    for (const item of machineCapacity(machine, cell, machineGoals, date).shifts) {
      if (item.target == null || (shift !== 'all' && item.shift !== shift)) continue;
      const id = `${item.shift}|${normalizeProductionUnit(machine.metric_unit)}`;
      sums.set(id, { shift: item.shift, metric_unit: machine.metric_unit, target: (sums.get(id)?.target || 0) + Number(item.target) });
    }
    return sums;
  }, new Map()).values()];
  return { ...ownGoals(cell, fromMachines.length ? fromMachines : goals), summed: fromMachines.length > 0 };
}

/** Indicadores do alto da tela, contados com a mesma regra da lista: célula com a meta formada pelas máquinas tem meta. */
export function cellGoalCounts(cells, { goals, machines, machineGoals, shift = 'all', date }) {
  const same = (record, cell) => getCanonicalCellKey(record) === getCanonicalCellKey(cell.name);
  const active = cells.filter(cell => cell.active !== false);
  const found = active.map(cell => ({ name: cell.name, ...cellGoalLines(cell,
    goals.filter(goal => same(goal.cell_name || goal.area_name, cell) && (shift === 'all' || goal.shift === shift)),
    machines.filter(machine => same(machine.cell_name, cell)), machineGoals, { shift, date }) }));
  const names = test => found.filter(test).map(cell => cell.name);
  const missingCells = names(cell => !cell.count);
  return { activeCells: active.length, activeGoals: active.length - missingCells.length, missingCells, summedCells: names(cell => cell.count && cell.summed) };
}
