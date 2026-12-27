import { supabase } from '@/lib/supabaseClient';
import { fetchGoalProgressContext } from '@/lib/goalProgress';
import { fetchMachineGoals, withMachineGoalFallback } from '@/lib/machineGoals';

const dayAfter = (date) => { const day = new Date(`${date}T12:00:00Z`); day.setUTCDate(day.getUTCDate() + 1); return day.toISOString().slice(0, 10); };

async function fetchCellGoalModes(signal) {
  let query = supabase.from('cells').select('name,goal_mode,shift_hours').order('name').range(0, 999);
  if (signal) query = query.abortSignal(signal);
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

/** Metas da célula, calendário e o que a regra das máquinas precisa. Uma leitura que falha derruba todas:
 * meta pela metade não pode parecer meta zero. */
export async function fetchMachineAwareGoals(from, to, signal) {
  const [context, machineGoals, cells] = await Promise.all([
    fetchGoalProgressContext(from, to, signal), fetchMachineGoals({ endDate: dayAfter(to), signal }), fetchCellGoalModes(signal),
  ]);
  return { ...context, machineGoals, cells };
}

/** Mesma regra do Painel e do OEE: célula sem meta própria, ou no modo por máquinas, usa a soma das máquinas dela. */
export function applyMachineGoals({ machineGoals = [], cells = [], ...context } = {}, entries = [], { from, to } = {}) {
  return { ...context, goals: withMachineGoalFallback(context.goals || [], machineGoals, { startDate: from, endDate: dayAfter(to) }, { cells, entries }) };
}
