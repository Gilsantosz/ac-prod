import { supabase } from '@/lib/supabaseClient';
import { getCanonicalCellKey } from '@/lib/productionStagePolicyService';
import { fetchProductionGoalHistory, selectEffectiveGoalRows } from '@/lib/productionGoalTimeline';
import { friendlyErrorMessage } from '@/lib/friendlyErrors';

/**
 * Service de gerenciamento de Células, Máquinas/Postos e Metas.
 * Encapsula todas as operações no Supabase.
 */

// ─── CÉLULAS ─────────────────────────────────────────────────────────────────

export async function getCells() {
  const { data, error } = await supabase
    .from('cells')
    .select('*')
    .order('name');
  if (error) throw error;
  
  // Normaliza shift_hours para o formato esperado pelo frontend
  return (data || []).map(row => {
    const sh = row.shift_hours || {};
    return {
      ...row,
      sourceName: row.name,
      name: String(row.name || '').trim().replace(/\s+/g, ' '),
      hoursShift1: Number(sh.shift1 ?? 8),
      hoursShift2: Number(sh.shift2 ?? 8),
      hoursShift3: Number(sh.shift3 ?? 8),
    };
  });
}

export async function getActiveCells() {
  const { data, error } = await supabase
    .from('cells')
    .select('*')
    .eq('active', true)
    .order('name');
  if (error) throw error;
  
  return (data || []).map(row => {
    const sh = row.shift_hours || {};
    return {
      ...row,
      sourceName: row.name,
      name: String(row.name || '').trim().replace(/\s+/g, ' '),
      hoursShift1: Number(sh.shift1 ?? 8),
      hoursShift2: Number(sh.shift2 ?? 8),
      hoursShift3: Number(sh.shift3 ?? 8),
    };
  });
}

// O texto do banco vem em inglês; o código continua no erro para quem precisar dele.
const cellError = (error) => Object.assign(new Error(friendlyErrorMessage(error)), { code: error?.code, cause: error });

export async function createCell(payload) {
  const normalizedName = String(payload.name || '').trim().replace(/\s+/g, ' ');
  const dbPayload = {
    name: normalizedName,
    description: payload.description ?? '',
    notes: payload.notes ?? '',
    active: payload.active !== false,
    ...(payload.goal_mode === 'machines' ? { goal_mode: 'machines' } : {}),
    shift_hours: {
      shift1: Number(payload.hoursShift1 ?? 8),
      shift2: Number(payload.hoursShift2 ?? 8),
      shift3: Number(payload.hoursShift3 ?? 8),
    }
  };

  // O vínculo com o setor nasce num gatilho posterior ao INSERT. Pedir a linha de volta na mesma
  // instrução faz a regra de leitura recusar a gravação inteira: grava primeiro, lê depois.
  const id = crypto.randomUUID();
  const { error: insertError } = await supabase.from('cells').insert([{ id, ...dbPayload }]);
  if (insertError) throw cellError(insertError);

  const { data, error } = await supabase.from('cells').select('*').eq('id', id).single();
  if (error) throw error;
  return data;
}

export async function updateCell(id, payload) {
  const { data: current, error: currentError } = await supabase
    .from('cells')
    .select('*')
    .eq('id', id)
    .single();
  if (currentError) throw currentError;

  const hasShiftHours = ['hoursShift1', 'hoursShift2', 'hoursShift3'].some((key) => key in payload);
  const currentShiftHours = current?.shift_hours || {};
  const dbPayload = {};

  if ('name' in payload) dbPayload.name = String(payload.name || '').trim().replace(/\s+/g, ' ');
  if ('description' in payload) dbPayload.description = payload.description ?? '';
  if ('notes' in payload) dbPayload.notes = payload.notes ?? '';
  if ('active' in payload) dbPayload.active = payload.active !== false;
  if ('goal_mode' in payload) dbPayload.goal_mode = payload.goal_mode === 'machines' ? 'machines' : 'cell';
  if (hasShiftHours) {
    dbPayload.shift_hours = {
      shift1: Number(payload.hoursShift1 ?? currentShiftHours.shift1 ?? 8),
      shift2: Number(payload.hoursShift2 ?? currentShiftHours.shift2 ?? 8),
      shift3: Number(payload.hoursShift3 ?? currentShiftHours.shift3 ?? 8),
    };
  }

  const { data, error } = await supabase
    .from('cells')
    .update(dbPayload)
    .eq('id', id)
    .select()
    .single();
  if (error) throw cellError(error);

  const oldName = String(current?.name || '').trim();
  const newName = String(data?.name || '').trim();
  if (oldName && newName && oldName !== newName) {
    await cascadeCellNameChange(oldName, newName);
  }

  return data;
}

