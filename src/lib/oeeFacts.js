import { supabase } from '@/lib/supabaseClient';
import { fetchMachineGoals } from '@/lib/machineGoals';

// Registros que completam o OEE no período: paradas, peças reprovadas e capacidade das máquinas.
const PAGE = 1000;
const nextDay = (date, days = 1) => { const day = new Date(`${date}T12:00:00Z`); day.setUTCDate(day.getUTCDate() + days); return day.toISOString().slice(0, 10); };

async function paged(build, signal) {
  const rows = [];
  for (let offset = 0; ; offset += PAGE) {
    let query = build().range(offset, offset + PAGE - 1);
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    if (error) throw error;
    rows.push(...(data || []));
    if ((data || []).length < PAGE) return rows;
  }
}

/** Uma fonte que falha não derruba as outras: volta em `unavailable`, e a tela diz o que ficou de fora. */
export async function fetchOeeFacts({ from, to, signal }) {
  // O 3º turno do último dia termina na manhã seguinte.
  const until = nextDay(to);
  const sources = {
    stops: () => paged(() => supabase.from('occurrences').select('id,date,shift,cell,reason,downtime,duration_minutes,machine_id,status,piece_id,stage_reading_id,started_at')
      .gte('date', from).lte('date', to).order('date').order('id'), signal),
    rejects: () => paged(() => supabase.from('replacement_orders').select('id,created_at,origin_cell_name,status,original_piece_id')
      .gte('created_at', `${from}T00:00:00-03:00`).lt('created_at', `${until}T12:00:00-03:00`).order('created_at').order('id'), signal),
    machines: () => paged(() => supabase.from('production_machines').select('id,cell_name,active').order('id'), signal),
    machineGoals: () => fetchMachineGoals({ endDate: until, signal }),
  };
  const names = Object.keys(sources);
  const results = await Promise.allSettled(names.map((name) => sources[name]()));
  signal?.throwIfAborted();
  return { ...Object.fromEntries(names.map((name, index) => [name, results[index].status === 'fulfilled' ? results[index].value : []])),
    unavailable: names.filter((_, index) => results[index].status === 'rejected') };
}
