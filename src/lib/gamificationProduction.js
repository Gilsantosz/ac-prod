import { supabase } from '@/lib/supabaseClient';

export const GAMIFICATION_UNITS = { pieces: 'peças', meters: 'metros', sheets: 'chapas', covers: 'capas', volumes: 'volumes' };
export const GAMIFICATION_MODES = { cell: 'Células', operator: 'Operadores', duo: 'Duplas', team: 'Equipes (3 ou mais)' };

export function gamificationMonthRange(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '')) throw new Error('Mês inválido.');
  const [year, m] = month.split('-').map(Number);
  return { from: `${month}-01`, to: `${m === 12 ? year + 1 : year}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01` };
}

export async function fetchGamificationProduction(month, signal) {
  const { from, to } = gamificationMonthRange(month);
  let request = supabase.rpc('get_gamification_production_v1', { p_from: from, p_to: to });
  if (signal && typeof request.abortSignal === 'function') request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) throw new Error(error.message || 'Não foi possível consultar a produção da Gamificação.');
  if (!data || !Array.isArray(data.groups) || data.attribution_policy !== 'equal_share_v1') throw new Error('Resposta de produção inválida. Os rankings foram bloqueados.');
  return data;
}

/** A team owns one quantity. Operator share is explicit, not a claimed physical measurement. */
export function buildProductionRankings(groups = [], { mode = 'cell', cell = 'all', unit = 'pieces' } = {}) {
  const selected = groups.filter(g => g.unit === unit && (cell === 'all' || g.cell_key === cell));
  const rankings = new Map();
  let total = 0, unattributed = 0, sharedTotal = 0;
  const add = (key, label, g, quantity, solo, share, members) => {
    const row = rankings.get(key) || { key, label, cell: g.cell, cell_key: g.cell_key, unit, quantity: 0, solo: 0, shared: 0, entries: 0, members };
    row.quantity += quantity; row.solo += solo; row.shared += share; row.entries += Number(g.entry_count) || 0;
    rankings.set(key, row);
  };
  for (const g of selected) {
    const quantity = Number(g.quantity);
    if (!Number.isFinite(quantity)) continue;
    const ids = [...new Set((g.member_ids || []).filter(Boolean))].sort();
    const members = ids.map(id => ({ operator_id: id, name: g.members?.find(m => m.operator_id === id)?.name || 'Operador identificado' }));
    total += quantity;
    if (!ids.length) unattributed += quantity;
    if (ids.length > 1) sharedTotal += quantity;
    if (mode === 'cell') add(g.cell_key, g.cell, g, quantity, ids.length === 1 ? quantity : 0, ids.length > 1 ? quantity : 0, []);
    if (mode === 'operator') for (const member of members) {
      const share = ids.length > 1 ? quantity / ids.length : 0;
      add(`${g.cell_key}:${member.operator_id}`, member.name, g, ids.length > 1 ? share : quantity, ids.length === 1 ? quantity : 0, share, [member]);
    }
    if ((mode === 'duo' && ids.length === 2) || (mode === 'team' && ids.length >= 3)) {
      add(`${g.cell_key}:${ids.join('|')}`, members.map(m => m.name).join(' + '), g, quantity, 0, quantity, members);
    }
  }
  const rows = [...rankings.values()].sort((a, b) => b.quantity - a.quantity || a.cell.localeCompare(b.cell, 'pt-BR') || a.label.localeCompare(b.label, 'pt-BR'));
  return { rows, total, unattributed, sharedTotal };
}