async function cascadeCellNameChange(oldName, newName) {
  const updateResult = async (query) => {
    const { error } = await query;
    if (error && !/schema cache|does not exist|column/i.test(error.message || '')) {
      throw error;
    }
  };

  await Promise.all([
    updateResult(supabase.from('production_machines').update({ cell_name: newName }).eq('cell_name', oldName)),
    updateResult(supabase.from('production_daily_goals').update({ cell_name: newName, area_name: newName }).eq('cell_name', oldName)),
    updateResult(supabase.from('daily_goals').update({ cell: newName }).eq('cell', oldName)),
    updateResult(supabase.from('monthly_goals').update({ cell: newName }).eq('cell', oldName)),
    updateResult(supabase.from('workday_calendar').update({ cell: newName }).eq('cell', oldName)),
  ]);

  const [operatorsRes, profilesRes] = await Promise.all([
    supabase.from('operators').select('id, primary_cell, cells'),
    supabase.from('profiles').select('id, cell, managed_cells'),
  ]);

  if (operatorsRes.error && !/schema cache|does not exist|column/i.test(operatorsRes.error.message || '')) {
    throw operatorsRes.error;
  }
  if (profilesRes.error && !/schema cache|does not exist|column/i.test(profilesRes.error.message || '')) {
    throw profilesRes.error;
  }

  const affectedOperators = (operatorsRes.data || []).filter((operator) =>
    operator.primary_cell === oldName || (Array.isArray(operator.cells) && operator.cells.includes(oldName))
  );
  const affectedProfiles = (profilesRes.data || []).filter((profile) =>
    profile.cell === oldName || (Array.isArray(profile.managed_cells) && profile.managed_cells.includes(oldName))
  );

  await Promise.all(affectedOperators.map((operator) => {
    const cells = Array.isArray(operator.cells)
      ? operator.cells.map((cell) => (cell === oldName ? newName : cell))
      : [];
    return updateResult(supabase.from('operators').update({
      primary_cell: operator.primary_cell === oldName ? newName : operator.primary_cell,
      cells,
    }).eq('id', operator.id));
  }));

  await Promise.all(affectedProfiles.map((profile) => {
    const managedCells = Array.isArray(profile.managed_cells)
      ? profile.managed_cells.map((cell) => (cell === oldName ? newName : cell))
      : [];
    return updateResult(supabase.from('profiles').update({
      cell: profile.cell === oldName ? newName : profile.cell,
      managed_cells: managedCells,
    }).eq('id', profile.id));
  }));
}

