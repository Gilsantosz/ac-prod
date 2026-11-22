import { supabase } from '@/lib/supabaseClient';
import { isScheduled, normalizeDashboardProduction } from '@/lib/dashboardGoalAnalysis';
import { getUnitLabel, normalizeProductionUnit } from '@/lib/productionUnitRules';
import { ratio } from '@/lib/operationalAnalysis';

// Metas por máquina: tabela própria (production_machine_goals), com a mesma vigência
// das metas da célula. Nunca gravadas em production_daily_goals, para que as telas
// que leem a meta da célula não a contem duas vezes.
const PAGE_SIZE = 1000;
const SELECT = 'id,date,shift,machine_id,cell_name,metric_unit,target,capacity,nominal_capacity,updated_at,machine:production_machines(name,active)';
const text = (value) => String(value ?? '').trim().replace(/\s+/g, ' ');
const key = (value) => text(value).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export async function fetchMachineGoals({ endDate, cellNames, signal, assertScope } = {}) {
  if (cellNames?.length === 0) return [];
  const rows = [];
  let after = null;
  // Keyset por id (cada linha lida uma vez); a ordem de vigência é reaplicada no fim.
  for (;;) {
    assertScope?.(); signal?.throwIfAborted();
    let query = supabase.from('production_machine_goals').select(SELECT);
    if (endDate) query = query.lt('date', endDate);
    if (cellNames) query = query.in('cell_name', [...new Set(cellNames.map(text))]);
    if (after !== null) query = query.gt('id', after);
    query = query.order('id', { ascending: true }).limit(PAGE_SIZE);
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    assertScope?.(); signal?.throwIfAborted();
    // Antes da migração a tabela não existe: o Painel segue só com as metas da célula.
    if (error) { if (error.code === '42P01' || /production_machine_goals/.test(error.message || '')) return []; throw error; }
    const page = data || [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
    after = page[page.length - 1].id;
  }
  const cmp = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
  const byDate = (a, b) => cmp(String(a.date ?? ''), String(b.date ?? '')) || cmp(String(a.id ?? ''), String(b.id ?? ''));
  return rows.sort(byDate);
}

const optionalPositive = (value) => value === '' || value == null ? null : Number(value);

/** capacity = capacidade real esperada no turno; nominal_capacity = capacidade de catálogo. */
export async function saveMachineGoal({ date, shift, machine_id, metric_unit, target, capacity, nominal_capacity }) {
  const unit = normalizeProductionUnit(metric_unit);
  const { data, error } = await supabase.from('production_machine_goals')
    .upsert({ date, shift, machine_id, cell_name: '-', metric_unit: unit, target: Number(target),
      capacity: optionalPositive(capacity), nominal_capacity: optionalPositive(nominal_capacity) },
    { onConflict: 'date,shift,machine_id,metric_unit' })
    .select(SELECT).single();
  if (error) throw error;
  return data;
}

export async function deleteMachineGoal(id) {
  const { error } = await supabase.from('production_machine_goals').delete().eq('id', id);
  if (error) throw error;
}

/** Última revisão por máquina/turno até a data (troca de unidade encerra a anterior). */
export function effectiveMachineGoals(goals = [], date) {
  const latest = new Map();
  for (const goal of goals) {
    if (!goal?.machine_id || !goal.date || goal.date > date) continue;
    const id = JSON.stringify([goal.machine_id, text(goal.shift)]);
    const current = latest.get(id);
    if (!current || goal.date > current.date || (goal.date === current.date && String(goal.updated_at || '') > String(current.updated_at || ''))) latest.set(id, goal);
  }
  return [...latest.values()].filter((goal) => Number.isFinite(Number(goal.target)) && Number(goal.target) >= 0);
}

const datesBetween = (from, toExclusive) => {
  const dates = [];
  for (let day = new Date(`${from}T12:00:00Z`); day.toISOString().slice(0, 10) < toExclusive && dates.length < 400; day.setUTCDate(day.getUTCDate() + 1)) dates.push(day.toISOString().slice(0, 10));
  return dates;
};

/** Célula sem meta própria no turno passa a usar a soma das metas das suas máquinas
 * (mesma unidade). Meta da célula, quando existe, continua valendo. */
//
// Células no modo 'machines' (cells.goal_mode) ignoram a meta própria: a meta do
// turno é a soma das máquinas que tiveram produção apontada nele. Máquina sem
// produção no turno fica inativa e não entra na meta da célula.
export function withMachineGoalFallback(cellGoals = [], machineGoals = [], range, { cells = [], entries = [] } = {}) {
  // Célula no modo por máquinas sem nenhuma meta de máquina continua com a meta própria
  // (trocar o modo antes de cadastrar as máquinas não deixa a célula sem meta).
  const withMachineGoals = new Set(machineGoals.map((goal) => key(goal.cell_name)));
  const byMachines = new Set(cells.filter((cell) => cell?.goal_mode === 'machines' && withMachineGoals.has(key(cell.name))).map((cell) => key(cell.name)));
  const ownGoals = byMachines.size ? cellGoals.filter((goal) => !byMachines.has(key(goal.cell_name || goal.cell))) : cellGoals;
  if (!machineGoals.length || !range?.startDate || !range?.endDate) return ownGoals;
  const producing = new Set(normalizeDashboardProduction(entries).filter((entry) => entry.machine_id && Number(entry.produced) > 0)
    .map((entry) => JSON.stringify([entry.machine_id, entry.date, text(entry.shift)])));
  const synthetic = [];
  for (const date of datesBetween(range.startDate, range.endDate)) {
    const groups = new Map();
    for (const goal of effectiveMachineGoals(machineGoals, date)) {
      if (byMachines.has(key(goal.cell_name)) && !producing.has(JSON.stringify([goal.machine_id, date, text(goal.shift)]))) continue;
      const id = JSON.stringify([key(goal.cell_name), text(goal.shift), goal.metric_unit]);
      const group = groups.get(id) || { cell_name: text(goal.cell_name), shift: text(goal.shift), metric_unit: goal.metric_unit, target: 0, capacity: 0, machines: 0 };
      group.target += Number(goal.target); group.capacity += Number(goal.capacity) || 0; group.machines += 1;
      groups.set(id, group);
    }
    for (const group of groups.values()) {
      const cellGoal = ownGoals.filter((goal) => goal.date <= date && key(goal.cell_name || goal.cell) === key(group.cell_name) && text(goal.shift) === group.shift);
      if (cellGoal.length) continue;
      synthetic.push({ id: `machines:${group.cell_name}:${group.shift}:${group.metric_unit}:${date}`, date, shift: group.shift,
        cell_name: group.cell_name, metric_unit: group.metric_unit, target: group.target, capacity: group.capacity || null,
        updated_at: `${date}T00:00:00Z`, from_machines: group.machines });
    }
  }
  return synthetic.length ? [...ownGoals, ...synthetic] : ownGoals;
}

/** Atingimento por máquina: lançamentos com a máquina informada × meta vigente da
 * máquina no turno, em dias úteis do calendário. Baixas sem máquina não entram. */
export function buildMachineGoalAnalysis(entries = [], machineGoals = [], { period, calendar = [], machines = [], filters = {} } = {}) {
  if (!period?.from || !period?.to || !machineGoals.length) return [];
  const names = new Map(machines.map((machine) => [machine.id, machine.name]));
  const rows = new Map();
  const production = normalizeDashboardProduction(entries).filter((entry) => entry.machine_id && entry.date >= period.from && entry.date <= period.to);
  for (const date of datesBetween(period.from, nextDay(period.to))) {
    for (const goal of effectiveMachineGoals(machineGoals, date)) {
      if (filters.shift && filters.shift !== 'all' && text(goal.shift) !== text(filters.shift)) continue;
      if (filters.cell && filters.cell !== 'all' && key(goal.cell_name) !== key(filters.cell)) continue;
      const id = JSON.stringify([goal.machine_id, goal.metric_unit]);
      const row = rows.get(id) || { machine_id: goal.machine_id, machine_name: names.get(goal.machine_id) || goal.machine?.name || 'Máquina', cell: text(goal.cell_name),
        metric_unit: goal.metric_unit, unitLabel: getUnitLabel(goal.metric_unit), produced: 0, target: 0, capacity: 0, nominal_capacity: 0, shifts: 0 };
      if (isScheduled(date, goal.cell_name, goal.shift, calendar, '')) {
        row.target += Number(goal.target); row.capacity += Number(goal.capacity) || 0; row.nominal_capacity += Number(goal.nominal_capacity) || 0; row.shifts += 1;
        row.produced += production.filter((entry) => entry.date === date && entry.machine_id === goal.machine_id
          && text(entry.shift) === text(goal.shift) && entry.metric_unit === goal.metric_unit).reduce((sum, entry) => sum + entry.produced, 0);
      }
      rows.set(id, row);
    }
  }
  // Sem produção no recorte, a máquina fica inativa (não soma na meta da célula por máquinas).
  return [...rows.values()].map((row) => ({ ...row, capacity: row.capacity || null, nominal_capacity: row.nominal_capacity || null, status: row.produced > 0 ? 'active' : 'inactive',
    capacityUse: row.shifts && row.capacity ? ratio(row.produced, row.capacity) : null,
    attainment: row.shifts ? ratio(row.produced, row.target) : null }))
    .sort((a, b) => a.cell.localeCompare(b.cell, 'pt-BR') || a.machine_name.localeCompare(b.machine_name, 'pt-BR'));
}

function nextDay(date) {
  const day = new Date(`${date}T12:00:00Z`); day.setUTCDate(day.getUTCDate() + 1); return day.toISOString().slice(0, 10);
}

/** Meta e capacidades da máquina no dia: soma dos turnos com meta vigente, na unidade da linha. */
export function machineDayGoal(goals = [], machineId, metricUnit, date, shifts) {
  if (!machineId) return null;
  const unit = normalizeProductionUnit(metricUnit);
  const current = effectiveMachineGoals(goals, date).filter((goal) => goal.machine_id === machineId
    && normalizeProductionUnit(goal.metric_unit) === unit && (!shifts || shifts.includes(text(goal.shift))));
  if (!current.length) return null;
  const sum = (field) => current.every((goal) => Number(goal[field]) > 0) ? current.reduce((total, goal) => total + Number(goal[field]), 0) : null;
  return { target: current.reduce((total, goal) => total + Number(goal.target), 0), capacity: sum('capacity'), nominal_capacity: sum('nominal_capacity'), shifts: current.length };
}
