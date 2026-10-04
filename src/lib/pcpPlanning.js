import { normalizeProductionUnit } from './productionUnitRules';

/** Cell capacity belongs to a cell/shift, never duplicated for each machine. */
export function assessPlanningLoad(tasks = [], stations = [], goals = []) {
  const groups = new Map();
  for (const task of tasks) {
    const station = stations.find(s => s.id === task.machineId);
    if (!station) continue;
    const unit = normalizeProductionUnit(task.unit);
    const key = JSON.stringify([task.date || '', station.cell_name, task.shift, unit]);
    if (!groups.has(key)) groups.set(key, { key, date: task.date || '', cell: station.cell_name, shift: task.shift, unit, quantity: 0, tasks: [] });
    const row = groups.get(key);
    row.quantity += Number(task.quantity) || 0; row.tasks.push(task);
  }
  return [...groups.values()].map(row => {
    const matching = goals.filter(g => (!row.date || !g.effective_date || g.effective_date === row.date)
      && g.cell_name === row.cell && g.shift === row.shift && normalizeProductionUnit(g.metric_unit) === row.unit);
    const capacity = matching.length === 1 && Number(matching[0].capacity) > 0 ? Number(matching[0].capacity) : null;
    return { ...row, capacity, utilization: capacity ? row.quantity / capacity * 100 : null,
      excess: capacity ? Math.max(0, row.quantity - capacity) : null,
      reason: capacity ? null : 'Capacidade nominal ausente ou ambígua para esta célula, turno e unidade.' };
  });
}