export async function deactivateCell(id) {
  const { data, error } = await supabase
    .from('cells')
    .update({ active: false })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteCell(id) {
  const { data, error } = await supabase
    .from('cells')
    .delete()
    .eq('id', id)
    .select('id');
  if (error?.code === '23503') throw new CellInUseError(inUseReasons(error, 'CELL_IN_USE'));
  if (error) throw error;
  // Se nenhuma linha foi retornada, o RLS bloqueou silenciosamente a exclusão
  if (!data || data.length === 0) {
    throw new Error('Sem permissão para excluir esta célula. Verifique seu perfil de acesso (admin ou gerente).');
  }
  return true;
}


// ─── MÁQUINAS/POSTOS ─────────────────────────────────────────────────────────

export async function getWorkstations() {
  const { data, error } = await supabase
    .from('production_machines')
    .select('*')
    .order('cell_name')
    .order('name');
  if (error) throw error;
  return data || [];
}

export async function getWorkstationsByCell(cellName) {
  if (!cellName) return [];
  const { data, error } = await supabase
    .from('production_machines')
    .select('*')
    .eq('cell_name', cellName)
    .order('name');
  if (error) throw error;
  return data || [];
}

const spaced = (value) => String(value || '').trim().replace(/\s+/g, ' ');
/** Mesma máquina para quem lê: ignora maiúsculas, acentos e espaços repetidos. */
export const workstationKey = (value) => spaced(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export const findSameWorkstation = (machines, { name, cell_name }, exceptIds = []) => (machines || []).find((machine) => !exceptIds.includes(machine.id)
  && workstationKey(machine.name) === workstationKey(name) && workstationKey(machine.cell_name) === workstationKey(cell_name)) || null;

/** O nome já está em uso na célula. `existing` traz o cadastro encontrado, ou null quando o acesso não permite vê-lo. */
export class WorkstationExistsError extends Error {
  constructor(existing, { name, cell_name }) {
    super(existing
      ? `${existing.name} já está cadastrada em ${spaced(existing.cell_name)}${existing.active === false ? ', fora de uso' : ''}. Abra esse cadastro em vez de criar outro.`
      : `Já existe ${spaced(name)} em ${spaced(cell_name)}, mas o cadastro está ligado a outro setor ou fora do seu acesso. Use outro nome ou peça a um administrador para conferir.`);
    this.name = 'WorkstationExistsError';
    this.existing = existing;
  }
}

async function workstationError(error, payload, exceptIds = []) {
  if (error?.code !== '23505') return Object.assign(new Error(friendlyErrorMessage(error)), { code: error?.code, cause: error });
  const { data } = await supabase.from('production_machines').select('id,name,cell_name,station_name,metric_unit,active').eq('cell_name', payload.cell_name);
  return new WorkstationExistsError(findSameWorkstation(data, payload, exceptIds), payload);
}

const workstationRow = (payload) => ({
  name: spaced(payload.name),
  cell_name: payload.cell_name,
  station_name: payload.station_name || null,
  metric_unit: payload.metric_unit || 'peças',
  active: payload.active !== false,
});

export async function createWorkstation(payload) {
  const { data, error } = await supabase
    .from('production_machines')
    .insert([workstationRow(payload)])
    .select()
    .single();
  if (error) throw await workstationError(error, payload);
  return data;
}

export async function updateWorkstation(id, payload) {
  const { data, error } = await supabase
    .from('production_machines')
    .update(workstationRow(payload))
    .eq('id', id)
    .select()
    .single();
  if (error) throw await workstationError(error, payload, [id]);
  return data;
}

export async function deactivateWorkstation(id) {
  const { data, error } = await supabase
    .from('production_machines')
    .update({ active: false })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

// O banco recusa (23503) a exclusão de máquina com histórico; os motivos vêm em `details`.
export class MachineInUseError extends Error {
  constructor(reasons = []) {
    super('Esta máquina tem registros vinculados no LeoFlow. Desative a máquina em vez de excluir.');
    this.name = 'MachineInUseError';
    this.reasons = reasons;
  }
}

/** Célula com máquinas, produção ou pessoas: a tela mostra os motivos e oferece desativar. */
export class CellInUseError extends Error {
  constructor(reasons = []) {
    super('Esta célula está em uso no LeoFlow. Desative a célula em vez de excluir.');
    this.name = 'CellInUseError';
    this.reasons = reasons;
  }
}

function inUseReasons(error, hint) {
  if (error?.hint !== hint) return [];
  try {
    const reasons = JSON.parse(error.details);
    return Array.isArray(reasons) ? reasons : [];
  } catch {
    return [];
  }
}

export async function deleteWorkstation(id) {
  const { data, error } = await supabase
    .from('production_machines')
    .delete()
    .eq('id', id)
    .select('id');
  if (error?.code === '23503') throw new MachineInUseError(inUseReasons(error, 'MACHINE_IN_USE'));
  if (error) throw error;
  // Nenhuma linha devolvida: a regra de acesso barrou a exclusão sem avisar.
  if (!data?.length) {
    throw new Error('Sem permissão para excluir esta máquina. Verifique seu perfil de acesso (admin ou gerente).');
  }
  return true;
}


// ─── METAS PRODUTIVAS ────────────────────────────────────────────────────────

function normalizeGoalKeyPart(value) {
  return String(value || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ');
}

function productionGoalKey(goal) {
  return JSON.stringify([
    String(goal.sector_id ?? goal.sectorId ?? goal.sector ?? ''),
    getCanonicalCellKey(goal.cell_name || goal.cell || goal.area_name),
    normalizeGoalKeyPart(goal.shift),
  ]);
}

export function mergeEffectiveProductionGoals({ date, exactGoals = [], priorGoals = [] } = {}) {
  // Select the revision before its unit. Editing sheets -> pieces must not
  // revive an older sheets row from the history of the same cell and shift.
  return selectEffectiveGoalRows([...priorGoals, ...exactGoals], date, productionGoalKey)
    .map(goal => ({ ...goal, effective_date: date,
      inherited_from_date: goal.date < date ? goal.date : null,
      is_inherited: goal.date < date,
    }))
    .sort((a, b) => String(a.shift || '').localeCompare(String(b.shift || ''), 'pt-BR')
      || String(a.cell_name || '').localeCompare(String(b.cell_name || ''), 'pt-BR'));
}

export async function getProductionGoals(date) {
  const query = supabase
    .from('production_daily_goals')
    .select('*')
    .order('shift')
    .order('cell_name');

  if (date) {
    query.eq('date', date);
  }

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

/** A revision remains effective until the next revision of its cell/shift,
 * including changes of unit. RLS independently limits the authorized history. */
export async function getEffectiveProductionGoals(date, options = {}) {
  if (!date) return getProductionGoals();
  const history = await fetchProductionGoalHistory(supabase, date, options);
  return mergeEffectiveProductionGoals({ date, priorGoals: history });
}

export async function createProductionGoal(payload) {
  const { data, error } = await supabase
    .from('production_daily_goals')
    .insert([{
      date: payload.date,
      shift: payload.shift,
      cell_name: payload.cell_name,
      area_name: payload.cell_name,
      metric_unit: payload.metric_unit || 'peças',
      metric_unit_label: payload.metric_unit_label || 'peças',
      metric_name: payload.metric_name || 'Peças Produzidas',
      capacity: Number(payload.capacity || 0),
      target: Number(payload.target || 0)
    }])
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateProductionGoal(id, payload) {
  const { data, error } = await supabase
    .from('production_daily_goals')
    .update({
      date: payload.date,
      shift: payload.shift,
      cell_name: payload.cell_name,
      area_name: payload.cell_name,
      metric_unit: payload.metric_unit || 'peças',
      metric_unit_label: payload.metric_unit_label || 'peças',
      metric_name: payload.metric_name || 'Peças Produzidas',
      capacity: Number(payload.capacity || 0),
      target: Number(payload.target || 0)
    })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteProductionGoal(target) {
  if (typeof target === 'object' && target !== null) {
    const { id, cell_name, area_name, shift, metric_unit } = target;
    const cell = cell_name || area_name;

    if (id) {
      const { error: idErr } = await supabase
        .from('production_daily_goals')
        .delete()
        .eq('id', id);
      if (idErr) throw idErr;
    }

    if (cell && shift && metric_unit) {
      const { error: keyErr } = await supabase
        .from('production_daily_goals')
        .delete()
        .ilike('cell_name', cell)
        .ilike('shift', shift)
        .ilike('metric_unit', metric_unit);
      if (keyErr && !/does not exist/i.test(keyErr.message || '')) {
        console.warn('Aviso ao remover metas vinculadas:', keyErr.message);
      }
    }
    return true;
  }

  const { error } = await supabase
    .from('production_daily_goals')
    .delete()
    .eq('id', target);
  if (error) throw error;
  return true;
}


// ─── RESUMO / KPIs ───────────────────────────────────────────────────────────

export async function getCellsGoalsSummary(dateStr) {
  const date = dateStr || new Date().toISOString().slice(0, 10);

  const [cellsRes, machinesRes, goalsRes] = await Promise.all([
    supabase.from('cells').select('id, name, active'),
    supabase.from('production_machines').select('id, active'),
    getEffectiveProductionGoals(date)
  ]);

  if (cellsRes.error) throw cellsRes.error;
  if (machinesRes.error) throw machinesRes.error;

  const totalCells = cellsRes.data?.length || 0;
  const activeCells = cellsRes.data?.filter(c => c.active !== false).length || 0;
  const totalMachines = machinesRes.data?.length || 0;
  const activeGoals = goalsRes.length;
  const inheritedGoals = goalsRes.filter((goal) => goal.is_inherited).length;

  // Células ativas que não têm meta configurada para a data
  const cellsWithGoal = new Set(goalsRes.map((goal) => normalizeGoalKeyPart(goal.cell_name)));
  const cellsWithoutGoal = (cellsRes.data || [])
    .filter((cell) => cell.active !== false && !cellsWithGoal.has(normalizeGoalKeyPart(cell.name)))
    .length;

  return {
    totalCells,
    activeCells,
    totalMachines,
    activeGoals,
    inheritedGoals,
    cellsWithoutGoal
  };
}
